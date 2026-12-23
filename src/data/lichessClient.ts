import { DEFAULT_MAX_GAMES, LICHESS_API_BASE } from '../config/constants.js';
import { getDefaultSeasonYear, getSeasonDateBoundsUtc } from '../config/season.js';
import { normalizeOpening } from '../engine/openingNormalizer.js';
import { summarizeClocksFromPlyClocks } from '../engine/pgnParser.js';
import {
  ApiClientError,
  type FetchOptions,
  type GameOutcome,
  type NormalizedGame,
  type PlatformFetchResult,
  type PlayerColor,
  type PlayerProfile,
  type TimeClass,
  type WorkerProgressPayload,
} from '../types/index.js';
import { fetchWithRetry, isAbortError } from '../utils/retry.js';
import { getYearDateRangeMs, resolveTimeZone } from '../utils/timezone.js';

const BOUNDARY_PAD_MS = 86_400_000;

interface LichessUserResponse {
  id?: string;
  username?: string;
  title?: string;
  url?: string;
}

interface LichessPlayerSide {
  user?: {
    id?: string;
    name?: string;
  };
  rating?: number;
  aiLevel?: number;
}

interface LichessNdjsonGame {
  id?: string;
  rated?: boolean;
  variant?: string;
  speed?: string;
  createdAt?: number;
  lastMoveAt?: number;
  status?: string;
  winner?: 'white' | 'black';
  players?: {
    white?: LichessPlayerSide;
    black?: LichessPlayerSide;
  };
  opening?: {
    eco?: string;
    name?: string;
  };
  moves?: string;
  clocks?: number[];
  clock?: {
    initial?: number;
    increment?: number;
  };
}

function normalizeLichessTimeClass(speed?: string): TimeClass {
  switch (speed?.toLowerCase()) {
    case 'ultrabullet':
    case 'bullet':
      return 'bullet';
    case 'blitz':
      return 'blitz';
    case 'rapid':
    case 'classical':
      return 'rapid';
    case 'correspondence':
      return 'daily';
    default:
      return 'blitz';
  }
}

function detectMyColor(game: LichessNdjsonGame, cleanUserLower: string): PlayerColor | null {
  const whiteId = game.players?.white?.user?.id?.toLowerCase() ?? '';
  const whiteName = game.players?.white?.user?.name?.toLowerCase() ?? '';
  if (whiteId === cleanUserLower || whiteName === cleanUserLower) {
    return 'white';
  }

  const blackId = game.players?.black?.user?.id?.toLowerCase() ?? '';
  const blackName = game.players?.black?.user?.name?.toLowerCase() ?? '';
  if (blackId === cleanUserLower || blackName === cleanUserLower) {
    return 'black';
  }

  return null;
}

function parseLichessGame(
  raw: LichessNdjsonGame,
  cleanUserLower: string,
  includeUnrated: boolean,
  includeVariants: boolean,
  includeAborted: boolean,
  fallbackIdx: number,
): NormalizedGame | null {
  const variant = raw.variant ?? 'standard';
  if (!includeVariants && variant !== 'standard') {
    return null;
  }

  const rated = raw.rated !== false;
  if (!includeUnrated && !rated) {
    return null;
  }

  const rawMovesStr = (raw.moves ?? '').trim();
  const sanMoves = rawMovesStr ? rawMovesStr.split(/\s+/).filter(Boolean) : [];
  const status = raw.status ?? '';

  if (!includeAborted && (status === 'aborted' || status === 'noStart' || sanMoves.length < 2)) {
    return null;
  }

  const myColor = detectMyColor(raw, cleanUserLower);
  if (!myColor) {
    return null;
  }

  const me = myColor === 'white' ? raw.players?.white : raw.players?.black;
  const opp = myColor === 'white' ? raw.players?.black : raw.players?.white;

  let outcome: GameOutcome;
  if (raw.winner === myColor) {
    outcome = 'win';
  } else if (raw.winner === 'white' || raw.winner === 'black') {
    outcome = 'loss';
  } else {
    outcome = 'draw';
  }

  const timeClass = normalizeLichessTimeClass(raw.speed);
  const startTimestamp = typeof raw.createdAt === 'number' ? raw.createdAt : 0;
  const timestamp = typeof raw.lastMoveAt === 'number' ? raw.lastMoveAt : startTimestamp;

  const baseSeconds = typeof raw.clock?.initial === 'number' ? raw.clock.initial : null;
  const incrementSeconds = typeof raw.clock?.increment === 'number' ? raw.clock.increment : 0;
  const plyClocks = Array.isArray(raw.clocks)
    ? raw.clocks.map((cs) =>
        typeof cs === 'number' && Number.isFinite(cs) ? Number((cs / 100).toFixed(3)) : null,
      )
    : [];
  const clock = summarizeClocksFromPlyClocks(plyClocks, myColor, baseSeconds, incrementSeconds);

  const isTimeout = outcome === 'win' && status === 'outoftime';
  // Bug Fix #3: strict opponent remaining clock rule for live-speed flag wins
  const isFlagWin =
    (timeClass === 'bullet' || timeClass === 'blitz') &&
    isTimeout &&
    clock.oppLastClockSec !== null &&
    clock.oppLastClockSec <= 10;

  const rawOpening = raw.opening?.name ?? '';
  const ecoCode = raw.opening?.eco || undefined;
  const opening = normalizeOpening(rawOpening, undefined, ecoCode);
  const id = raw.id || `lichess-${timestamp}-${fallbackIdx}`;

  return {
    id,
    platform: 'lichess',
    timestamp,
    startTimestamp,
    timeClass,
    rated,
    variant,
    myColor,
    myRating: typeof me?.rating === 'number' ? me.rating : 0,
    oppRating: typeof opp?.rating === 'number' ? opp.rating : 0,
    oppName:
      opp?.user?.name ||
      opp?.user?.id ||
      (typeof opp?.aiLevel === 'number' ? `Stockfish L${opp.aiLevel}` : 'Anonymous'),
    outcome,
    termination: status || 'unknown',
    isTimeout,
    isFlagWin,
    moves: Math.ceil(sanMoves.length / 2),
    sanMoves,
    opening,
    rawOpening: rawOpening || opening,
    ecoCode,
    url: raw.id ? `https://lichess.org/${raw.id}` : '',
    clock,
  };
}

