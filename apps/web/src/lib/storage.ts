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

let memoryDeviceId: string | null = null;

/** Anonymous, per-install id used for rate limits and de-duplication. Not linked to a person. */
export function getDeviceId(): string {
  const stored = readLocal('device-id');
  if (stored) return stored;
  memoryDeviceId ??= crypto.randomUUID();
  writeLocal('device-id', memoryDeviceId);
  return memoryDeviceId;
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
