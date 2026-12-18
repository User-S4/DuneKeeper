import { describe, expect, it } from 'vitest';
import { DEV_SETTINGS_HEADER, DEV_TOKEN_HEADER, encodeDevSettings, type DevSettings } from '@app/shared';
import { MockVisionProvider, type FrameInput, type VisionProvider } from '@app/vlm';
import { DEMO_CENTER, REFILL_A, checkIn, get, json, makePrivatePackDir, makeSubmission, makeTestApp, post, type TestApp } from './test-helpers';

const base = '/api/regions/demo-dunes/submissions';
const DEV: DevSettings = { mode: 'dev', camera: 'simulated' };

async function result(t: TestApp, id: string) {
  await t.idle();
  return json(await get(t, `${base}/${id}`));
}

/** Records the instructions each photo was analysed with. */
function recording(): VisionProvider & { seen: Array<string | undefined> } {
  const mock = new MockVisionProvider({ latencyMs: 0 });
  const seen: Array<string | undefined> = [];
  return {
    id: 'mock',
    model: 'mock-v1',
    seen,
    analyzeFrame: (frame: FrameInput) => {
      seen.push(frame.instructions);
      return mock.analyzeFrame(frame);
    },
  };
}

describe('dev mode', () => {
  it('judges a scan by the settings it was taken with', async () => {
    const t = makeTestApp('field');
    const ci = await checkIn(t);
    // The field profile expects a real camera; the test scan is simulated.
    const plain = await json(await post(t, base, makeSubmission(ci)));
    expect((await result(t, plain.id)).reasons).toContain('check:camera_source');

    const dev = await json(await post(t, base, { ...makeSubmission(ci), dev: DEV }));
    expect((await result(t, dev.id)).reasons).not.toContain('check:camera_source');
  });

  it('uses the settings header when the scan carries none', async () => {
    const t = makeTestApp('field');
    const ci = await checkIn(t);
    const res = await post(t, base, makeSubmission(ci), undefined, { [DEV_SETTINGS_HEADER]: encodeDevSettings(DEV) });
    expect((await result(t, (await json(res)).id)).reasons).not.toContain('check:camera_source');
  });

  it('sends the chosen scene and extra instructions to the AI', async () => {
    const vision = recording();
    const t = makeTestApp('field', { vision });
    const ci = await checkIn(t);
    await post(t, base, { ...makeSubmission(ci), dev: { ...DEV, scene: 'any', extraInstructions: 'Count paper cups as litter.' } });
    await t.idle();
    expect(vision.seen.length).toBeGreaterThan(0);
    for (const text of vision.seen) {
      expect(text).toContain('indoors or outdoors');
      expect(text).toContain('Count paper cups as litter.');
    }

    // Without dev settings, the standard (desert) instructions are used.
    const ci2 = await checkIn(t);
    vision.seen.length = 0;
    await post(t, base, { ...makeSubmission(ci2), dev: DEV });
    await t.idle();
    expect(vision.seen.every((x) => x === undefined)).toBe(true);
  });

  it('can switch off the location checks', async () => {
    const t = makeTestApp('field');
    const ci = await checkIn(t);
    const far: [number, number] = [54.3, 24.0];
    const on = await json(await post(t, base, { ...makeSubmission(ci, { location: far }), dev: DEV }));
    const onReasons = (await result(t, on.id)).reasons as string[];
    expect(onReasons.some((r) => r === 'check:inside_region' || r === 'check:campsite_geofence')).toBe(true);

    const ci2 = await checkIn(t);
    const off = await json(await post(t, base, { ...makeSubmission(ci2, { location: far }), dev: { ...DEV, locationChecks: false } }));
    const offReasons = (await result(t, off.id)).reasons as string[];
    expect(offReasons).not.toContain('check:inside_region');
    expect(offReasons).not.toContain('check:campsite_geofence');
  });

  it('production preview applies the production rules', async () => {
    const t = makeTestApp('field');
    const ci = await checkIn(t, 'demo-dunes', undefined, new Date(Date.now() - 10 * 60_000));
    const sub = await json(await post(t, base, { ...makeSubmission(ci), dev: { mode: 'preview' } }));
    // Production asks for an hour between arrival and the departure scan.
    expect((await result(t, sub.id)).reasons).toContain('check:checkin_age');
  });

  it('offers models and instructions on a test server only', async () => {
    const t = makeTestApp('field');
    const config = await json(await get(t, '/api/config'));
    expect(config.devAllowed).toBe(true);
    const options = await json(await get(t, '/api/dev/options'));
    expect(options.providers).toContainEqual({ id: 'mock', models: ['mock-v1'] });
    expect(options.defaults.primary).toEqual({ provider: 'mock', model: 'mock-v1' });
    expect(options.instructions.any).toContain('indoors or outdoors');

    const prod = makeTestApp('production');
    expect((await json(await get(prod, '/api/config'))).devAllowed).toBe(false);
    expect((await get(prod, '/api/dev/options')).status).toBe(404);
  });
});