function wrapLichessError(error: unknown, signal?: AbortSignal): never {
  if (error instanceof ApiClientError) {
    throw error;
  }
  if (signal?.aborted || isAbortError(error)) {
    throw new ApiClientError('ABORTED', 'Lichess fetch aborted', { platform: 'lichess' });
  }
  throw new ApiClientError(
    'API_ERROR',
    error instanceof Error ? error.message : 'Lichess API request failed',
    { platform: 'lichess' },
  );
}

/**
 * Streams and normalizes Lichess NDJSON games for a user and target year (`±24h` TZ padding,
 * no silent `max=2500` limit, chunked `ReadableStream` parsing with `maxGames` cap cancellation).
 */
export async function fetchLichessGames(
  username: string,
  year: number = getDefaultSeasonYear(),
  options?: FetchOptions,
  onProgress?: (p: WorkerProgressPayload) => void,
): Promise<PlatformFetchResult> {
  const cleanUser = username.trim().replace(/^@/, '');
  if (!cleanUser) {
    throw new ApiClientError('NOT_FOUND', 'Lichess username is required', {
      status: 404,
      platform: 'lichess',
    });
  }

  const cleanUserLower = cleanUser.toLowerCase();
  const includeUnrated = options?.includeUnrated ?? true;
  const includeVariants = options?.includeVariants ?? false;
  const includeAborted = options?.includeAborted ?? false;
  const maxGames = options?.maxGames ?? DEFAULT_MAX_GAMES;
  const signal = options?.signal;
  const fetchFn = options?.fetchFn;

  if (signal?.aborted) {
    throw new ApiClientError('ABORTED', 'Lichess fetch aborted', { platform: 'lichess' });
  }

  const encodedUser = encodeURIComponent(cleanUser);

  let profileRes: Response;
  try {
    profileRes = await fetchWithRetry(
      `${LICHESS_API_BASE}/user/${encodedUser}`,
      {
        headers: { Accept: 'application/json' },
        signal,
      },
      { fetchFn },
    );
  } catch (error) {
    wrapLichessError(error, signal);
  }

  if (profileRes.status === 404) {
    throw new ApiClientError('NOT_FOUND', `Lichess player "${cleanUser}" not found`, {
      status: 404,
      platform: 'lichess',
    });
  }
  if (profileRes.status === 429) {
    throw new ApiClientError('RATE_LIMITED', 'Lichess API rate limit exceeded', {
      status: 429,
      platform: 'lichess',
    });
  }
  if (!profileRes.ok) {
    throw new ApiClientError('API_ERROR', `Lichess profile fetch failed (${profileRes.status})`, {
      status: profileRes.status,
      platform: 'lichess',
    });
  }

  const profileData = (await profileRes.json()) as LichessUserResponse;
  const profile: PlayerProfile = {
    platform: 'lichess',
    username: profileData.username || cleanUser,
    displayName: profileData.username || cleanUser,
    title: profileData.title || undefined,
    url: profileData.url || `https://lichess.org/@/${encodedUser}`,
  };

  const tz = resolveTimeZone(options?.timeZone);
  const { startMs, endMs } =
    tz === 'UTC' ? getSeasonDateBoundsUtc(year) : getYearDateRangeMs(year, tz);
  const since = startMs - BOUNDARY_PAD_MS;
  const until = endMs + BOUNDARY_PAD_MS;

  const streamUrl =
    `${LICHESS_API_BASE}/games/user/${encodedUser}` +
    `?since=${since}&until=${until}&opening=true&clocks=true&moves=true`;

  let streamRes: Response;
  try {
    streamRes = await fetchWithRetry(
      streamUrl,
      {
        headers: { Accept: 'application/x-ndjson' },
        signal,
      },
      { fetchFn },
    );
  } catch (error) {
    wrapLichessError(error, signal);
  }

  if (streamRes.status === 404) {
    throw new ApiClientError('NOT_FOUND', `Lichess player "${cleanUser}" not found`, {
      status: 404,
      platform: 'lichess',
    });
  }
  if (streamRes.status === 429) {
    throw new ApiClientError('RATE_LIMITED', 'Lichess API rate limit exceeded', {
      status: 429,
      platform: 'lichess',
    });
  }
  if (!streamRes.ok) {
    throw new ApiClientError('API_ERROR', `Lichess games stream failed (${streamRes.status})`, {
      status: streamRes.status,
      platform: 'lichess',
    });
  }

  const games: NormalizedGame[] = [];
  const warnings: string[] = [];
  let truncated = false;

  const processLine = (line: string): void => {
    const trimmed = line.trim();
    if (!trimmed) {
      return;
    }

    let rawGame: LichessNdjsonGame;
    try {
      rawGame = JSON.parse(trimmed) as LichessNdjsonGame;
    } catch {
      warnings.push('Skipped malformed Lichess NDJSON line.');
      return;
    }

    const parsed = parseLichessGame(
      rawGame,
      cleanUserLower,
      includeUnrated,
      includeVariants,
      includeAborted,
      games.length,
    );
    if (!parsed) {
      return;
    }

    if (games.length >= maxGames) {
      truncated = true;
      return;
    }

    games.push(parsed);

    if (games.length % 100 === 0) {
      onProgress?.({
        phase: 'fetching_lichess',
        message: `Streaming Lichess ${year}... ${games.length} games parsed`,
        gamesParsed: games.length,
        pct: Math.min(95, Math.round((games.length / Math.max(1, maxGames)) * 100)),
      });
    }
  };

  onProgress?.({
    phase: 'fetching_lichess',
    message: `Streaming Lichess ${year}... 0 games parsed`,
    gamesParsed: 0,
    pct: 5,
  });

  if (streamRes.body && typeof streamRes.body.getReader === 'function') {
    const reader = streamRes.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';

    try {
      while (true) {
        if (signal?.aborted) {
          await reader.cancel().catch(() => {});
          throw new ApiClientError('ABORTED', 'Lichess fetch aborted', { platform: 'lichess' });
        }

        const { done, value } = await reader.read();
        if (done) {
          buffer += decoder.decode();
          if (buffer.trim()) {
            const tailLines = buffer.split('\n');
            for (const tailLine of tailLines) {
              processLine(tailLine);
              if (truncated) {
                break;
              }
            }
          }
          break;
        }

        if (value) {
          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split('\n');
          buffer = lines.pop() ?? '';

          for (const line of lines) {
            processLine(line);
            if (truncated) {
              await reader.cancel().catch(() => {});
              break;
            }
          }

          if (truncated) {
            break;
          }
        }
      }
    } catch (error) {
      await reader.cancel().catch(() => {});
      wrapLichessError(error, signal);
    }
  } else {
    let text: string;
    try {
      text = await streamRes.text();
    } catch (error) {
      wrapLichessError(error, signal);
    }

    const lines = text.split('\n');
    for (const line of lines) {
      if (signal?.aborted) {
        throw new ApiClientError('ABORTED', 'Lichess fetch aborted', { platform: 'lichess' });
      }
      processLine(line);
      if (truncated) {
        break;
      }
    }
  }

  onProgress?.({
    phase: 'fetching_lichess',
    message: `Streaming Lichess ${year}... ${games.length} games parsed`,
    gamesParsed: games.length,
    pct: 100,
  });

  return {
    profile,
    games,
    truncated,
    truncationLimit: truncated ? maxGames : undefined,
    warnings,
  };
}
