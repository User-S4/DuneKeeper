import { useSyncExternalStore } from 'react';
import { readLocal, writeLocal } from './storage';

/**
 * Light or dark look. The app follows the phone's setting until someone picks the other one with
 * the switch in the top bar; picking the phone's own setting again goes back to following it.
 * The choice is applied as `data-theme` on <html>, which the stylesheet reads.
 */
export type Theme = 'light' | 'dark';

const KEY = 'theme';
/** The top bar's colour, for the browser's own bars. */
const BAR_COLOR: Record<Theme, string> = { light: '#f4f1ec', dark: '#0e0c0a' };

// Absent outside a browser (unit tests).
const system = typeof window === 'undefined' ? null : window.matchMedia('(prefers-color-scheme: dark)');
const listeners = new Set<() => void>();

const parse = (v: string | null): Theme | null => (v === 'light' || v === 'dark' ? v : null);
/** Kept here too, so the switch still works for the session where storage is blocked. */
let picked: Theme | null = parse(readLocal(KEY));

const chosen = () => picked;

const systemTheme = (): Theme => (system?.matches ? 'dark' : 'light');

export function currentTheme(): Theme {
  return chosen() ?? systemTheme();
}

/** Applies the current choice to the page. Call once before the app renders. */
export function applyTheme(): void {
  const c = chosen();
  const root = document.documentElement;
  if (c) root.dataset.theme = c;
  else delete root.dataset.theme;
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', BAR_COLOR[currentTheme()]);
  for (const l of listeners) l();
}

system?.addEventListener('change', applyTheme);

export function toggleTheme(): void {
  const next: Theme = currentTheme() === 'dark' ? 'light' : 'dark';
  picked = next === systemTheme() ? null : next;
  writeLocal(KEY, picked ?? '');
  applyTheme();
}

export function useTheme(): Theme {
  return useSyncExternalStore((fn) => {
    listeners.add(fn);
    return () => listeners.delete(fn);
  }, currentTheme);
}
