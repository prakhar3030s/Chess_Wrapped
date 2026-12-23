import { ARCHIVE_CONCURRENCY, CHESSCOM_API_BASE, DEFAULT_MAX_GAMES } from '../config/constants.js';
import { getDefaultSeasonYear } from '../config/season.js';
import { normalizeOpening } from '../engine/openingNormalizer.js';
import {
  countPgnMoves,
  extractPgnClockSummary,
  extractPgnTag,
  extractSanMoves,
  parsePgnTimestampStart,
} from '../engine/pgnParser.js';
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
import { getLocalDateParts, resolveTimeZone } from '../utils/timezone.js';

const DRAW_RESULTS = new Set([
  'agreed',
  'repetition',
  'stalemate',
  'insufficient',
  '50move',
  'timevsinsufficient',
]);

interface ChessComProfileResponse {
  username?: string;
  name?: string;
  avatar?: string;
  title?: string;
  url?: string;
}

interface ChessComPlayerSide {
  username?: string;
  rating?: number;
  result?: string;
}

interface ChessComRawGame {
  url?: string;
  uuid?: string;
  pgn?: string;
  time_control?: string;
  end_time?: number;
  rated?: boolean;
  time_class?: string;
  rules?: string;
  eco?: string;
  white?: ChessComPlayerSide;
  black?: ChessComPlayerSide;
}

function normalizeTimeClass(raw?: string): TimeClass {
  switch (raw?.toLowerCase()) {
    case 'bullet':
      return 'bullet';
    case 'blitz':
      return 'blitz';
    case 'rapid':
      return 'rapid';
    case 'daily':
      return 'daily';
    default:
      return 'blitz';
  }
}

function resolveOutcome(meResult?: string): GameOutcome {
  if (meResult === 'win') {
    return 'win';
  }
  if (meResult && DRAW_RESULTS.has(meResult)) {
    return 'draw';
  }
  return 'loss';
}

function extractArchiveLabel(archiveUrl: string): string {
  const match = /\/(\d{4}\/\d{2})$/.exec(archiveUrl.replace(/\/+$/, ''));
  return match ? match[1] : archiveUrl;
}

function isAllowedArchiveUrl(rawUrl: string): boolean {
  if (typeof rawUrl !== 'string' || !rawUrl.startsWith(`${CHESSCOM_API_BASE}/`)) {
    return false;
  }
  try {
    const parsed = new URL(rawUrl);
    return parsed.origin === 'https://api.chess.com' && parsed.pathname.startsWith('/pub/');
  } catch {
    return false;
  }
}

function sanitizeHttpsAvatarUrl(rawUrl?: string): string | undefined {
  if (typeof rawUrl !== 'string') return undefined;
  const trimmed = rawUrl.trim();
  if (!trimmed) return undefined;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' ? parsed.toString() : undefined;
  } catch {
    return undefined;
  }
}

function selectYearBoundaryArchives(archives: string[], year: number): string[] {
  const yearPattern = new RegExp(`/${year}/\\d{2}$`);
  const prevBoundary = `/${year - 1}/12`;
  const nextBoundary = `/${year + 1}/01`;

  return archives.filter((rawUrl) => {
    if (!isAllowedArchiveUrl(rawUrl)) {
      return false;
    }
    const cleanUrl = rawUrl.replace(/\/+$/, '');
    return (
      yearPattern.test(cleanUrl) ||
      cleanUrl.endsWith(prevBoundary) ||
      cleanUrl.endsWith(nextBoundary)
    );
  });
}

function parseChessComGame(
  raw: ChessComRawGame,
  cleanUser: string,
  includeUnrated: boolean,
  includeVariants: boolean,
  includeAborted: boolean,
  fallbackIdx: number,
): NormalizedGame | null {
  const variant = raw.rules ?? 'chess';
  if (!includeVariants && variant !== 'chess') {
    return null;
  }

  const rated = raw.rated !== false;
  if (!includeUnrated && !rated) {
    return null;
  }

  const whiteUser = raw.white?.username?.toLowerCase() ?? '';
  const blackUser = raw.black?.username?.toLowerCase() ?? '';
  let myColor: PlayerColor | null = null;
  if (whiteUser === cleanUser) {
    myColor = 'white';
  } else if (blackUser === cleanUser) {
    myColor = 'black';
  }

  if (!myColor) {
    return null;
  }

  const me = myColor === 'white' ? raw.white : raw.black;
  const opp = myColor === 'white' ? raw.black : raw.white;
  const pgn = raw.pgn ?? '';
  const moves = countPgnMoves(pgn);
  const meResult = me?.result ?? '';

  if (!includeAborted && moves < 2) {
    return null;
  }

  const sanMoves = extractSanMoves(pgn);
  const outcome = resolveOutcome(meResult);
  const timeClass = normalizeTimeClass(raw.time_class);
  const timestamp = typeof raw.end_time === 'number' ? raw.end_time * 1000 : 0;
  const startTimestamp = parsePgnTimestampStart(pgn, timestamp);
  const clock = extractPgnClockSummary(pgn, myColor);

  const oppResult = opp?.result ?? '';
  const isTimeout = outcome === 'win' && oppResult === 'timeout';
  // Bug Fix #3: strict opponent remaining clock rule for live-speed flag wins
  const isFlagWin =
    (timeClass === 'bullet' || timeClass === 'blitz') &&
    isTimeout &&
    clock.oppLastClockSec !== null &&
    clock.oppLastClockSec <= 10;

  const ecoCode = extractPgnTag(pgn, 'ECO') || undefined;
  const ecoUrl = raw.eco || extractPgnTag(pgn, 'ECOUrl') || undefined;
  const pgnOpening = extractPgnTag(pgn, 'Opening');
  const opening = normalizeOpening(pgnOpening, ecoUrl, ecoCode);
  const rawOpening = pgnOpening || opening;

  const url = raw.url ?? '';
  const id = raw.uuid || url || `chesscom-${timestamp}-${fallbackIdx}`;

  return {
    id,
    platform: 'chesscom',
    timestamp,
    startTimestamp,
    timeClass,
    rated,
    variant,
    myColor,
    myRating: typeof me?.rating === 'number' ? me.rating : 0,
    oppRating: typeof opp?.rating === 'number' ? opp.rating : 0,
    oppName: opp?.username || 'Anonymous',
    outcome,
    termination: oppResult || meResult || 'unknown',
    isTimeout,
    isFlagWin,
    moves,
    sanMoves,
    opening,
    rawOpening,
    ecoCode,
    url,
    clock,
  };
}

