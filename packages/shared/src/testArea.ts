import { circlePolygon, type LngLat } from './geo';
import { RegionRulesSchema, type RegionView } from './region';

/**
 * Temporary test area around a device that is in no service area (test servers only). Its id holds
 * its centre, so the server and an offline phone build exactly the same area without storing it.
 */
export const ADHOC_PREFIX = 'adhoc~';
const ADHOC_RADIUS_M = 30_000;

/** Ids round to ~1 km, so nearby testers share one area. */
export function testAreaAt(pt: LngLat): RegionView {
  return testAreaOf(`${ADHOC_PREFIX}${pt[1].toFixed(2)}~${pt[0].toFixed(2)}`)!;
}

/** The test area behind an id, or undefined if the id isn't one. */
export function testAreaOf(id: string): RegionView | undefined {
  if (!id.startsWith(ADHOC_PREFIX)) return undefined;
  const [lat, lng] = id.slice(ADHOC_PREFIX.length).split('~').map(Number);
  if (lat === undefined || lng === undefined || !Number.isFinite(lat) || !Number.isFinite(lng)) return undefined;
  if (Math.abs(lat) > 90 || Math.abs(lng) > 180) return undefined;
  const center: LngLat = [lng, lat];
  return {
    id,
    kind: 'adhoc',
    name: { en: 'Field test area', ar: 'منطقة اختبار ميداني' },
    boundary: circlePolygon(center, ADHOC_RADIUS_M),
    center,
    defaultZoom: 13,
    rules: RegionRulesSchema.parse({}),
    rewards: [{ id: 'badge-field-tester', kind: 'badge', title: { en: 'Field Tester', ar: 'مختبر ميداني' }, cost: { bottlesSaved: 0, cleanCampsites: 1 } }],
  };
}
