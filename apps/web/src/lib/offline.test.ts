import { describe, expect, it } from 'vitest';
import { circlePolygon, publicSpot, testAreaAt, testAreaOf, type LngLat, type PoiView, type RegionView } from '@app/shared';
import type { OutboxItem } from '../sync/outbox';
import { tilesIn, tilesToSave } from '../map/offlineMap';
import { resolveSaved, withQueued, withQueuedCamels } from './offline';

const area = (id: string, center: LngLat, radiusM: number): RegionView => ({ ...testAreaAt(center), id, kind: 'live', boundary: circlePolygon(center, radiusM) });
const item = (kind: OutboxItem['kind'], body: unknown, state: OutboxItem['state'] = 'pending', mode: 'dev' | 'preview' = 'dev') => ({ id: 'x', kind, regionId: 'a', path: '', body, createdAt: '', attempts: 0, state, dev: { mode } }) as OutboxItem;

describe('finding the area without signal', () => {
  const big = area('big', [10, 20], 20_000);
  const small = area('small', [10, 20], 2_000);

  it('uses saved areas, the smallest first', () => {
    expect(resolveSaved([10, 20], [big, small], { testAreas: false, listKnown: true })).toMatchObject({ match: 'contains', region: { id: 'small' } });
    expect(resolveSaved([10.1, 20], [big, small], { testAreas: false, listKnown: true }).region?.id).toBe('big');
  });

  it('builds the same test area as the server where those are on', () => {
    const r = resolveSaved([30.001, 5.002], [big], { testAreas: true, listKnown: true });
    expect(r.match).toBe('adhoc');
    expect(testAreaOf(r.region!.id)).toEqual(r.region);
  });

  it('says "outside" only when the list of areas is known', () => {
    expect(resolveSaved([30, 5], [], { testAreas: false, listKnown: true }).match).toBe('none');
    expect(resolveSaved([30, 5], [], { testAreas: false, listKnown: false }).match).toBe('unknown');
  });
});

describe('points and reports waiting to be sent', () => {
  const tap: PoiView = { id: 'tap', type: 'refill_station', name: { en: 'Tap' }, location: [10, 20], source: 'pack', latestReport: { clientId: 'r0', poiId: 'tap', water: 'low', queue: 'long', reportedAt: '2026-01-01T00:00:00Z' } };

  it('shows them straight away', () => {
    const added = item('community_poi', { clientId: 'n1', type: 'bin', name: 'New bin', location: [10.5, 20.5] });
    const reports = [
      item('poi_report', { clientId: 'r1', poiId: 'tap', water: 'empty', queue: undefined, reportedAt: '2026-01-02T00:00:00Z' }),
      item('poi_report', { clientId: 'r2', poiId: 'c-n1', binFill: 'full', reportedAt: '2026-01-02T00:00:00Z' }),
    ];
    const [a, b] = withQueued([tap], [added, ...reports], 'dev');
    expect(a!.latestReport).toMatchObject({ water: 'empty', queue: 'long', reportedAt: '2026-01-02T00:00:00Z' });
    expect(b).toMatchObject({ id: 'c-n1', name: { en: 'New bin' }, latestReport: { binFill: 'full' } });
  });

  it('does not repeat a point the server already lists, or show refused ones', () => {
    const b = { clientId: 'n1', type: 'bin', name: 'New bin', location: [10, 20] };
    expect(withQueued([{ ...tap, id: 'c-n1' }], [item('community_poi', b)], 'dev')).toHaveLength(1);
    expect(withQueued([], [item('community_poi', b, 'failed')], 'dev')).toHaveLength(0);
  });

  it('keeps what was added in dev mode out of production preview', () => {
    const b = { clientId: 'n1', type: 'bin', name: 'New bin', location: [10, 20] };
    const report = item('poi_report', { clientId: 'r1', poiId: 'tap', water: 'empty', reportedAt: '2026-01-02T00:00:00Z' });
    expect(withQueued([tap], [item('community_poi', b), report], 'preview')).toEqual([tap]);
    expect(withQueued([tap], [item('community_poi', b, 'pending', 'preview')], 'preview')).toHaveLength(2);
  });
});

describe('map tiles to save', () => {
  it('covers the spot down to street level and stays small for a large area', () => {
    const at: LngLat = [54.4, 24.4];
    const tiles = tilesToSave([53.4, 23.4, 55.4, 25.4], at);
    const [street] = tilesIn([at[0], at[1], at[0], at[1]], 14);
    expect(tiles).toContainEqual(street);
    expect(tiles).toContainEqual([0, 0, 0]);
    expect(tiles.length).toBeLessThan(250);
  });
});

describe('camel sightings waiting to be sent', () => {
  const s = { clientId: 'n1', herd: '2-5', nearLitter: 'yes', location: [10, 20], accuracy: 5, seenAt: '2026-01-02T00:00:00Z' };

  it('show straight away, at the same rounded spot the server will give', () => {
    const [mine] = withQueuedCamels([], [item('camel_sighting', s)], 'dev');
    expect(mine).toEqual({ id: 's-n1', herd: '2-5', nearLitter: 'yes', location: publicSpot([10, 20]), seenAt: s.seenAt, waiting: true });
  });

  it('are not repeated once the server lists them, nor shown when refused or made in dev mode', () => {
    const listed = withQueuedCamels([], [item('camel_sighting', s)], 'dev');
    expect(withQueuedCamels(listed, [item('camel_sighting', s)], 'dev')).toHaveLength(1);
    expect(withQueuedCamels([], [item('camel_sighting', s, 'failed')], 'dev')).toHaveLength(0);
    expect(withQueuedCamels([], [item('camel_sighting', s)], 'preview')).toHaveLength(0);
    expect(withQueuedCamels([], [item('camel_sighting', s, 'pending', 'preview')], 'preview')).toHaveLength(1);
  });
});
