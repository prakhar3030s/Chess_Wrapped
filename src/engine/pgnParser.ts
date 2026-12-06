import type { GameClockSummary, PlayerColor } from '../types/index.js';

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Extracts a header tag value from a PGN string (e.g. `[ECO "B20"]`).
 */
export function extractPgnTag(pgn: string, tag: string): string {
  if (!pgn || !tag) {
    return '';
  }
  const pattern = new RegExp(`\\[${escapeRegExp(tag)}\\s+"((?:[^"\\\\]|\\\\.)*)"\\]`);
  const match = pattern.exec(pgn);
  if (!match) {
    return '';
  }
  return match[1].replace(/\\"/g, '"').replace(/\\\\/g, '\\').trim();
}

/**
 * Parses `[UTCDate "YYYY.MM.DD"]` + `[UTCTime "HH:MM:SS"]` (or `StartTime`) into epoch ms.
 */
export function parsePgnTimestampStart(pgn: string, fallbackMs: number): number {
  const dateStr = extractPgnTag(pgn, 'UTCDate') || extractPgnTag(pgn, 'Date');
  const timeStr = extractPgnTag(pgn, 'UTCTime') || extractPgnTag(pgn, 'StartTime');

  const dateMatch = /^(\d{4})\.(\d{2})\.(\d{2})$/.exec(dateStr);
  const timeMatch = /^(\d{2}):(\d{2}):(\d{2})$/.exec(timeStr);

  if (!dateMatch || !timeMatch) {
    return fallbackMs;
  }

  const year = Number(dateMatch[1]);
  const month = Number(dateMatch[2]);
  const day = Number(dateMatch[3]);
  const hour = Number(timeMatch[1]);
  const minute = Number(timeMatch[2]);
  const second = Number(timeMatch[3]);

  if (
    month < 1 ||
    month > 12 ||
    day < 1 ||
    day > 31 ||
    hour < 0 ||
    hour > 23 ||
    minute < 0 ||
    minute > 59 ||
    second < 0 ||
    second > 59
  ) {
    return fallbackMs;
  }

  const utcMs = Date.UTC(year, month - 1, day, hour, minute, second);
  const check = new Date(utcMs);
  if (
    !Number.isFinite(utcMs) ||
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() !== month - 1 ||
    check.getUTCDate() !== day
  ) {
    return fallbackMs;
  }

  return utcMs;
}

/**
 * Parses `[TimeControl "..."]` into `{ baseSeconds, incrementSeconds }`.
 * Daily controls like `"1/86400"` return `baseSeconds: null`.
 */
export function parseTimeControl(raw: string): {
  baseSeconds: number | null;
  incrementSeconds: number;
} {
  const trimmed = raw.trim();
  if (!trimmed || trimmed === '-' || trimmed === '?' || trimmed.includes('/')) {
    return { baseSeconds: null, incrementSeconds: 0 };
  }

  const plusMatch = /^(\d+)\+(\d+)$/.exec(trimmed);
  if (plusMatch) {
    return {
      baseSeconds: Number(plusMatch[1]),
      incrementSeconds: Number(plusMatch[2]),
    };
  }

  if (/^\d+$/.test(trimmed)) {
    return {
      baseSeconds: Number(trimmed),
      incrementSeconds: 0,
    };
  }

  return { baseSeconds: null, incrementSeconds: 0 };
}

/**
 * Parses clock timestamps like `0:02:59.9`, `0:00:00.4`, `2:59`, `15.5` into seconds.
 */
export function parseClockStringToSeconds(clkStr: string): number | null {
  const trimmed = clkStr.trim();
  if (!trimmed) {
    return null;
  }

  const parts = trimmed.split(':');
  if (parts.length < 1 || parts.length > 3) {
    return null;
  }

  const nums = parts.map((part) => {
    if (!/^\d+(?:\.\d+)?$/.test(part)) {
      return Number.NaN;
    }
    return Number(part);
  });

  if (nums.some((n) => !Number.isFinite(n) || n < 0)) {
    return null;
  }

  let totalSeconds = 0;
  if (nums.length === 3) {
    totalSeconds = nums[0] * 3600 + nums[1] * 60 + nums[2];
  } else if (nums.length === 2) {
    totalSeconds = nums[0] * 60 + nums[1];
  } else {
    totalSeconds = nums[0];
  }

  return Number(totalSeconds.toFixed(3));
}

const PGN_HEADER_TAG_REGEX = /\[[A-Za-z0-9_]+\s+"(?:[^"\\]|\\.)*"\]/g;

function extractMainLineWithComments(pgn: string): string {
  const withoutHeaders = pgn.replace(PGN_HEADER_TAG_REGEX, ' ');
  const out: string[] = [];
  let inBraces = false;
  let parenDepth = 0;

  for (let i = 0; i < withoutHeaders.length; i++) {
    const ch = withoutHeaders[i];
    if (!inBraces) {
      if (ch === '{') {
        inBraces = true;
        if (parenDepth === 0) {
          out.push(ch);
        }
      } else if (ch === '(') {
        parenDepth++;
      } else if (ch === ')') {
        if (parenDepth > 0) {
          parenDepth--;
        }
      } else if (parenDepth === 0) {
        out.push(ch);
      }
    } else {
      if (parenDepth === 0) {
        out.push(ch);
      }
      if (ch === '}') {
        inBraces = false;
      }
    }
  }

  return out.join('');
}

function stripAllPgnAnnotations(pgn: string): string {
  return extractMainLineWithComments(pgn).replace(/\{[^}]*\}/g, ' ');
}