describe('dev mode password', () => {
  const locked = { [DEV_TOKEN_HEADER]: '' };
  const devHeader = { [DEV_SETTINGS_HEADER]: encodeDevSettings({ mode: 'dev', camera: 'simulated' }) };

  it('treats a phone without the password as production preview, whatever it asks for', async () => {
    const t = makeTestApp('field');
    const ci = await checkIn(t, 'demo-dunes', undefined, new Date(Date.now() - 10 * 60_000));
    const sub = await json(await post(t, base, { ...makeSubmission(ci), dev: { ...DEV, locationChecks: false } }, undefined, { ...locked, ...devHeader }));
    expect((await result(t, sub.id)).reasons).toContain('check:checkin_age');

    const point = { clientId: crypto.randomUUID(), type: 'bin', name: 'Bin', location: DEMO_CENTER, createdAt: new Date().toISOString() };
    expect((await post(t, '/api/regions/demo-dunes/pois', point, undefined, { ...locked, ...devHeader })).status).toBe(403);
    expect((await post(t, '/api/regions/demo-dunes/pois', point, undefined, devHeader)).status).toBe(201);
  });

  it('checks the password through the options request, and is off until one is set', async () => {
    const t = makeTestApp('field');
    expect((await json(await get(t, '/api/config'))).devLock).toBe('password');
    expect((await get(t, '/api/dev/options', undefined, { [DEV_TOKEN_HEADER]: 'wrong-password' })).status).toBe(401);
    expect((await get(t, '/api/dev/options')).status).toBe(200);

    const unset = makeTestApp('field', { devToken: undefined });
    expect((await json(await get(unset, '/api/config'))).devLock).toBe('unset');
    expect((await get(unset, '/api/dev/options')).status).toBe(401);
    expect((await get(unset, '/api/dev/options', undefined, locked)).status).toBe(401);

    const sim = makeTestApp('sim', { devToken: undefined });
    expect((await json(await get(sim, '/api/config'))).devLock).toBe('open');
    expect((await get(sim, '/api/dev/options', undefined, locked)).status).toBe(200);
  });
});

