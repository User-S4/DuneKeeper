import { useTheme, type Theme } from '../lib/theme';
import { DEFAULT_STYLE_URL } from './poiStyle';

/**
 * The basemap in dark mode. OpenFreeMap's dark style draws the same map data, so the tiles saved for
 * use without signal serve both. Another light map (VITE_MAP_STYLE_URL) needs its own dark one here.
 */
export const DARK_STYLE_URL: string | null =
  import.meta.env.VITE_MAP_STYLE_URL_DARK ?? (DEFAULT_STYLE_URL.startsWith('https://tiles.openfreemap.org/styles/') ? 'https://tiles.openfreemap.org/styles/dark' : null);

/** An area's own map style always wins; otherwise the light or dark basemap. */
export function mapStyleUrl(theme: Theme, own?: string | null): string {
  if (own) return own;
  return theme === 'dark' && DARK_STYLE_URL ? DARK_STYLE_URL : DEFAULT_STYLE_URL;
}

/**
 * The map style for the current light or dark mode. A map is rebuilt when it changes: switching the
 * style of an open map (setStyle) left our markers blank, so the maps depend on this value instead.
 */
export function useMapStyleUrl(own?: string | null): string {
  return mapStyleUrl(useTheme(), own);
}