/**
 * Extracts clean SAN ply tokens in move order (no move numbers, comments, variations, NAGs, or results).
 */
export function extractSanMoves(pgn: string): string[] {
  if (!pgn) {
    return [];
  }

  const stripped = stripAllPgnAnnotations(pgn)
    .replace(/\$\d+/g, ' ')
    .replace(/\b\d+\.+/g, ' ')
    .replace(/\.\.\./g, ' ')
    .replace(/(?:^|\s)(?:1-0|0-1|1\/2-1\/2|\*)(?=\s|$)/g, ' ');

  return stripped
    .split(/\s+/)
    .map((token) => token.trim())
    .filter(
      (token) =>
        token.length > 0 &&
        token !== '.' &&
        token !== '...' &&
        token !== '1-0' &&
        token !== '0-1' &&
        token !== '1/2-1/2' &&
        token !== '*',
    );
}

/**
 * Bug Fix #1: Counts whole moves in a PGN by matching White move numbers ONLY (`/\b\d+\.(?!\.)/g`)
 * after stripping tags, `{...}` clock/comments, and nested `(...)` variations,
 * preventing `1...` Black continuations from doubling move counts.
 */
export function countPgnMoves(pgn: string): number {
  if (!pgn) {
    return 0;
  }

  const stripped = stripAllPgnAnnotations(pgn);
  const whiteMoveNumbers = stripped.match(/\b\d+\.(?!\.)/g);
  if (whiteMoveNumbers && whiteMoveNumbers.length > 0) {
    return whiteMoveNumbers.length;
  }

  const sanMoves = extractSanMoves(pgn);
  return Math.ceil(sanMoves.length / 2);
}

/**
 * Computes `GameClockSummary` from ply-indexed remaining clocks (`ply 0 = White move 1`, `ply 1 = Black move 1`, ...).
 */
export function summarizeClocksFromPlyClocks(
  plyClocks: ReadonlyArray<number | null>,
  myColor: PlayerColor,
  baseSeconds: number | null,
  incrementSeconds: number,
): GameClockSummary {
  const myClocks: number[] = [];
  const oppClocks: number[] = [];
  const wantEvenPly = myColor === 'white';

  for (let ply = 0; ply < plyClocks.length; ply++) {
    const clk = plyClocks[ply];
    if (clk === null || clk === undefined || !Number.isFinite(clk)) {
      continue;
    }
    if ((ply % 2 === 0) === wantEvenPly) {
      myClocks.push(clk);
    } else {
      oppClocks.push(clk);
    }
  }

  const myLastClockSec = myClocks.length > 0 ? myClocks[myClocks.length - 1] : null;
  const oppLastClockSec = oppClocks.length > 0 ? oppClocks[oppClocks.length - 1] : null;

  let minRemainingClockSec: number | null = null;
  if (myLastClockSec !== null && oppLastClockSec !== null) {
    minRemainingClockSec = Math.min(myLastClockSec, oppLastClockSec);
  } else {
    minRemainingClockSec = myLastClockSec ?? oppLastClockSec;
  }

  let openingSum = 0;
  let openingSamples = 0;
  const openingEnd = Math.min(9, myClocks.length - 1);
  for (let m = 1; m <= openingEnd; m++) {
    const spent = Math.max(0, myClocks[m - 1] + incrementSeconds - myClocks[m]);
    openingSum += spent;
    openingSamples++;
  }

  let endgameSum = 0;
  let endgameSamples = 0;
  if (myClocks.length >= 30) {
    for (let m = 29; m <= myClocks.length - 1; m++) {
      const spent = Math.max(0, myClocks[m - 1] + incrementSeconds - myClocks[m]);
      endgameSum += spent;
      endgameSamples++;
    }
  }

  return {
    baseSeconds,
    incrementSeconds,
    myLastClockSec,
    oppLastClockSec,
    minRemainingClockSec,
    openingAvgSecPerMove: openingSamples > 0 ? openingSum / openingSamples : null,
    openingMoveSamples: openingSamples,
    endgameAvgSecPerMove: endgameSamples > 0 ? endgameSum / endgameSamples : null,
    endgameMoveSamples: endgameSamples,
  };
}

/**
 * Extracts `[TimeControl "..."]` and ply-aligned `{[%clk ...]}` values from a PGN.
 */
export function extractPgnClockSummary(pgn: string, myColor: PlayerColor): GameClockSummary {
  const { baseSeconds, incrementSeconds } = parseTimeControl(extractPgnTag(pgn, 'TimeControl'));
  const mainLine = extractMainLineWithComments(pgn);
  const plyClocks: (number | null)[] = [];

  const tokenRegex = /\{[^}]*\}|\S+/g;
  let match: RegExpExecArray | null;

  while ((match = tokenRegex.exec(mainLine)) !== null) {
    const token = match[0];

    if (token.startsWith('{')) {
      if (plyClocks.length > 0) {
        const clkMatch = /\[%clk\s+([^\]]+)\]/.exec(token);
        if (clkMatch) {
          const sec = parseClockStringToSeconds(clkMatch[1]);
          if (sec !== null) {
            plyClocks[plyClocks.length - 1] = sec;
          }
        }
      }
      continue;
    }

    if (
      /^\$\d+$/.test(token) ||
      /^\d+\.+$/.test(token) ||
      token === '...' ||
      token === '.' ||
      token === '1-0' ||
      token === '0-1' ||
      token === '1/2-1/2' ||
      token === '*'
    ) {
      continue;
    }

    plyClocks.push(null);
  }

  return summarizeClocksFromPlyClocks(plyClocks, myColor, baseSeconds, incrementSeconds);
}