describe('points placed anywhere in dev mode', () => {
  const dev = { [DEV_SETTINGS_HEADER]: encodeDevSettings({ mode: 'dev' }) };
  /** What production preview sends: same phone, no dev mode password. */
  const camper = { [DEV_TOKEN_HEADER]: '', [DEV_SETTINGS_HEADER]: encodeDevSettings({ mode: 'preview' }) };
  const here = 'adhoc~20.00~10.00';
  const far: [number, number] = [12.5, 22.5];

  it('stores a far-away point, shows it here and to someone who arrives there', async () => {
    const t = makeTestApp('field');
    const body = { clientId: crypto.randomUUID(), type: 'refill_station', name: 'Far tap', location: far, createdAt: new Date().toISOString() };
    const plain = await post(t, `/api/regions/${here}/pois`, body);
    expect(plain.status).toBe(422); // campers still add points only inside their area
    const { id } = await json(await post(t, `/api/regions/${here}/pois`, body, undefined, dev));

    const ids = async (area: string, headers: Record<string, string>) => (await json(await get(t, `/api/regions/${area}/pois`, undefined, headers))).pois.map((p: { id: string }) => p.id);
    const there = (await json(await get(t, `/api/regions/resolve?lat=${far[1] + 0.05}&lng=${far[0]}`, undefined, dev))).region.id;
    // Testers see it everywhere; campers (production preview) never do.
    for (const area of [here, there, 'adhoc~40.00~40.00']) expect(await ids(area, dev)).toEqual([id]);
    for (const area of [here, there]) expect(await ids(area, camper)).toEqual([]);
  });

  it('keeps testers\' stations and status reports away from campers', async () => {
    const t = makeTestApp('field');
    const at: [number, number] = [10, 20];
    const now = new Date().toISOString();
    const { id } = await json(await post(t, `/api/regions/${here}/pois`, { clientId: crypto.randomUUID(), type: 'refill_station', name: 'Test tap', location: at, createdAt: now }, undefined, dev));
    const refill = async (headers: Record<string, string>) => json(await post(t, `/api/regions/${here}/refills`, { clientId: crypto.randomUUID(), qrToken: id, scannedAt: now, location: at, accuracy: 5 }, undefined, headers));
    expect((await refill(camper)).reason).toBe('unknown_station');
    expect((await refill(dev)).accepted).toBe(true);

    // A status sent from dev mode about an official point stays with testers too.
    const demo = '/api/regions/demo-dunes';
    const report = (water: string, headers: Record<string, string>) => post(t, `${demo}/reports`, { clientId: crypto.randomUUID(), poiId: 'refill-a', water, reportedAt: now, location: REFILL_A }, undefined, headers);
    const water = async (headers: Record<string, string>) => (await json(await get(t, `${demo}/pois`, undefined, headers))).pois.find((p: { id: string }) => p.id === 'refill-a').latestReport?.water;
    expect((await report('empty', dev)).status).toBe(201);
    expect([await water(camper), await water(dev)]).toEqual([undefined, 'empty']);
    expect((await report('low', camper)).status).toBe(201);
    expect(await water(camper)).toBe('low');
  });

  it('logs refills from anywhere and without limits in dev mode, unless switched on', async () => {
    const t = makeTestApp('field');
    const now = new Date().toISOString();
    const refill = async (location: [number, number] | undefined, headers: Record<string, string>, area = 'demo-dunes') => json(await post(t, `/api/regions/${area}/refills`, { clientId: crypto.randomUUID(), qrToken: 'demo-refill-a', scannedAt: now, location, accuracy: 5 }, undefined, headers));
    for (let i = 0; i < 10; i++) expect((await refill([50, 50], dev)).accepted).toBe(true);
    expect((await refill(undefined, dev)).accepted).toBe(true);
    expect((await refill([50, 50], camper)).reason).toBe('outside_station_geofence');

    const strict = { [DEV_SETTINGS_HEADER]: encodeDevSettings({ mode: 'dev', anywhere: false, refillLimits: true }) };
    expect((await refill([50, 50], strict)).reason).toBe('outside_station_geofence');
    expect((await refill(REFILL_A, strict)).reason).toBe('cooldown');
  });

  it('gives only dev mode a test area, unless the dashboard switches them on', async () => {
    const t = makeTestApp('field');
    for (const setting of [undefined, false]) {
      t.regions.setManaged([], [], setting);
      expect(t.regions.resolve(far).region).toBeNull();
      expect(t.regions.resolve(far, true).match).toBe('adhoc');
    }
    t.regions.setManaged([], [], true);
    expect(t.regions.resolve(far).match).toBe('adhoc');
  });

  it('lists public areas with their points for use without signal', async () => {
    const t = makeTestApp('field', { privDir: makePrivatePackDir() });
    const { areas } = await json(await get(t, '/api/regions/offline'));
    expect(areas.map((a: { region: { id: string } }) => a.region.id)).toEqual(['demo-dunes']);
    expect(areas[0].pois.length).toBeGreaterThan(0);
  });
});
