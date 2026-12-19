import { useEffect, useLayoutEffect, useRef, useState } from 'react';

const DOT = '•';
/** How long the last typed character stays readable. */
const PEEK_MS = 1_000;

/** Phones do this themselves in a normal password field, and their keyboards don't cope with a field that rewrites its text. */
const phoneDoesIt = () => typeof window !== 'undefined' && window.matchMedia('(pointer: coarse)').matches;

/**
 * A password field that shows what was just typed for a moment, then turns it into a dot, as phones
 * do. The whole password is never shown.
 */
export function PasswordField({ value, onChange, autoFocus }: { value: string; onChange: (v: string) => void; autoFocus?: boolean }) {
  const [native] = useState(phoneDoesIt);
  /** The characters still readable: from `from` up to `to`. */
  const [peek, setPeek] = useState<{ from: number; to: number } | null>(null);
  const ref = useRef<HTMLInputElement>(null);
  const caret = useRef<number | null>(null);

  useEffect(() => {
    if (!peek) return;
    const timer = window.setTimeout(() => {
      caret.current = ref.current?.selectionStart ?? null;
      setPeek(null);
    }, PEEK_MS);
    return () => window.clearTimeout(timer);
  }, [peek]);

  const shown = maskPassword(value, peek);
  // Rewriting the text moves the cursor to the end: put it back.
  useLayoutEffect(() => {
    if (caret.current !== null && document.activeElement === ref.current) ref.current?.setSelectionRange(caret.current, caret.current);
    caret.current = null;
  }, [shown, value]);

  if (native) return <input type="password" autoComplete="off" autoFocus={autoFocus} value={value} onChange={(e) => onChange(e.target.value)} />;
  return (
    <input
      ref={ref}
      type="text"
      autoComplete="off"
      autoCorrect="off"
      autoCapitalize="off"
      spellCheck={false}
      dir="ltr"
      autoFocus={autoFocus}
      value={shown}
      onChange={(e) => {
        const at = e.target.selectionStart ?? e.target.value.length;
        const edit = editPassword(value, shown, e.target.value, at);
        caret.current = at;
        // A pasted password is not shown, only what is typed key by key.
        setPeek(edit.typed === 1 ? { from: at - 1, to: at } : null);
        onChange(edit.value);
      }}
    />
  );
}

/** Dots, except for the characters that may still be read. */
export const maskPassword = (value: string, peek: { from: number; to: number } | null) =>
  Array.from({ length: value.length }, (_, i) => (peek && i >= peek.from && i < peek.to ? value[i] : DOT)).join('');

/**
 * Works out the real password after an edit of the dotted text: what follows the cursor is
 * unchanged, what comes before it is unchanged up to the first difference, and the rest was typed.
 */
export function editPassword(value: string, before: string, after: string, caret: number): { value: string; typed: number } {
  const tail = after.length - caret;
  const limit = Math.min(caret, before.length - tail);
  let head = 0;
  while (head < limit && after[head] === before[head]) head++;
  const typed = after.slice(head, caret);
  return { value: value.slice(0, head) + typed + value.slice(value.length - tail), typed: typed.length };
}
