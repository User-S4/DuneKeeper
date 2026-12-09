import type { PoiType } from '@app/shared';

/** Marker colours per layer. Chosen to stay distinct on the light basemap and for common colour-vision deficiencies. */
export const POI_COLORS: Record<PoiType, string> = {
  refill_station: '#1f6fb2',
  bin: '#6b5544',
  recycling_bin: '#2a8a4a',
  dropoff: '#c2410c',
};

export const POI_ORDER: PoiType[] = ['refill_station', 'bin', 'recycling_bin', 'dropoff'];

export const DEFAULT_STYLE_URL = import.meta.env.VITE_MAP_STYLE_URL ?? 'https://tiles.openfreemap.org/styles/liberty';
