import type * as maplibregl from 'maplibre-gl';
import type { PoiType } from '@app/shared';
import { POI_COLORS } from './poiStyle';

/**
 * One small picture per kind of point, used on the map markers, the layer buttons and the sheets.
 * 24 x 24 line drawings; `fill` ones are solid shapes. The same paths are drawn on a canvas for the
 * map (its fonts and sprites may be missing without signal) and as SVG in the page.
 */
export interface Glyph {
  d: string;
  fill?: boolean;
}

export const POI_GLYPHS: Record<PoiType, Glyph> = {
  // A water drop
  refill_station: { d: 'M12 3.2c3.4 4.2 6.3 7.7 6.3 11.1a6.3 6.3 0 0 1-12.6 0c0-3.4 2.9-6.9 6.3-11.1Z', fill: true },
  // A bin with a lid
  bin: { d: 'M4.5 7h15M9.5 7V4.8h5V7M6.5 7l1 12.5h9l1-12.5M10.2 10.5v6M13.8 10.5v6' },
  // Three arrows chasing each other round a triangle
  recycling_bin: { d: 'M13.3 6.4 17.6 13.9M14.9 12.6l2.7 1.3.3-3M17 18H8.4M10.9 16.3 8.4 18l2.5 1.7M5.6 16.2 9.9 8.7M7.2 10l2.7-1.3.3 3' },
  // A tied rubbish bag: where collected litter is left
  dropoff: { d: 'M9.3 4.6 12 7l2.7-2.4M9 8h6M8.6 8C6.3 10.4 5 13.2 5 15.8 5 18 6.6 19.5 8.8 19.5h6.4c2.2 0 3.8-1.5 3.8-3.7 0-2.6-1.3-5.4-3.6-7.8' },
};

/** A walking dromedary, side on. */
export const CAMEL_GLYPH: Glyph = {
  d: 'M4 10.6C4.4 9.7 5.4 9.2 6.5 9.1C7.3 7.4 8.5 5 10.4 4.8C12.1 4.6 12.9 6.6 13.7 8.5C14.2 9.6 15.4 10 16.3 9.3C17.1 8.6 17.4 7.1 17.6 5.7C17.7 4.6 18.4 4 19.3 4C20.2 4 21 4.4 21.5 5C21.9 5.5 21.7 6.1 21.1 6.1L20.2 6.2C19.8 7.7 19.5 9.5 18.9 10.9C18.4 12 17.6 12.6 16.6 12.9L16.5 20.6H15.3L15.1 13.4H8.6L8.6 20.6H7.4L6.8 13.2C5.1 13 4 12.2 4 10.6ZM13.4 13.2H14.6L13.8 20.6H12.6ZM9.2 13.2H10.4L11.8 20.6H10.6ZM4.2 10.5 4.9 10.9 4.3 14.1 3.7 14Z',
  fill: true,
};

/** The camel button's colour: a muted ochre, quieter than the marker's yellow. */
export const CAMEL_BUTTON_COLOR = '#8a6a2e';

/** Size of a marker on the map, in CSS pixels, at full size. */
const SIZE = 28;

/** A round badge in the layer's colour with the picture in white, as the map draws it. */
function draw(type: PoiType): ImageData | null {
  const scale = window.devicePixelRatio > 1 ? 2 : 1;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = SIZE * scale;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.scale(scale, scale);
  const r = SIZE / 2;
  // Soft shadow, white ring, coloured disc.
  ctx.shadowColor = 'rgba(0,0,0,0.28)';
  ctx.shadowBlur = 3;
  ctx.shadowOffsetY = 1;
  ctx.beginPath();
  ctx.arc(r, r, r - 2, 0, Math.PI * 2);
  ctx.fillStyle = '#ffffff';
  ctx.fill();
  ctx.shadowColor = 'transparent';
  ctx.beginPath();
  ctx.arc(r, r, r - 4, 0, Math.PI * 2);
  ctx.fillStyle = POI_COLORS[type];
  ctx.fill();
  // The picture, 16 px across in the middle.
  const glyph = POI_GLYPHS[type];
  ctx.translate(r - 8, r - 8);
  ctx.scale(16 / 24, 16 / 24);
  const path = new Path2D(glyph.d);
  ctx.fillStyle = ctx.strokeStyle = '#ffffff';
  if (glyph.fill) ctx.fill(path);
  else {
    ctx.lineWidth = 2.3;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.stroke(path);
  }
  return ctx.getImageData(0, 0, canvas.width, canvas.height);
}

export const poiIconId = (type: PoiType) => `poi-icon-${type}`;

/**
 * Draws the markers as soon as the map has a style. Call once per map, before its layers are added:
 * the map holds back every marker whose picture it doesn't have until its own icon file has
 * downloaded, which can take long on a weak signal.
 */
export function drawPoiIcons(map: maplibregl.Map): void {
  map.on('style.load', () => {
    for (const type of Object.keys(POI_GLYPHS) as PoiType[]) {
      const id = poiIconId(type);
      const image = map.hasImage(id) ? null : draw(type);
      if (image) map.addImage(id, image, { pixelRatio: image.width / SIZE });
    }
  });
}

/** Marker size by zoom: smaller when zoomed out, so a busy area stays readable. */
export const POI_ICON_SIZE: maplibregl.ExpressionSpecification = ['interpolate', ['linear'], ['zoom'], 8, 0.62, 12, 0.8, 16, 1];
