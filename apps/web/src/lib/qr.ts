import { MAX_CODE_LENGTH } from '@app/shared';

/** Path prefix printed in station QR codes, e.g. https://app.example/r/<token>. */
export const REFILL_PATH_PREFIX = '/r/';

/**
 * What to send for a scanned or typed code. Our own printed codes are links (so the phone's camera
 * app can open them) and carry the station's token, whatever the domain. Any other text is sent as
 * it is: stations can also accept codes that were printed by someone else.
 */
export function parseStationToken(text: string): string | null {
  const raw = text.trim();
  if (!raw || raw.length > MAX_CODE_LENGTH) return null;
  if (/^https?:\/\//i.test(raw)) {
    try {
      const { pathname } = new URL(raw);
      if (pathname.startsWith(REFILL_PATH_PREFIX)) {
        const token = decodeURIComponent(pathname.slice(REFILL_PATH_PREFIX.length)).replace(/\/+$/, '');
        if (token) return token;
      }
    } catch {
      /* not a valid link: treat it as plain text */
    }
  }
  return raw;
}

export function stationUrl(token: string, origin = window.location.origin): string {
  return `${origin}${REFILL_PATH_PREFIX}${encodeURIComponent(token)}`;
}
