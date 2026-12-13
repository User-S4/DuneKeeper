/** [longitude, latitude] in WGS84 degrees, matching GeoJSON order. */
export type LngLat = [number, number];

export interface PolygonGeometry {
  type: 'Polygon';
  coordinates: number[][][];
}

export interface MultiPolygonGeometry {
  type: 'MultiPolygon';
  coordinates: number[][][][];
}

export type AreaGeometry = PolygonGeometry | MultiPolygonGeometry;

/** [minLng, minLat, maxLng, maxLat] */
export type BBox = [number, number, number, number];

const EARTH_RADIUS_M = 6_371_008.8;
const toRad = (d: number) => (d * Math.PI) / 180;
const toDeg = (r: number) => (r * 180) / Math.PI;

/** Great-circle distance in metres. */
/**
 * A GPS fix within this accuracy (metres) is good enough to pin a campsite or a refill point.
 * Indoors or under cover a phone often reports ±100 m or worse, from Wi-Fi positioning.
 */
export const GOOD_FIX_ACCURACY_M = 50;

export function haversineMeters(a: LngLat, b: LngLat): number {
  const dLat = toRad(b[1] - a[1]);
  const dLng = toRad(b[0] - a[0]);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a[1])) * Math.cos(toRad(b[1])) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Ray-casting test against one linear ring. */
function inRing(pt: LngLat, ring: number[][]): boolean {
  let inside = false;
  const [x, y] = pt;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i] as [number, number];
    const [xj, yj] = ring[j] as [number, number];
    const crosses = yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi;
    if (crosses) inside = !inside;
  }
  return inside;
}

/** Point in polygon with holes (first ring is the outer boundary). */
export function pointInPolygon(pt: LngLat, rings: number[][][]): boolean {
  const [outer, ...holes] = rings;
  if (!outer || !inRing(pt, outer)) return false;
  return !holes.some((h) => inRing(pt, h));
}

export function pointInArea(pt: LngLat, geom: AreaGeometry): boolean {
  if (geom.type === 'Polygon') return pointInPolygon(pt, geom.coordinates);
  return geom.coordinates.some((poly) => pointInPolygon(pt, poly));
}

export function bboxOfArea(geom: AreaGeometry): BBox {
  const polys = geom.type === 'Polygon' ? [geom.coordinates] : geom.coordinates;
  const box: BBox = [Infinity, Infinity, -Infinity, -Infinity];
  for (const poly of polys) {
    for (const [lng, lat] of poly[0] ?? []) {
      if (lng === undefined || lat === undefined) continue;
      box[0] = Math.min(box[0], lng);
      box[1] = Math.min(box[1], lat);
      box[2] = Math.max(box[2], lng);
      box[3] = Math.max(box[3], lat);
    }
  }
  return box;
}

export function pointInBBox(pt: LngLat, box: BBox): boolean {
  return pt[0] >= box[0] && pt[0] <= box[2] && pt[1] >= box[1] && pt[1] <= box[3];
}

/** Destination point given start, bearing (deg from north) and distance (m). */
export function destination(start: LngLat, bearingDeg: number, distanceM: number): LngLat {
  const δ = distanceM / EARTH_RADIUS_M;
  const θ = toRad(bearingDeg);
  const φ1 = toRad(start[1]);
  const λ1 = toRad(start[0]);
  const φ2 = Math.asin(Math.sin(φ1) * Math.cos(δ) + Math.cos(φ1) * Math.sin(δ) * Math.cos(θ));
  const λ2 = λ1 + Math.atan2(Math.sin(θ) * Math.sin(δ) * Math.cos(φ1), Math.cos(δ) - Math.sin(φ1) * Math.sin(φ2));
  return [((toDeg(λ2) + 540) % 360) - 180, toDeg(φ2)];
}

/** Approximate circle as a closed polygon. */
export function circlePolygon(center: LngLat, radiusM: number, steps = 48): PolygonGeometry {
  const ring: number[][] = [];
  for (let i = 0; i < steps; i++) ring.push(destination(center, (i * 360) / steps, radiusM));
  ring.push(ring[0] as number[]);
  return { type: 'Polygon', coordinates: [ring] };
}

/**
 * How many degrees of the horizon a set of compass headings covers,
 * computed as 360 minus the largest gap between consecutive headings.
 * Used to check that a campsite pan actually swept around the site.
 */
export function headingCoverageDegrees(headings: number[]): number {
  const norm = [...new Set(headings.map((h) => ((h % 360) + 360) % 360))].sort((a, b) => a - b);
  if (norm.length < 2) return 0;
  let maxGap = 0;
  for (let i = 0; i < norm.length; i++) {
    const cur = norm[i] as number;
    const next = i === norm.length - 1 ? (norm[0] as number) + 360 : (norm[i + 1] as number);
    maxGap = Math.max(maxGap, next - cur);
  }
  return 360 - maxGap;
}
