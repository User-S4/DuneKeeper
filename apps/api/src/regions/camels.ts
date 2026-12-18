import { and, between, desc, eq, gte, or } from 'drizzle-orm';
import { bboxOfArea, pointInArea, publicSpot, type CamelSighting, type LngLat, type RegionPack, type RegionView, type StaffCamelSighting } from '@app/shared';
import { schema, type Db } from '../db';
import type { Audience } from './registry';

const DAY_MS = 86_400_000;

/** Example sightings from demo areas' files, by area id (see `RegionPack.camels`). */
const demoCamels = new Map<string, RegionPack['camels']>();
export function setDemoCamels(regionId: string, camels: RegionPack['camels']): void {
  if (camels.length) demoCamels.set(regionId, camels);
}

function demoSightings(regionId: string, since: string | undefined, now = Date.now()): StaffCamelSighting[] {
  return (demoCamels.get(regionId) ?? [])
    .map((c) => {
      const seenAt = new Date(now - c.daysAgo * DAY_MS).toISOString();
      return { id: c.id, herd: c.herd, nearLitter: c.nearLitter, location: c.location, seenAt, receivedAt: seenAt, byStaff: true, tester: false, demo: true };
    })
    .filter((c) => !since || c.seenAt >= since);
}

/** The newest ones are plenty for a map or a list. */
export const MAX_CAMELS = 500;

/**
 * Sightings in an area, newest first, whichever area they were reported under. Those reported in dev
 * mode are for testers and staff only, who also get the area's own ones made outside its outline.
 */
export async function listCamels(db: Db, region: RegionView, audience: Audience, since?: string): Promise<StaffCamelSighting[]> {
  const s = schema.camelSightings;
  const [w, south, e, n] = bboxOfArea(region.boundary);
  const inBox = and(between(s.lng, w, e), between(s.lat, south, n));
  const campers = audience === 'campers';
  const rows = await db
    .select()
    .from(s)
    .where(and(campers ? inBox : or(inBox, eq(s.regionId, region.id)), since ? gte(s.seenAt, since) : undefined, campers ? eq(s.tester, false) : undefined))
    .orderBy(desc(s.seenAt))
    .limit(MAX_CAMELS)
    .all();
  const stored: StaffCamelSighting[] = rows
    .filter((r) => (!campers && r.regionId === region.id) || pointInArea([r.lng, r.lat], region.boundary))
    .map((r) => ({
      id: r.id,
      herd: r.herd as StaffCamelSighting['herd'],
      nearLitter: (r.nearLitter as StaffCamelSighting['nearLitter']) ?? undefined,
      location: [r.lng, r.lat] as LngLat,
      seenAt: r.seenAt,
      receivedAt: r.receivedAt,
      byStaff: r.deviceId === null,
      tester: r.tester,
    }));
  return [...stored, ...demoSightings(region.id, since)].sort((a, b) => b.seenAt.localeCompare(a.seenAt)).slice(0, MAX_CAMELS);
}

/** For the app's map: rounded positions, and nothing about who reported it or when it arrived. */
export async function publicCamels(db: Db, region: RegionView, audience: Audience, since: string): Promise<CamelSighting[]> {
  return (await listCamels(db, region, audience, since)).map(({ id, herd, nearLitter, location, seenAt }) => ({ id, herd, nearLitter, location: publicSpot(location), seenAt }));
}
