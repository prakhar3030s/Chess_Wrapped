export const CHESSCOM_API_BASE = 'https://api.chess.com/pub';
export const LICHESS_API_BASE = 'https://lichess.org/api';
export const DEFAULT_MAX_GAMES = 10_000;
export const ARCHIVE_CONCURRENCY = 3;

export const CACHE_TTL_MS = 24 * 60 * 60 * 1000;
export const EDGE_CACHE_TTL_SECONDS = 86_400;

export const ALLOWED_AVATAR_HOSTS: ReadonlySet<string> = new Set([
  'images.chesscomfiles.com',
  'www.chess.com',
  'chess.com',
  'lichess1.org',
  'lichess.org',
]);

export const MIDNIGHT_START_HOUR = 0;
export const MIDNIGHT_END_HOUR = 5;
export const MIDNIGHT_WINDOW_LABEL = '00-05H';

export const TILT_WINDOW_MS = 45 * 60 * 1000;
export const ONE_MORE_GAME_WINDOW_MS = 60 * 1000;
