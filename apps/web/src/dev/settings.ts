import { useSyncExternalStore } from 'react';
import { DevSettingsSchema, type AppMode, type DevSettings } from '@app/shared';
import { expirePassword, forgetPassword, passwordExpired, readPassword, savePassword } from '../lib/passwords';
import { readLocal, readSession, writeLocal, writeSession } from '../lib/storage';

/**
 * Which mode a test server's app runs in, and dev mode's settings. Only used when the server allows
 * dev mode (any profile but production); a production server ignores them. Sent with every request
 * (see api/client.ts) and stored with each scan, so a scan is judged by the settings it was taken with.
 *
 * Opening the app always starts in production preview. Dev mode lasts until the app is closed; its
 * settings stay on the phone, and the password for 6 hours (lib/passwords.ts), after which it is asked again.
 */
const KEY = 'dev-settings';
const MODE_KEY = 'app-mode';
const TOKEN_KEY = 'dev-token';
const GUEST_KEY = 'dev-guest';
/** A guest starts with everything simulated and no wait, so a refill and a scan can be tried from a desk. */
const GUEST_START: Omit<DevSettings, 'mode'> = { location: 'simulated', camera: 'simulated', verification: { minCheckinAgeMinutes: 0 } };

let current: DevSettings = load();
const listeners = new Set<() => void>();

function load(): DevSettings {
  const mode: AppMode = readSession(MODE_KEY) === 'dev' ? 'dev' : 'preview';
  try {
    const parsed = DevSettingsSchema.safeParse(JSON.parse(readLocal(KEY) ?? ''));
    return parsed.success ? { ...parsed.data, mode } : { mode };
  } catch {
    return { mode };
  }
}

function save(next: DevSettings) {
  current = next;
  writeLocal(KEY, JSON.stringify(next));
  writeSession(MODE_KEY, next.mode);
  for (const l of listeners) l();
}

export const devSettings = {
  get: (): DevSettings => current,
  subscribe(fn: () => void) {
    listeners.add(fn);
    return () => listeners.delete(fn);
  },
  /** Pick a mode. Switching back to dev keeps the dev settings chosen earlier. */
  setMode(mode: AppMode) {
    // Dev mode opens only with a password that works, or on a server that needs none: an old one no longer matters.
    if (mode === 'dev' && passwordExpired(TOKEN_KEY)) forgetPassword(TOKEN_KEY);
    save({ ...current, mode });
  },
  update(patch: Partial<DevSettings>) {
    save({ ...current, ...patch });
  },
  /** Back to the server's defaults, staying in dev mode. */
  reset() {
    save({ ...(devSettings.viewOnly() ? GUEST_START : {}), mode: 'dev' });
  },
  /** The dev mode password, once the server has accepted it, and for 6 hours after. */
  token: (): string => readPassword(TOKEN_KEY),
  /** `guest`: it was the view-only password. */
  unlock(token: string, guest = false) {
    savePassword(TOKEN_KEY, token);
    if (guest === devSettings.viewOnly()) return;
    writeLocal(GUEST_KEY, guest ? '1' : '');
    save({ ...(guest ? GUEST_START : {}), mode: current.mode });
  },
  /** Signed in with the guest password: the server ignores AI, scan and limit settings, so they are locked here too. */
  viewOnly: (): boolean => readLocal(GUEST_KEY) === '1',
  /** The password ran out or stopped working, so what was recorded in dev mode can't be sent until it is entered again. */
  needsPassword: (): boolean => passwordExpired(TOKEN_KEY),
  /** The password no longer works, or has run out: drop it and go back to preview. */
  lock() {
    expirePassword(TOKEN_KEY);
    save({ ...current, mode: 'preview' });
  },
};

// A password that runs out while dev mode is open sends the app back to preview, so it is asked again.
function checkExpiry() {
  if (current.mode === 'dev' && passwordExpired(TOKEN_KEY)) devSettings.lock();
}
checkExpiry();
// Not on the Leave clean screen: changing mode there would throw away a scan in progress.
const checkWhenIdle = () => document.visibilityState === 'visible' && !window.location.pathname.startsWith('/leave-clean') && checkExpiry();
window.setInterval(checkWhenIdle, 60_000);
document.addEventListener('visibilitychange', checkWhenIdle);

export function useDevSettings(): DevSettings {
  return useSyncExternalStore(devSettings.subscribe, devSettings.get);
}
