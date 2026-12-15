import { useSyncExternalStore } from 'react';
import { DevSettingsSchema, type AppMode, type DevSettings } from '@app/shared';
import { readLocal, readSession, writeLocal, writeSession } from '../lib/storage';

/**
 * Which mode a test server's app runs in, and dev mode's settings. Only used when the server allows
 * dev mode (any profile but production); a production server ignores them. Sent with every request
 * (see api/client.ts) and stored with each scan, so a scan is judged by the settings it was taken with.
 *
 * Opening the app always starts in production preview. Dev mode lasts until the app is closed; its
 * settings and the password stay on the phone, so going back to it is one tap.
 */
const KEY = 'dev-settings';
const MODE_KEY = 'app-mode';
const TOKEN_KEY = 'dev-token';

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
    save({ ...current, mode });
  },
  update(patch: Partial<DevSettings>) {
    save({ ...current, ...patch });
  },
  /** Back to the server's defaults, staying in dev mode. */
  reset() {
    save({ mode: 'dev' });
  },
  /** The dev mode password, once the server has accepted it. */
  token: (): string => readLocal(TOKEN_KEY) ?? '',
  unlock(token: string) {
    writeLocal(TOKEN_KEY, token);
  },
  /** The password no longer works: forget it and go back to preview. */
  lock() {
    writeLocal(TOKEN_KEY, '');
    save({ ...current, mode: 'preview' });
  },
};

export function useDevSettings(): DevSettings {
  return useSyncExternalStore(devSettings.subscribe, devSettings.get);
}
