import type * as maplibregl from 'maplibre-gl';
import { camelOpacity, type CamelSighting } from '@app/shared';

/*
 * A camel marker is a plain circle, like the points, so it shows at once on any connection. The camel
 * or the number of sightings on it is drawn on a canvas: the map's fonts may be missing without signal.
 */
export const CAMEL_COLOR = '#f2b632';
const DARK = '#4a2f12';
const NEAR_COLOR = '#c81e1e';
const SIZE = 24;
const CAMEL = 'M2.6 12.4C3.6 10.8 5.6 10.6 7.4 10.6C8.6 10.4 9.6 5.6 11.4 5.6C13.2 5.6 14 10.4 15.4 11C17 11.6 17.9 10.6 18.3 8.4C18.6 6.6 18.8 4.6 20.2 4.4C21.4 4.2 23.2 5.2 23.2 6.1C23.2 7 21.6 6.9 20.8 7.1C20.5 9.4 20.4 13.4 17.4 14.8L17.2 21.4H15.7L15.3 15.6H8.7L7.9 18.4L8 21.4H6.5L6.2 18.4L5 15.4C4.2 14.8 3.9 14 3.8 13.2L3.1 15.4L2.4 15.2Z';
/** The layer that answers taps. */
export const CAMEL_LAYER = 'camels';

/** A camel for one sighting, a number for more. */
function draw(count: number): ImageData | null {
  const scale = window.devicePixelRatio > 1 ? 2 : 1;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = SIZE * scale;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.scale(scale, scale);
  ctx.fillStyle = DARK;
  if (count > 1) {
    ctx.font = `700 ${count > 99 ? 12 : 16}px system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(count), SIZE / 2, SIZE / 2 + 0.5);
  } else {
    ctx.translate(1.4, 1);
    ctx.scale(0.83, 0.83);
    ctx.fill(new Path2D(CAMEL));
  }
  return ctx.getImageData(0, 0, canvas.width, canvas.height);
}

/** The sightings as map features. `near` and `opacity` are combined when the map groups them. */
export const camelFeatures = (list: Array<Pick<CamelSighting, 'location' | 'seenAt' | 'nearLitter'> & { id?: string }>, days: number): GeoJSON.FeatureCollection => ({
  type: 'FeatureCollection',
  features: list.map((s) => ({
    type: 'Feature',
    geometry: { type: 'Point', coordinates: s.location },
    properties: { id: s.id, near: s.nearLitter === 'yes' ? 1 : 0, opacity: camelOpacity(s.seenAt, days) },
  })),
});

/** Add an empty `camels` source and its layers, grouping sightings that are close together on the screen. `scale`: marker size. */
export function addCamelLayer(map: maplibregl.Map, scale = 1): void {
  map.addSource('camels', {
    type: 'geojson',
    data: { type: 'FeatureCollection', features: [] },
    // Rounded positions can be identical, so groups are kept all the way in.
    maxzoom: 24,
    cluster: true,
    clusterMaxZoom: 23,
    clusterRadius: 40 * scale,
    // A group is as fresh as its newest sighting.
    clusterProperties: { opacity: ['max', ['get', 'opacity']], near: ['max', ['get', 'near']] },
  });
  map.addLayer({
    id: 'camels-near-litter',
    type: 'circle',
    source: 'camels',
    filter: ['==', ['get', 'near'], 1],
    paint: { 'circle-radius': 17.5 * scale, 'circle-opacity': 0, 'circle-stroke-width': 3.5 * scale, 'circle-stroke-color': NEAR_COLOR, 'circle-stroke-opacity': ['get', 'opacity'] },
  });
  map.addLayer({
    id: CAMEL_LAYER,
    type: 'circle',
    source: 'camels',
    paint: { 'circle-radius': 14 * scale, 'circle-color': CAMEL_COLOR, 'circle-opacity': ['get', 'opacity'], 'circle-stroke-width': 1.7, 'circle-stroke-color': DARK, 'circle-stroke-opacity': ['get', 'opacity'] },
  });
  map.addLayer({
    id: 'camels-label',
    type: 'symbol',
    source: 'camels',
    layout: {
      'icon-image': ['concat', 'camel-', ['to-string', ['coalesce', ['get', 'point_count'], 1]]],
      'icon-size': scale,
      'icon-allow-overlap': true,
      'icon-ignore-placement': true,
    },
    paint: { 'icon-opacity': ['get', 'opacity'] },
  });
}

/** Pictures drawn up front; bigger groups are rare, and drawn when the map asks for them. */
const READY_COUNT = 20;

/** Draws the pictures as soon as the map has a style (see drawPoiIcons for why). Call once per map, before its layers are added. */
export function drawCamelIcons(map: maplibregl.Map): void {
  const add = (count: number) => {
    const id = `camel-${count}`;
    const image = map.hasImage(id) ? null : draw(count);
    if (image) map.addImage(id, image, { pixelRatio: image.width / SIZE });
  };
  map.on('style.load', () => {
    for (let n = 1; n <= READY_COUNT; n++) add(n);
  });
  map.on('styleimagemissing', ({ id }) => {
    const m = /^camel-(\d+)$/.exec(id);
    if (m) add(Number(m[1]));
  });
}
