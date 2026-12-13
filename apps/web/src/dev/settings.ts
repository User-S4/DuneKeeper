import { useSyncExternalStore } from 'react';
import { DevSettingsSchema, type AppMode, type DevSettings } from '@app/shared';
import { readLocal, writeLocal } from '../lib/storage';

/**
 * Dev mode settings, kept on the phone. Only used when the server allows dev mode (any profile but
 * production); a production server ignores them. Sent with every request (see api/client.ts) and
 * stored with each scan, so a scan is judged by the settings it was taken with.
 */
const KEY = 'dev-settings';

let current: DevSettings | null = load();
const listeners = new Set<() => void>();

function load(): DevSettings | null {
  const raw = readLocal(KEY);
  if (!raw) return null;
  try {
    const parsed = DevSettingsSchema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

function save(next: DevSettings | null) {
  current = next;
  writeLocal(KEY, next ? JSON.stringify(next) : '');
  for (const l of listeners) l();
}

export const devSettings = {
  get: (): DevSettings | null => current,
  subscribe(fn: () => void) {
    listeners.add(fn);
    return () => listeners.delete(fn);
  },
  /** Pick a mode. Switching back to dev keeps the dev settings chosen earlier. */
  setMode(mode: AppMode) {
    save({ ...(current ?? {}), mode });
  },
  update(patch: Partial<DevSettings>) {
    save({ ...(current ?? { mode: 'dev' }), ...patch });
  },
  /** Back to the server's defaults, staying in dev mode. */
  reset() {
    save({ mode: 'dev' });
  },
};

export function useDevSettings(): DevSettings | null {
  return useSyncExternalStore(devSettings.subscribe, devSettings.get);
}
