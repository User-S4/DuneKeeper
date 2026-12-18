import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PASSWORD_TTL_MS, expirePassword, forgetPassword, passwordExpired, readPassword, savePassword } from './passwords';

const store = new Map<string, string>();
vi.stubGlobal('localStorage', {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, v),
});

describe('saved passwords', () => {
  beforeEach(() => store.clear());

  it('are kept for 6 hours, then asked for again', () => {
    savePassword('k', 'secret-password', 1_000);
    expect(readPassword('k', 1_000 + PASSWORD_TTL_MS - 1)).toBe('secret-password');
    expect(passwordExpired('k', 1_000 + PASSWORD_TTL_MS - 1)).toBe(false);
    expect(readPassword('k', 1_000 + PASSWORD_TTL_MS)).toBe('');
    expect(passwordExpired('k', 1_000 + PASSWORD_TTL_MS)).toBe(true);
  });

  it('saved without a time by an older version are asked for again', () => {
    store.set('k', 'secret-password');
    expect(readPassword('k')).toBe('');
    expect(passwordExpired('k')).toBe(true);
  });

  it('never entered or forgotten have not run out', () => {
    expect(passwordExpired('k')).toBe(false);
    savePassword('k', 'secret-password');
    forgetPassword('k');
    expect(readPassword('k')).toBe('');
    expect(passwordExpired('k')).toBe(false);
  });

  it('that stopped working are dropped, but count as run out', () => {
    savePassword('k', 'secret-password');
    expirePassword('k');
    expect([...store.values()].join()).not.toContain('secret-password');
    expect(readPassword('k')).toBe('');
    expect(passwordExpired('k')).toBe(true);
  });

  it('with a clock set back are asked for again', () => {
    savePassword('k', 'secret-password', 3_600_000);
    expect(readPassword('k', 0)).toBe('');
    // A small correction is normal.
    expect(readPassword('k', 3_598_000)).toBe('secret-password');
  });
});
