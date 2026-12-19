import type { ThemeId } from '../types/index.js';

export interface ParsedSseEvent {
  event: string;
  data: unknown;
}

export function buildAvatarProxyUrl(rawAvatarUrl: string, baseUrl = ''): string {
  const cleanBase = baseUrl.replace(/\/+$/, '');
  return `${cleanBase}/api/avatar?url=${encodeURIComponent(rawAvatarUrl.trim())}`;
}

export function buildOgImageUrl(params: {
  cc?: string;
  li?: string;
  y?: number;
  theme?: ThemeId;
  baseUrl?: string;
}): string {
  const sp = new URLSearchParams();
  if (params.cc?.trim()) sp.set('cc', params.cc.trim().replace(/^@+/, ''));
  if (params.li?.trim()) sp.set('li', params.li.trim().replace(/^@+/, ''));
  if (params.y) sp.set('y', String(params.y));
  if (params.theme) sp.set('theme', params.theme);
  const cleanBase = (params.baseUrl ?? '').replace(/\/+$/, '');
  const qs = sp.toString();
  return qs ? `${cleanBase}/api/og?${qs}` : `${cleanBase}/api/og`;
}

export function parseSseChunk(rawChunk: string): ParsedSseEvent[] {
  const events: ParsedSseEvent[] = [];
  const blocks = rawChunk.split(/\r?\n\r?\n/);

  for (const block of blocks) {
    const trimmed = block.trim();
    if (!trimmed) continue;

    let eventName = 'message';
    const dataLines: string[] = [];

    for (const line of trimmed.split(/\r?\n/)) {
      if (line.startsWith('event:')) {
        eventName = line.slice('event:'.length).trim() || 'message';
      } else if (line.startsWith('data:')) {
        dataLines.push(line.slice('data:'.length).trim());
      }
    }

    if (dataLines.length === 0) continue;
    const rawData = dataLines.join('\n');
    try {
      events.push({ event: eventName, data: JSON.parse(rawData) });
    } catch {
      events.push({ event: eventName, data: rawData });
    }
  }

  return events;
}
