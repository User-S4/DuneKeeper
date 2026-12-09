/** Path prefix printed in station QR codes, e.g. https://app.example/r/<token>. */
export const REFILL_PATH_PREFIX = '/r/';

/**
 * Accept either a full station URL (what the printed QR encodes, so the phone's own camera
 * app can open it) or a bare token typed by hand.
 */
export function parseStationToken(text: string): string | null {
  const raw = text.trim();
  if (!raw) return null;
  try {
    const url = new URL(raw);
    const idx = url.pathname.indexOf(REFILL_PATH_PREFIX);
    if (idx >= 0) {
      const token = decodeURIComponent(url.pathname.slice(idx + REFILL_PATH_PREFIX.length)).replace(/\/+$/, '');
      return token && token.length <= 120 ? token : null;
    }
    return null;
  } catch {
    return /^[\w~.-]{1,120}$/.test(raw) ? raw : null;
  }
}

export function stationUrl(token: string, origin = window.location.origin): string {
  return `${origin}${REFILL_PATH_PREFIX}${encodeURIComponent(token)}`;
}