function wrapFetchError(error: unknown, signal?: AbortSignal): never {
  if (error instanceof ApiClientError) {
    throw error;
  }
  if (signal?.aborted || isAbortError(error)) {
    throw new ApiClientError('ABORTED', 'Chess.com fetch aborted', { platform: 'chesscom' });
  }
  throw new ApiClientError(
    'API_ERROR',
    error instanceof Error ? error.message : 'Chess.com API request failed',
    { platform: 'chesscom' },
  );
}

/**
 * Fetches and normalizes Chess.com games for a user and target year (including Dec/Jan TZ boundary archives)
 * using `concurrency = 3`, exponential backoff retry, and strict Bug Fix #1/#3 rules.
 */
export async function fetchChessComGames(
  username: string,
  year: number = getDefaultSeasonYear(),
  options?: FetchOptions,
  onProgress?: (p: WorkerProgressPayload) => void,
): Promise<PlatformFetchResult> {
  const cleanUser = username.trim().toLowerCase().replace(/^@/, '');
  if (!cleanUser) {
    throw new ApiClientError('NOT_FOUND', 'Chess.com username is required', {
      status: 404,
      platform: 'chesscom',
    });
  }

  const includeUnrated = options?.includeUnrated ?? true;
  const includeVariants = options?.includeVariants ?? false;
  const includeAborted = options?.includeAborted ?? false;
  const maxGames = options?.maxGames ?? DEFAULT_MAX_GAMES;
  const signal = options?.signal;
  const fetchFn = options?.fetchFn;

  if (signal?.aborted) {
    throw new ApiClientError('ABORTED', 'Chess.com fetch aborted', { platform: 'chesscom' });
  }

  const encodedUser = encodeURIComponent(cleanUser);

  let profileRes: Response;
  try {
    profileRes = await fetchWithRetry(
      `${CHESSCOM_API_BASE}/player/${encodedUser}`,
      { signal },
      { fetchFn },
    );
  } catch (error) {
    wrapFetchError(error, signal);
  }

  if (profileRes.status === 404) {
    throw new ApiClientError('NOT_FOUND', `Chess.com player "${cleanUser}" not found`, {
      status: 404,
      platform: 'chesscom',
    });
  }
  if (profileRes.status === 429) {
    throw new ApiClientError('RATE_LIMITED', 'Chess.com API rate limit exceeded', {
      status: 429,
      platform: 'chesscom',
    });
  }
  if (!profileRes.ok) {
    throw new ApiClientError('API_ERROR', `Chess.com profile fetch failed (${profileRes.status})`, {
      status: profileRes.status,
      platform: 'chesscom',
    });
  }

  const profileData = (await profileRes.json()) as ChessComProfileResponse;
  const profile: PlayerProfile = {
    platform: 'chesscom',
    username: cleanUser,
    displayName: profileData.username || profileData.name || cleanUser,
    avatarUrl: sanitizeHttpsAvatarUrl(profileData.avatar),
    title: profileData.title || undefined,
    url: profileData.url || `https://www.chess.com/member/${encodedUser}`,
  };

  let archivesRes: Response;
  try {
    archivesRes = await fetchWithRetry(
      `${CHESSCOM_API_BASE}/player/${encodedUser}/games/archives`,
      { signal },
      { fetchFn },
    );
  } catch (error) {
    wrapFetchError(error, signal);
  }

  if (archivesRes.status === 404) {
    throw new ApiClientError('NOT_FOUND', `Chess.com archives for "${cleanUser}" not found`, {
      status: 404,
      platform: 'chesscom',
    });
  }
  if (archivesRes.status === 429) {
    throw new ApiClientError('RATE_LIMITED', 'Chess.com API rate limit exceeded', {
      status: 429,
      platform: 'chesscom',
    });
  }
  if (!archivesRes.ok) {
    throw new ApiClientError(
      'API_ERROR',
      `Chess.com archives fetch failed (${archivesRes.status})`,
      { status: archivesRes.status, platform: 'chesscom' },
    );
  }

  const archivesJson = (await archivesRes.json()) as { archives?: string[] };
  const allArchives = Array.isArray(archivesJson.archives) ? archivesJson.archives : [];
  const selectedArchives = selectYearBoundaryArchives(allArchives, year);
  const warnings: string[] = [];

  if (selectedArchives.length === 0) {
    warnings.push(`No Chess.com monthly archives found for ${year}.`);
    onProgress?.({
      phase: 'fetching_chesscom',
      message: `No Chess.com archives for ${year}`,
      gamesParsed: 0,
      pct: 100,
    });
    return {
      profile,
      games: [],
      truncated: false,
      warnings,
    };
  }

  const resolvedTz = resolveTimeZone(options?.timeZone);
  const games: NormalizedGame[] = [];
  let nextArchiveIdx = 0;
  let completedArchives = 0;
  let truncated = false;

  const truncationController = new AbortController();
  const onExternalAbort = () => truncationController.abort(signal?.reason);
  if (signal?.aborted) {
    truncationController.abort(signal.reason);
  } else {
    signal?.addEventListener('abort', onExternalAbort, { once: true });
  }

  const runWorker = async (): Promise<void> => {
    while (!truncated) {
      if (signal?.aborted) {
        throw new ApiClientError('ABORTED', 'Chess.com fetch aborted', { platform: 'chesscom' });
      }

      const idx = nextArchiveIdx++;
      if (idx >= selectedArchives.length || truncated) {
        break;
      }

      const archiveUrl = selectedArchives[idx];
      if (!isAllowedArchiveUrl(archiveUrl)) {
        warnings.push('Skipped Chess.com archive with untrusted origin.');
        completedArchives++;
        continue;
      }

      const label = extractArchiveLabel(archiveUrl);

      let archiveRes: Response;
      try {
        archiveRes = await fetchWithRetry(
          archiveUrl,
          { signal: truncationController.signal },
          { fetchFn },
        );
      } catch (error) {
        if (truncated && !signal?.aborted && isAbortError(error)) {
          return;
        }
        wrapFetchError(error, signal);
      }

      if (truncated) {
        break;
      }

      if (archiveRes.status === 404) {
        warnings.push(`Skipped missing Chess.com archive ${label} (404).`);
        completedArchives++;
        onProgress?.({
          phase: 'fetching_chesscom',
          message: `Fetching Chess.com ${label}... ${games.length} games parsed`,
          gamesParsed: games.length,
          pct: Math.round((completedArchives / selectedArchives.length) * 100),
        });
        continue;
      }

      if (archiveRes.status === 429) {
        throw new ApiClientError('RATE_LIMITED', 'Chess.com API rate limit exceeded', {
          status: 429,
          platform: 'chesscom',
        });
      }

      if (!archiveRes.ok) {
        warnings.push(`Skipped Chess.com archive ${label} (HTTP ${archiveRes.status}).`);
        completedArchives++;
        onProgress?.({
          phase: 'fetching_chesscom',
          message: `Fetching Chess.com ${label}... ${games.length} games parsed`,
          gamesParsed: games.length,
          pct: Math.round((completedArchives / selectedArchives.length) * 100),
        });
        continue;
      }

      const payload = (await archiveRes.json()) as { games?: ChessComRawGame[] };
      const rawGames = Array.isArray(payload.games) ? payload.games : [];

      for (let i = 0; i < rawGames.length; i++) {
        const normalized = parseChessComGame(
          rawGames[i],
          cleanUser,
          includeUnrated,
          includeVariants,
          includeAborted,
          games.length,
        );
        if (!normalized) {
          continue;
        }
        if (getLocalDateParts(normalized.timestamp, resolvedTz).year !== year) {
          continue;
        }
        if (games.length >= maxGames) {
          truncated = true;
          truncationController.abort();
          break;
        }
        games.push(normalized);
      }

      completedArchives++;
      onProgress?.({
        phase: 'fetching_chesscom',
        message: `Fetching Chess.com ${label}... ${games.length} games parsed`,
        gamesParsed: games.length,
        pct: Math.round((completedArchives / selectedArchives.length) * 100),
      });
    }
  };

  const workerCount = Math.min(ARCHIVE_CONCURRENCY, selectedArchives.length);
  try {
    await Promise.all(Array.from({ length: workerCount }, () => runWorker()));
  } finally {
    signal?.removeEventListener('abort', onExternalAbort);
  }

  games.sort((a, b) => a.timestamp - b.timestamp);

  return {
    profile,
    games,
    truncated,
    truncationLimit: truncated ? maxGames : undefined,
    warnings,
  };
}
