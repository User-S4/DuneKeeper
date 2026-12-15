import type { AppMode } from '@app/shared';

/** localStorage wrappers that never throw (private mode, blocked storage). */
export function readLocal(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

export function writeLocal(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* storage unavailable: value lives for this session only */
  }
}

const memoryDeviceIds: Record<string, string> = {};

/**
 * Anonymous, per-install id used for rate limits and de-duplication. Not linked to a person.
 * Dev mode has its own, so test refills, check-ins and scans don't count in production preview.
 */
export function getDeviceId(mode: AppMode = 'preview'): string {
  const key = mode === 'dev' ? 'device-id-dev' : 'device-id';
  const stored = readLocal(key);
  if (stored) return stored;
  memoryDeviceIds[key] ??= crypto.randomUUID();
  writeLocal(key, memoryDeviceIds[key]);
  return memoryDeviceIds[key];
}

/** Values that last until the app is closed (a reload keeps them). */
export function readSession(key: string): string | null {
  try {
    return sessionStorage.getItem(key);
  } catch {
    return null;
  }
}

export function writeSession(key: string, value: string): void {
  try {
    sessionStorage.setItem(key, value);
  } catch {
    /* storage unavailable */
  }
}

export function readJson<T>(key: string): T | null {
  const raw = readLocal(key);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}
