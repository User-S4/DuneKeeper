import { rmSync } from 'node:fs';
import { dirname } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { DEV_SETTINGS_HEADER, DEV_TOKEN_HEADER, encodeDevSettings } from '@app/shared';
import { DEMO_CENTER as DC, DEV_TOKEN, DEVICE, json, makePrivatePackDir, makeTestApp } from './test-helpers';

const DEMO_CENTER = { lat: DC[1], lng: DC[0] };
const FAR_AWAY = { lat: 10, lng: 10 };
const privDir = makePrivatePackDir();
afterAll(() => rmSync(dirname(privDir), { recursive: true, force: true }));

const makeApp = (profileId: 'sim' | 'field' | 'production') => makeTestApp(profileId, { privDir }).app;

describe('region resolution by profile', () => {
  it('sim always falls back to the demo region', async () => {
    const app = makeApp('sim');
    const r = await json(await app.request(`/api/regions/resolve?lat=${FAR_AWAY.lat}&lng=${FAR_AWAY.lng}`));
    expect(r.match).toBe('fallback-demo');
    expect(r.region.id).toBe('demo-dunes');
  });

  it('field matches a live pack by location; elsewhere only dev mode gets a test area', async () => {
    const app = makeApp('field');
    const live = await json(await app.request(`/api/regions/resolve?lat=10&lng=10`));
    expect(live.region.id).toBe('test-live');
    const elsewhere = (headers: Record<string, string>) => app.request(`/api/regions/resolve?lat=24.5&lng=50.1`, { headers });
    expect(await json(await elsewhere({}))).toEqual({ region: null, match: 'none' });
    const adhoc = await json(await elsewhere({ [DEV_TOKEN_HEADER]: DEV_TOKEN, [DEV_SETTINGS_HEADER]: encodeDevSettings({ mode: 'dev' }) }));
    expect(adhoc.match).toBe('adhoc');
    expect(adhoc.region.kind).toBe('adhoc');
    const again = await app.request(`/api/regions/${encodeURIComponent(adhoc.region.id)}`);
    expect(again.status).toBe(200);
  });

  it('production ignores demo packs and has no fallback', async () => {
    const app = makeApp('production');
    const demo = await json(await app.request(`/api/regions/resolve?lat=${DEMO_CENTER.lat}&lng=${DEMO_CENTER.lng}`));
    expect(demo).toEqual({ region: null, match: 'none' });
    expect((await app.request('/api/regions/demo-dunes')).status).toBe(404);
  });

  it('never exposes QR tokens', async () => {
    const app = makeApp('field');
    const body = await (await app.request('/api/regions/test-live/pois')).text();
    expect(body).not.toContain('secret');
  });
});

describe('status reports', () => {
  const report = (overrides: Record<string, unknown> = {}) => ({
    clientId: crypto.randomUUID(),
    poiId: 'refill-a',
    water: 'available',
    temperature: 'cold',
    queue: 'short',
    reportedAt: new Date().toISOString(),
    ...overrides,
  });
  const post = (app: ReturnType<typeof makeApp>, region: string, body: unknown) =>
    app.request(`/api/regions/${region}/reports`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-device-id': DEVICE },
      body: JSON.stringify(body),
    });

  it('stores once per clientId and shows as latest', async () => {
    const app = makeApp('sim');
    const r = report();
    expect((await post(app, 'demo-dunes', r)).status).toBe(201);
    const dup = await json(await post(app, 'demo-dunes', r));
    expect(dup.duplicate).toBe(true);
    const { pois } = await json(await app.request('/api/regions/demo-dunes/pois'));
    expect(pois.find((p: any) => p.id === 'refill-a').latestReport.water).toBe('available');
  });

  it('requires proximity outside sim', async () => {
    const app = makeApp('field');
    expect((await post(app, 'test-live', report({ poiId: 'r1' }))).status).toBe(422);
    expect((await post(app, 'test-live', report({ poiId: 'r1', location: [10.001, 10.001] }))).status).toBe(201);
  });

  it('rejects requests without a device id', async () => {
    const app = makeApp('sim');
    const res = await app.request('/api/regions/demo-dunes/reports', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(report()),
    });
    expect(res.status).toBe(400);
  });
});

describe('community points', () => {
  it('are blocked in production', async () => {
    const app = makeApp('production');
    const res = await app.request('/api/regions/test-live/pois', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-device-id': DEVICE },
      body: JSON.stringify({ clientId: crypto.randomUUID(), type: 'bin', name: 'x', location: [10, 10], createdAt: new Date().toISOString() }),
    });
    expect(res.status).toBe(403);
  });

  it('can be added in field mode and then listed', async () => {
    const app = makeApp('field');
    const res = await app.request('/api/regions/test-live/pois', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-device-id': DEVICE, [DEV_TOKEN_HEADER]: DEV_TOKEN },
      body: JSON.stringify({ clientId: crypto.randomUUID(), type: 'bin', name: 'Bin by the track', location: [10.02, 10.02], createdAt: new Date().toISOString() }),
    });
    expect(res.status).toBe(201);
    const { pois } = await json(await app.request('/api/regions/test-live/pois', { headers: { [DEV_TOKEN_HEADER]: DEV_TOKEN } }));
    expect(pois.some((p: any) => p.source === 'community' && p.name.en === 'Bin by the track')).toBe(true);
  });
});
