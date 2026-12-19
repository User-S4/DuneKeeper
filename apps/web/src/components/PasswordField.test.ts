import { describe, expect, it } from 'vitest';
import { editPassword, maskPassword } from './PasswordField';

/** What the field does: the dotted text is edited, and the real password follows. */
const edit = (value: string, change: (shown: string) => [string, number], peek: { from: number; to: number } | null = null) => {
  const shown = maskPassword(value, peek);
  const [after, caret] = change(shown);
  return editPassword(value, shown, after, caret);
};

describe('password field', () => {
  it('shows only the last typed character', () => {
    expect(maskPassword('secret', { from: 5, to: 6 })).toBe('•••••t');
    expect(maskPassword('secret', null)).toBe('••••••');
  });

  it('follows typing, also while the last character is still shown', () => {
    expect(edit('abc', (s) => [`${s}d`, 4])).toEqual({ value: 'abcd', typed: 1 });
    expect(edit('abc', (s) => [`${s}c`, 4], { from: 2, to: 3 })).toEqual({ value: 'abcc', typed: 1 });
  });

  it('follows edits in the middle', () => {
    expect(edit('abcd', (s) => [`${s.slice(0, 2)}X${s.slice(2)}`, 3]).value).toBe('abXcd');
    expect(edit('abcd', (s) => [s.slice(0, 1) + s.slice(2), 1]).value).toBe('acd');
    expect(edit('abcd', (s) => [s.slice(1), 0]).value).toBe('bcd');
    expect(edit('abcd', (s) => [`${s.slice(0, 1)}Z${s.slice(3)}`, 2]).value).toBe('aZd');
  });

  it('follows delete at the end, clearing, replacing everything and pasting', () => {
    expect(edit('abcd', (s) => [s.slice(0, 3), 3]).value).toBe('abc');
    expect(edit('abcd', () => ['', 0]).value).toBe('');
    expect(edit('abcd', () => ['Q', 1])).toEqual({ value: 'Q', typed: 1 });
    expect(edit('ab', (s) => [`${s}pasted`, 8])).toEqual({ value: 'abpasted', typed: 6 });
  });
});
