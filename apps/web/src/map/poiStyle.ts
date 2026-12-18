import type { PoiType } from '@app/shared';

/**
 * Marker colours per layer: muted, earthy tones that sit quietly on the map yet stay distinct
 * (also by their icon, so colour is never the only cue). White icons on them stay above 4.5:1.
 */
export const POI_COLORS: Record<PoiType, string> = {
  refill_station: '#4a7396',
  bin: '#73665b',
  recycling_bin: '#55785f',
  dropoff: '#9a6a4c',
};

export const POI_ORDER: PoiType[] = ['refill_station', 'bin', 'recycling_bin', 'dropoff'];

export const DEFAULT_STYLE_URL = import.meta.env.VITE_MAP_STYLE_URL ?? 'https://tiles.openfreemap.org/styles/liberty';
