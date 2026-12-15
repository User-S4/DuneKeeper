import type { LngLat, StationCode } from '@app/shared';

/** Reads "24.123, 55.456" or a full Google Maps link. Returns [lng, lat], or null when there is no position in it. */
export function parseCoords(text: string): LngLat | null {
  const n = '(-?\\d{1,3}(?:\\.\\d+)?)';
  const raw = text.trim();
  const m =
    raw.match(new RegExp(`!3d${n}!4d${n}`)) ?? // the place itself in a Maps link
    raw.match(new RegExp(`[?&](?:q|ll|query|destination)=${n}(?:,|%2C)\\+?${n}`, 'i')) ??
    raw.match(new RegExp(`@${n},${n}`)) ?? // where the map was centred
    raw.match(new RegExp(`^\\(?${n}\\s*[,،;\\s]\\s*${n}\\)?$`));
  if (!m) return null;
  const lat = Number(m[1]);
  const lng = Number(m[2]);
  return Math.abs(lat) <= 90 && Math.abs(lng) <= 180 ? [lng, lat] : null;
}

export const formatCoords = ([lng, lat]: LngLat) => `${lat.toFixed(6)}, ${lng.toFixed(6)}`;

export interface ImportLine {
  name: string;
  code?: StationCode;
  location: LngLat | null;
}

/** What kind of code a typed or scanned text is (see CODE_KINDS). */
export function codeFrom(code: string): StationCode {
  const kind = /^\d{3,6}$/.test(code) ? 'number' : /^[\w~.-]{4,120}$/.test(code) ? 'qr' : 'extra';
  return { kind, code, enabled: true };
}

/** One point per line: name, then optionally a code, then optionally latitude and longitude. Commas or tabs between them. */
export function parseImport(text: string): ImportLine[] {
  return text
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
    .map((line) => {
      const parts = line.split(line.includes('\t') ? '\t' : ',').map((p) => p.trim());
      const name = parts.shift() ?? '';
      let location: LngLat | null = null;
      if (parts.length >= 2) {
        const [lat, lng] = parts.slice(-2) as [string, string];
        // A decimal point tells a position from a code such as 417.
        if (/\d\.\d/.test(lat) && /\d\.\d/.test(lng)) location = parseCoords(`${lat}, ${lng}`);
        if (location) parts.splice(-2);
      }
      const code = parts.filter(Boolean).join(',');
      return { name, location, ...(code ? { code: codeFrom(code) } : {}) };
    });
}
