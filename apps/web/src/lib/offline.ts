import { bboxOfArea, pointInArea, testAreaAt, type AppMode, type LngLat, type MySummary, type PoiStatusReport, type PoiView, type RegionView } from '@app/shared';
import type { OfflineAreas, RegionResolution, ServerConfig } from '../api/client';
import type { OutboxItem } from '../sync/outbox';
import type { Fix } from '../location/sources';
import { readJson, writeLocal } from './storage';

/**
 * What the app remembers so it works without signal: the server's settings, every service area with
 * its points, and the last area this phone was in. Shown at once on start, then refreshed.
 */
const CONFIG = 'saved:config';
const AREAS = 'saved:areas';
const VISITED = 'saved:visited';
const LAST = 'saved:last-area';
const FIX = 'saved:last-position';
/** Dev mode sees more than campers do, so each mode keeps its own copy. */
const points = (mode: AppMode, regionId: string) => `saved:points:${mode}:${regionId}`;
const summary = (mode: AppMode, regionId: string) => `saved:me:${mode}:${regionId}`;
const put = (key: string, value: unknown) => writeLocal(key, JSON.stringify(value));

export const saved = {
  config: () => readJson<ServerConfig>(CONFIG),
  saveConfig: (c: ServerConfig) => put(CONFIG, c),
  points(mode: AppMode, regionId: string): PoiView[] | null {
    // Dev mode opened without signal for the first time: what campers see is better than nothing. Never the other way round.
    return readJson<PoiView[]>(points(mode, regionId)) ?? (mode === 'dev' ? readJson<PoiView[]>(points('preview', regionId)) : null);
  },
  savePoints: (mode: AppMode, regionId: string, p: PoiView[]) => put(points(mode, regionId), p),
  summary: (mode: AppMode, regionId: string) => readJson<MySummary>(summary(mode, regionId)),
  saveSummary: (mode: AppMode, regionId: string, s: MySummary) => put(summary(mode, regionId), s),
  /** The last GPS position, for when there is none yet (indoors, or the first minutes without signal). */
  position: () => readJson<Fix>(FIX),
  savePosition: (f: Fix) => put(FIX, f),
  areas: () => readJson<RegionView[]>(AREAS) ?? [],
  last: () => readJson<RegionResolution>(LAST),
  saveLast: (r: RegionResolution) => put(LAST, r),
  /** Every service area and its points, downloaded while there is signal. */
  saveAreas(mode: AppMode, list: OfflineAreas['areas']) {
    put(AREAS, list.map((a) => a.region));
    for (const a of list) put(points(mode, a.region.id), a.pois);
  },
  /** The server's answer for a position: remember the area, and forget ones that no longer apply there. */
  saveAnswer(pt: LngLat, r: RegionResolution) {
    const others = (readJson<RegionView[]>(VISITED) ?? []).filter((a) => a.id !== r.region?.id && !pointInArea(pt, a.boundary));
    put(VISITED, r.region && r.match === 'contains' ? [r.region, ...others].slice(0, 10) : others);
  },
};

const size = (a: RegionView) => {
  const [w, s, e, n] = bboxOfArea(a.boundary);
  return (e - w) * (n - s);
};

/** Work out the area from what is saved on the phone, the way the server would. */
export function resolveSaved(pt: LngLat, areas: RegionView[], opts: { testAreas: boolean; listKnown: boolean }): RegionResolution {
  const region = areas.filter((a) => pointInArea(pt, a.boundary)).sort((a, b) => size(a) - size(b))[0];
  if (region) return { region, match: 'contains' };
  if (opts.testAreas) return { region: testAreaAt(pt), match: 'adhoc' };
  // Without the list, "outside any service area" would be a guess.
  return { region: null, match: opts.listKnown ? 'none' : 'unknown' };
}

export function resolveOffline(pt: LngLat, testAreas: boolean): RegionResolution {
  const list = readJson<RegionView[]>(AREAS);
  return resolveSaved(pt, [...(list ?? []), ...(readJson<RegionView[]>(VISITED) ?? [])], { testAreas, listKnown: !!list });
}

interface QueuedPoint {
  clientId: string;
  type: PoiView['type'];
  name: string;
  location: LngLat;
}

/** A point as the server will store it, shown while it is still waiting to be sent. */
export const queuedPoint = (b: QueuedPoint): PoiView => ({ id: `c-${b.clientId}`, type: b.type, name: { en: b.name }, location: b.location, source: 'community', latestReport: null });

/** The area's points, with the points and status reports still waiting on this phone. Those made in dev mode show in dev mode only. */
export function withQueued(pois: PoiView[], items: OutboxItem[], mode: AppMode): PoiView[] {
  const waiting = items.filter((i) => i.state === 'pending' && (mode === 'dev' || i.dev?.mode !== 'dev'));
  const known = new Set(pois.map((p) => p.id));
  const added = waiting.filter((i) => i.kind === 'community_poi').map((i) => queuedPoint(i.body as QueuedPoint)).filter((p) => !known.has(p.id));
  const reports = waiting.filter((i) => i.kind === 'poi_report').map((i) => i.body as PoiStatusReport);
  if (!added.length && !reports.length) return pois;
  return [...pois, ...added].map((p) => {
    const mine = reports.filter((r) => r.poiId === p.id);
    if (!mine.length) return p;
    // A field left out of a report keeps its earlier value.
    const latestReport = mine.reduce<PoiStatusReport>((acc, r) => ({ ...acc, ...Object.fromEntries(Object.entries(r).filter(([, v]) => v !== undefined)) }) as PoiStatusReport, (p.latestReport ?? {}) as PoiStatusReport);
    return { ...p, latestReport };
  });
}
