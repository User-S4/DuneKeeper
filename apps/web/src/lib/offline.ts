import { bboxOfArea, pointInArea, testAreaAt, type LngLat, type MySummary, type PoiStatusReport, type PoiView, type RegionView } from '@app/shared';
import type { OfflineAreas, RegionResolution, ServerConfig } from '../api/client';
import type { OutboxItem } from '../sync/outbox';
import { readJson, writeLocal } from './storage';

/**
 * What the app remembers so it works without signal: the server's settings, every service area with
 * its points, and the last area this phone was in. Shown at once on start, then refreshed.
 */
const CONFIG = 'saved:config';
const AREAS = 'saved:areas';
const VISITED = 'saved:visited';
const LAST = 'saved:last-area';
const points = (regionId: string) => `saved:points:${regionId}`;
const summary = (regionId: string) => `saved:me:${regionId}`;
const put = (key: string, value: unknown) => writeLocal(key, JSON.stringify(value));

export const saved = {
  config: () => readJson<ServerConfig>(CONFIG),
  saveConfig: (c: ServerConfig) => put(CONFIG, c),
  points: (regionId: string) => readJson<PoiView[]>(points(regionId)),
  savePoints: (regionId: string, p: PoiView[]) => put(points(regionId), p),
  summary: (regionId: string) => readJson<MySummary>(summary(regionId)),
  saveSummary: (regionId: string, s: MySummary) => put(summary(regionId), s),
  last: () => readJson<RegionResolution>(LAST),
  saveLast: (r: RegionResolution) => put(LAST, r),
  /** Every service area and its points, downloaded while there is signal. */
  saveAreas(list: OfflineAreas['areas']) {
    put(AREAS, list.map((a) => a.region));
    for (const a of list) put(points(a.region.id), a.pois);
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

/** The area's points, with the points and status reports still waiting on this phone. */
export function withQueued(pois: PoiView[], items: OutboxItem[]): PoiView[] {
  const waiting = items.filter((i) => i.state === 'pending');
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
