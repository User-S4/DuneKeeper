import { readLocal, writeLocal } from './storage';

/**
 * The Developer and Staff/Admin passwords are kept on the phone after the server accepts them, but
 * only for a while: after this long the app asks for them again.
 */
export const PASSWORD_TTL_MS = 6 * 60 * 60_000;
/** Phones correct their clock by a little now and then; only a bigger step back counts. */
const CLOCK_STEP_MS = 5 * 60_000;

interface Saved {
  value: string;
  /** When it was entered (ms). */
  at: number;
}

function saved(key: string): Saved | null {
  try {
    const s = JSON.parse(readLocal(key) ?? '') as Partial<Saved>;
    return typeof s.value === 'string' && typeof s.at === 'number' ? { value: s.value, at: s.at } : null;
  } catch {
    // Empty, or saved by an older version without a time: asked for again.
    return null;
  }
}

/** The password, or '' if there is none or it has run out. */
export function readPassword(key: string, now = Date.now()): string {
  const s = saved(key);
  return s && now - s.at < PASSWORD_TTL_MS && now >= s.at - CLOCK_STEP_MS ? s.value : '';
}

/** A password was there but no longer counts: it has run out or stopped working (not: never entered). */
export function passwordExpired(key: string, now = Date.now()): boolean {
  return !!readLocal(key) && !readPassword(key, now);
}

export function savePassword(key: string, value: string, now = Date.now()): void {
  writeLocal(key, value ? JSON.stringify({ value, at: now } satisfies Saved) : '');
}

/** Drops the password but remembers that there was one, so it counts as run out. */
export function expirePassword(key: string): void {
  writeLocal(key, JSON.stringify({ value: '', at: 0 } satisfies Saved));
}

export function forgetPassword(key: string): void {
  writeLocal(key, '');
}
