import { describe, expect, it } from 'vitest';
import { encodeDevSettings, type AdminPoint, type AdminPointInput, type AdminSettingsInput, type AdminState, type AreaInput } from '@app/shared';
import { MockVisionProvider, type FrameInput } from '@app/vlm';
import { DEVICE, DEVICE_2, checkIn, get, json, makePrivatePackDir, makeSubmission, makeTestApp, post, type TestApp } from './test-helpers';

const TOKEN = 'test-staff-token';
const HERE: [number, number] = [20, 20];
/** About 110 m north of HERE. */
const NEARBY: [number, number] = [20, 20.001];
const FAR: [number, number] = [25, 25];

const area = (over: Partial<AreaInput> = {}): AreaInput => ({
  name: { en: 'Test Beach', ar: '' },
  active: true,
  shape: { type: 'circle', center: HERE, radiusM: 2000 },
  rules: { campsiteGeofenceMeters: 200, refillGeofenceMeters: 75, refillCooldownMinutes: 30, dailyRefillCap: 8 },
  rewards: [{ kind: 'badge', title: { en: 'First refill' }, cost: { bottlesSaved: 1, cleanCampsites: 0 } }],
  ...over,
});
const station = (over: Partial<AdminPointInput> = {}): AdminPointInput => ({ type: 'refill_station', name: { en: 'Tap' }, location: HERE, active: true, ...over });

function call(t: TestApp, method: string, path: string, body?: unknown, token: string | null = TOKEN) {
  return t.app.request(`/api/staff/admin${path}`, {
    method,
    headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}
const state = async (t: TestApp): Promise<AdminState> => json(await call(t, 'GET', '/state'));
const points = async (t: TestApp, id: string): Promise<{ points: AdminPoint[]; visitors: AdminPoint[]; builtIn: AdminPoint[] }> => json(await call(t, 'GET', `/areas/${id}/points`));
const resolve = async (t: TestApp, [lng, lat]: [number, number]) => json(await get(t, `/api/regions/resolve?lat=${lat}&lng=${lng}`));
async function makeArea(t: TestApp, over?: Partial<AreaInput>): Promise<string> {
  const r = await call(t, 'POST', '/areas', area(over));
  expect(r.status).toBe(201);
  return (await json(r)).id;
}
async function makeStation(t: TestApp, areaId: string, over?: Partial<AdminPointInput>): Promise<AdminPoint> {
  const r = await call(t, 'POST', `/areas/${areaId}/points`, station(over));
  expect(r.status).toBe(201);
  const { id } = await json(r);
  return (await points(t, areaId)).points.find((p) => p.id === id)!;
}
const refill = async (t: TestApp, areaId: string, qrToken: string, location = HERE, device = DEVICE) =>
  json(await post(t, `/api/regions/${areaId}/refills`, { clientId: crypto.randomUUID(), qrToken, scannedAt: new Date().toISOString(), location, accuracy: 5 }, device));
const settings = (t: TestApp, s: AdminSettingsInput) => call(t, 'PUT', '/settings', s);

describe('access', () => {
  it('needs the staff token', async () => {
    const t = makeTestApp('production', { staffToken: TOKEN });
    expect((await call(t, 'GET', '/state', undefined, null)).status).toBe(401);
    expect((await call(t, 'POST', '/areas', area(), 'wrong-token-here')).status).toBe(401);
  });

  it('is read-only on a test server without a token, and off in production', async () => {
    const field = makeTestApp('field');
    expect((await state(field)).canEdit).toBe(false);
    expect((await call(field, 'POST', '/areas', area(), null)).status).toBe(403);
    expect((await call(makeTestApp('production'), 'GET', '/state', undefined, null)).status).toBe(503);
  });
});

describe('service areas', () => {
  it('make a production server work inside them and nowhere else', async () => {
    const t = makeTestApp('production', { staffToken: TOKEN });
    expect((await resolve(t, HERE)).match).toBe('none');
    const id = await makeArea(t);
    expect(await resolve(t, HERE)).toMatchObject({ match: 'contains', region: { id, name: { en: 'Test Beach' } } });
    expect(await resolve(t, FAR)).toEqual({ region: null, match: 'none' });
  });

  it('decide where preview works on a test server too, unless test areas are switched on', async () => {
    const t = makeTestApp('field', { staffToken: TOKEN });
    expect((await resolve(t, HERE)).match).toBe('none');
    await makeArea(t);
    expect((await resolve(t, HERE)).match).toBe('contains');
    expect((await resolve(t, FAR)).match).toBe('none');
    await settings(t, { testAreas: true });
    expect((await resolve(t, FAR)).match).toBe('adhoc');
  });

  it('never offer test areas in production', async () => {
    const t = makeTestApp('production', { staffToken: TOKEN });
    await settings(t, { testAreas: true });
    expect((await resolve(t, FAR)).match).toBe('none');
  });

  it('can be switched off, redrawn and deleted', async () => {
    const t = makeTestApp('production', { staffToken: TOKEN });
    const id = await makeArea(t);
    await call(t, 'PUT', `/areas/${id}`, area({ active: false }));
    expect((await resolve(t, HERE)).match).toBe('none');
    // Uploads already under way still reach it.
    expect((await get(t, `/api/regions/${id}`)).status).toBe(200);
    const square: [number, number][] = [[24.9, 24.9], [25.1, 24.9], [25.1, 25.1], [24.9, 25.1]];
    await call(t, 'PUT', `/areas/${id}`, area({ shape: { type: 'polygon', points: square } }));
    expect((await resolve(t, HERE)).match).toBe('none');
    expect((await resolve(t, FAR)).match).toBe('contains');
    expect((await state(t)).areas[0]!.shape).toEqual({ type: 'polygon', points: square });
    expect((await call(t, 'DELETE', `/areas/${id}`)).status).toBe(200);
    expect((await resolve(t, FAR)).match).toBe('none');
    expect((await call(t, 'DELETE', `/areas/${id}`)).status).toBe(404);
  });

  it('prefer the smaller area where two overlap', async () => {
    const t = makeTestApp('production', { staffToken: TOKEN });
    await makeArea(t, { name: { en: 'Big' }, shape: { type: 'circle', center: HERE, radiusM: 50_000 } });
    const small = await makeArea(t, { name: { en: 'Small' } });
    expect((await resolve(t, HERE)).region.id).toBe(small);
  });

  it('are kept in the database, so a restarted server has them', async () => {
    const t = makeTestApp('production', { staffToken: TOKEN });
    const id = await makeArea(t);
    const restarted = makeTestApp('production', { staffToken: TOKEN, db: t.db });
    expect((await resolve(restarted, HERE)).region.id).toBe(id);
  });

  it('refuse invalid input', async () => {
    const t = makeTestApp('production', { staffToken: TOKEN });
    for (const bad of [area({ name: { en: ' ' } }), area({ shape: { type: 'circle', center: HERE, radiusM: 1 } }), area({ shape: { type: 'polygon', points: [HERE, FAR] } })]) {
      const r = await call(t, 'POST', '/areas', bad);
      expect(r.status).toBe(422);
      expect((await json(r)).error).toBe('invalid_body');
    }
  });

  it('are listed next to built-in ones, with the scans waiting in each', async () => {
    const t = makeTestApp('production', { staffToken: TOKEN, privDir: makePrivatePackDir() });
    await makeArea(t);
    expect((await state(t)).areas.map((a) => [a.source, a.toReview])).toEqual([['admin', 0], ['built_in', 0]]);
  });
});

describe('refill stations and codes', () => {
  it('get a QR code and a number that both log a refill', async () => {
    const t = makeTestApp('production', { staffToken: TOKEN });
    const id = await makeArea(t);
    const st = await makeStation(t, id);
    expect(st.codes.map((c) => c.kind)).toEqual(['qr', 'number']);
    expect(await refill(t, id, st.codes[0]!.code)).toMatchObject({ accepted: true, poiId: st.id });
    expect(await refill(t, id, st.codes[1]!.code, HERE, DEVICE_2)).toMatchObject({ accepted: true, poiId: st.id });
    const map = await json(await get(t, `/api/regions/${id}/pois`));
    expect(map.pois).toHaveLength(1);
    expect(JSON.stringify(map)).not.toContain(st.codes[0]!.code);
  });

  it('accept other codes, such as one already printed on a dispenser', async () => {
    const t = makeTestApp('production', { staffToken: TOKEN });
    const id = await makeArea(t);
    const code = 'https://dispenser.example/unit?id=42&x=هلا';
    await makeStation(t, id, { codes: [{ kind: 'extra', code, enabled: true }] });
    expect((await refill(t, id, code)).accepted).toBe(true);
    expect(await refill(t, id, `${code}3`)).toMatchObject({ accepted: false, reason: 'unknown_station' });
  });

  it('stop working when a code or the whole station is switched off', async () => {
    const t = makeTestApp('production', { staffToken: TOKEN });
    const id = await makeArea(t);
    const st = await makeStation(t, id);
    const [qr, number] = st.codes as [AdminPoint['codes'][0], AdminPoint['codes'][0]];
    await call(t, 'PUT', `/areas/${id}/points/${st.id}`, station({ codes: [{ ...qr, enabled: false }, number] }));
    expect(await refill(t, id, qr.code)).toMatchObject({ accepted: false, reason: 'code_off' });
    expect((await refill(t, id, number.code)).accepted).toBe(true);
    await call(t, 'PUT', `/areas/${id}/points/${st.id}`, station({ active: false, codes: [qr, number] }));
    expect(await refill(t, id, number.code, HERE, DEVICE_2)).toMatchObject({ accepted: false, reason: 'code_off' });
    expect((await json(await get(t, `/api/regions/${id}/pois`))).pois).toHaveLength(0);
  });

  it('refuse a code another station already uses', async () => {
    const t = makeTestApp('production', { staffToken: TOKEN });
    const id = await makeArea(t);
    const st = await makeStation(t, id);
    const r = await call(t, 'POST', `/areas/${id}/points`, station({ codes: [{ kind: 'qr', code: st.codes[0]!.code, enabled: true }] }));
    expect([r.status, await json(r)]).toEqual([422, { error: 'code_in_use', detail: st.codes[0]!.code }]);
    // Saving a station again with its own codes is fine.
    expect((await call(t, 'PUT', `/areas/${id}/points/${st.id}`, station({ codes: st.codes }))).status).toBe(200);
  });

  it('can be placed, moved and deleted anywhere, with no distance limit for the admin', async () => {
    const t = makeTestApp('production', { staffToken: TOKEN });
    const id = await makeArea(t);
    const st = await makeStation(t, id, { location: FAR });
    const token = st.codes[0]!.code;
    expect((await refill(t, id, token)).reason).toBe('outside_station_geofence');
    await call(t, 'PUT', `/areas/${id}/points/${st.id}`, station({ location: HERE, codes: st.codes }));
    expect((await refill(t, id, token)).accepted).toBe(true);
    expect((await call(t, 'DELETE', `/areas/${id}/points/${st.id}`)).status).toBe(200);
    expect((await refill(t, id, token)).reason).toBe('unknown_station');
  });

  it('work where they stand, whichever area they were added under', async () => {
    const t = makeTestApp('production', { staffToken: TOKEN });
    const first = await makeArea(t);
    const st = await makeStation(t, first, { location: FAR });
    const code = st.codes[0]!.code;
    // No area covers the spot yet; once one does, the station is there.
    expect((await resolve(t, FAR)).match).toBe('none');
    const second = await makeArea(t, { name: { en: 'Far Dunes', ar: '' }, shape: { type: 'circle', center: FAR, radiusM: 2000 } });
    expect((await resolve(t, FAR)).region.id).toBe(second);
    expect((await json(await get(t, `/api/regions/${second}/pois`))).pois.map((p: { id: string }) => p.id)).toContain(st.id);
    expect((await refill(t, second, code, FAR)).accepted).toBe(true);
    expect((await refill(t, second, code, HERE, DEVICE_2)).reason).toBe('outside_station_geofence');
  });

  it('show up in a test area around them on a test server', async () => {
    const t = makeTestApp('field', { staffToken: TOKEN });
    await settings(t, { testAreas: true });
    const here = (await resolve(t, HERE)).region.id;
    const st = await makeStation(t, here, { location: FAR });
    const there = (await resolve(t, FAR)).region.id;
    expect(there).not.toBe(here);
    const camper = { 'x-dev-token': '' };
    expect((await json(await get(t, `/api/regions/${there}/pois`, undefined, camper))).pois.map((p: { id: string }) => p.id)).toEqual([st.id]);
  });

  it('follow the rules set for their area', async () => {
    const t = makeTestApp('production', { staffToken: TOKEN });
    const id = await makeArea(t, { rules: { campsiteGeofenceMeters: 200, refillGeofenceMeters: 300, refillCooldownMinutes: 0, dailyRefillCap: 2 } });
    const token = (await makeStation(t, id)).codes[0]!.code;
    expect((await refill(t, id, token, NEARBY)).accepted).toBe(true);
    expect((await refill(t, id, token)).accepted).toBe(true);
    expect((await refill(t, id, token)).reason).toBe('daily_cap');
  });

  it('can be added in bulk, all or none', async () => {
    const t = makeTestApp('production', { staffToken: TOKEN });
    const id = await makeArea(t);
    const list = Array.from({ length: 12 }, (_, i) => station({ name: { en: `S${i + 1}` }, codes: [{ kind: 'qr', code: `bulk-${i + 1}`, enabled: true }] }));
    expect(await json(await call(t, 'POST', `/areas/${id}/points/import`, { points: list }))).toEqual({ added: 12 });
    const saved = (await points(t, id)).points;
    expect(saved.map((p) => p.name.en)).toEqual(list.map((p) => p.name.en));
    expect(new Set(saved.map((p) => p.codes[1]!.code)).size).toBe(12);
    expect((await call(t, 'POST', `/areas/${id}/points/import`, { points: [station(), list[0]] })).status).toBe(422);
    expect((await points(t, id)).points).toHaveLength(12);
  });

  it('can replace a point a visitor added, keeping its printed code', async () => {
    const t = makeTestApp('field', { staffToken: TOKEN });
    const id = await makeArea(t);
    const { id: pid } = await json(await post(t, `/api/regions/${id}/pois`, { clientId: crypto.randomUUID(), type: 'refill_station', name: 'Found tap', location: HERE, createdAt: new Date().toISOString() }));
    expect((await points(t, id)).visitors).toHaveLength(1);
    expect((await call(t, 'POST', `/areas/${id}/visitor-points/${pid}/adopt`)).status).toBe(201);
    const after = await points(t, id);
    expect([after.visitors.length, after.points[0]!.name.en]).toEqual([0, 'Found tap']);
    expect((await refill(t, id, pid)).accepted).toBe(true);
  });
});

describe('temporary test areas', () => {
  const preview = { 'x-dev-token': '' };

  it('can become one named area that keeps what was recorded in them', async () => {
    const t = makeTestApp('field', { staffToken: TOKEN });
    await settings(t, { testAreas: true });
    const first = (await resolve(t, HERE)).region.id;
    const second = (await resolve(t, [20.02, 20.02])).region.id;
    const far = (await resolve(t, FAR)).region.id;
    for (const [test, at] of [[first, HERE], [second, [20.02, 20.02]], [far, FAR]] as Array<[string, [number, number]]>) {
      const st = await makeStation(t, test, { location: at });
      expect((await json(await post(t, `/api/regions/${test}/refills`, { clientId: crypto.randomUUID(), qrToken: st.codes[0]!.code, scannedAt: new Date().toISOString(), location: at, accuracy: 5 }, DEVICE, preview))).accepted).toBe(true);
    }
    expect((await state(t)).areas.filter((a) => a.source === 'test')).toHaveLength(3);

    const id = await makeArea(t, { shape: { type: 'circle', center: HERE, radiusM: 30_000 }, includeTestAreas: true });
    expect((await state(t)).areas.filter((a) => a.source === 'test').map((a) => a.id)).toEqual([far]);
    const me = await json(await get(t, `/api/regions/${id}/me`, DEVICE, preview));
    expect([me.bottlesSaved, me.refills[0].name.en]).toEqual([2, 'Tap']);
    expect((await points(t, id)).points).toHaveLength(2);
  });

  it('are left alone unless asked', async () => {
    const t = makeTestApp('field', { staffToken: TOKEN });
    await settings(t, { testAreas: true });
    await makeStation(t, (await resolve(t, HERE)).region.id);
    await makeArea(t);
    expect((await state(t)).areas.filter((a) => a.source === 'test')).toHaveLength(1);
  });
});

describe('points added in the app', () => {
  const add = async (t: TestApp, region: string) =>
    (await json(await post(t, `/api/regions/${region}/pois`, { clientId: crypto.randomUUID(), type: 'refill_station', name: 'Old tap', location: HERE, createdAt: new Date().toISOString() }, undefined, { 'x-dev-settings': encodeDevSettings({ mode: 'dev' }) }))).id as string;

  it('can be deleted by staff only, and their codes stop working', async () => {
    const t = makeTestApp('field', { staffToken: TOKEN });
    const id = await makeArea(t);
    const pid = await add(t, id);
    expect((await call(t, 'DELETE', `/areas/${id}/visitor-points/${pid}`, undefined, 'wrong-token-here')).status).toBe(401);
    expect((await points(t, id)).visitors).toHaveLength(1);
    expect((await call(t, 'DELETE', `/areas/${id}/visitor-points/${pid}`)).status).toBe(200);
    expect((await points(t, id)).visitors).toHaveLength(0);
    expect((await refill(t, id, pid)).reason).toBe('unknown_station');
    expect((await call(t, 'DELETE', `/areas/${id}/visitor-points/${pid}`)).status).toBe(404);
  });

  it('keep their name in the refill history when made official', async () => {
    const t = makeTestApp('field', { staffToken: TOKEN });
    const id = await makeArea(t);
    const pid = await add(t, id);
    expect((await refill(t, id, pid)).accepted).toBe(true);
    const name = async () => (await json(await get(t, `/api/regions/${id}/me`))).refills[0].name;
    expect(await name()).toEqual({ en: 'Old tap' });
    await call(t, 'POST', `/areas/${id}/visitor-points/${pid}/adopt`);
    expect(await name()).toEqual({ en: 'Old tap' });
  });
});

describe('rewards', () => {
  it('can be added and removed, and claimed codes keep their name', async () => {
    const t = makeTestApp('production', { staffToken: TOKEN });
    const voucher = { kind: 'voucher' as const, title: { en: 'Free coffee' }, cost: { bottlesSaved: 1, cleanCampsites: 0 } };
    const id = await makeArea(t, { rewards: [voucher] });
    await refill(t, id, (await makeStation(t, id)).codes[0]!.code);
    const reward = (await state(t)).areas[0]!.rewards[0]!;
    const { code } = await json(await post(t, `/api/regions/${id}/claims`, { clientId: crypto.randomUUID(), rewardId: reward.id }));
    await call(t, 'PUT', `/areas/${id}`, area({ rewards: [] }));
    const me = await json(await get(t, `/api/regions/${id}/me`));
    expect([me.claims[0].title.en, me.claims[0].test]).toEqual(['Free coffee', false]);
    const redeemed = await t.app.request(`/api/staff/${id}/redeem`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${TOKEN}` }, body: JSON.stringify({ code }) });
    expect((await json(redeemed)).title.en).toBe('Free coffee');
  });

  it('can be given once per person when a total is reached, without using it up', async () => {
    const t = makeTestApp('production', { staffToken: TOKEN });
    const cost = { bottlesSaved: 2, cleanCampsites: 0 };
    const id = await makeArea(t, {
      rules: { campsiteGeofenceMeters: 200, refillGeofenceMeters: 75, refillCooldownMinutes: 0, dailyRefillCap: 8 },
      rewards: [
        { kind: 'voucher', title: { en: 'Once' }, cost, once: true },
        { kind: 'voucher', title: { en: 'Every' }, cost },
      ],
    });
    const [once, every] = (await state(t)).areas[0]!.rewards;
    const code = (await makeStation(t, id)).codes[0]!.code;
    const claim = async (rewardId: string) => {
      const r = await post(t, `/api/regions/${id}/claims`, { clientId: crypto.randomUUID(), rewardId });
      return r.status === 201 ? 'ok' : (await json(r)).error;
    };
    await refill(t, id, code);
    expect(await claim(once!.id)).toBe('insufficient_balance');
    await refill(t, id, code);
    expect([await claim(once!.id), await claim(once!.id)]).toEqual(['ok', 'already_claimed']);
    expect([await claim(every!.id), await claim(every!.id)]).toEqual(['ok', 'insufficient_balance']);
  });

  it('are real in production preview unless switched off, and never in dev mode', async () => {
    const t = makeTestApp('field', { staffToken: TOKEN });
    const id = await makeArea(t);
    const real = async (headers: Record<string, string>) => (await json(await get(t, `/api/regions/${id}/me`, undefined, headers))).rewardsAreReal;
    const preview = { 'x-dev-token': '' };
    const dev = { 'x-dev-settings': encodeDevSettings({ mode: 'dev' }) };
    expect([await real(preview), await real(dev), (await state(t)).defaults.profile.rewardsAreReal]).toEqual([true, false, true]);
    await settings(t, { rewardsAreReal: true });
    expect(await real(dev)).toBe(false);
    await settings(t, { rewardsAreReal: false });
    expect(await real(preview)).toBe(false);
  });
});

describe('app settings', () => {
  it('change what every phone gets, and reset to the defaults', async () => {
    const t = makeTestApp('production', { staffToken: TOKEN });
    await settings(t, { verification: { minCheckinAgeMinutes: 15 }, visitorsAddPoints: true, announcement: { en: 'Windy today' }, extraInstructions: 'secret wording' });
    const config = await json(await get(t, '/api/config'));
    expect(config.profile.verification.minCheckinAgeMinutes).toBe(15);
    expect(config.profile.allowCommunityPoiCreation).toBe(true);
    expect(config.settings.announcement).toEqual({ en: 'Windy today' });
    expect(JSON.stringify(config)).not.toContain('secret wording');
    await settings(t, {});
    expect((await json(await get(t, '/api/config'))).profile.verification.minCheckinAgeMinutes).toBe(60);
  });

  it('decide scans: the minimum stay', async () => {
    const t = makeTestApp('sim', { staffToken: TOKEN });
    const checkin = await checkIn(t);
    await settings(t, { verification: { minCheckinAgeMinutes: 600 } });
    const r = await json(await post(t, '/api/regions/demo-dunes/submissions', makeSubmission(checkin)));
    expect(r.status).toBe('rejected');
  });

  it('decide scans: the AI instructions, in preview too', async () => {
    const seen: FrameInput[] = [];
    class Spy extends MockVisionProvider {
      override analyzeFrame(f: FrameInput) {
        seen.push(f);
        return super.analyzeFrame(f);
      }
    }
    const t = makeTestApp('sim', { staffToken: TOKEN, vision: new Spy({ latencyMs: 0, honourHints: true }) });
    await settings(t, { scene: 'outdoor', extraInstructions: 'Seashells are not litter.' });
    await post(t, '/api/regions/demo-dunes/submissions', makeSubmission(await checkIn(t)));
    await t.idle();
    expect(seen.length).toBeGreaterThan(0);
    expect(seen[0]!.instructions).toContain('Seashells are not litter.');
  });

  it('apply to the production preview, below dev mode', async () => {
    const t = makeTestApp('field', { staffToken: TOKEN });
    const id = await makeArea(t);
    await settings(t, { verification: { minCheckinAgeMinutes: 30 } });
    const checkin = await checkIn(t, id, HERE, new Date(Date.now() - 20 * 60_000));
    const send = async (dev: Parameters<typeof encodeDevSettings>[0]) => {
      const r = await json(await post(t, `/api/regions/${id}/submissions`, { ...makeSubmission(checkin, { location: HERE }), cameraSource: 'device' }, DEVICE, { 'x-dev-settings': encodeDevSettings(dev) }));
      const row = await json(await get(t, `/api/regions/${id}/submissions/${r.id}`));
      return row.reasons as string[];
    };
    expect(await send({ mode: 'preview' })).toContain('check:checkin_age');
    expect(await send({ mode: 'dev', verification: { minCheckinAgeMinutes: 0 } })).not.toContain('check:checkin_age');
  });

  it('keep the scan possible when fewer photos are taken than usually needed', async () => {
    const t = makeTestApp('production', { staffToken: TOKEN });
    await settings(t, { guidedScan: { stepDeg: 45, maxDurationSec: 120 } });
    const { profile } = await json(await get(t, '/api/config'));
    expect(profile.guidedScan.minFrames).toBe(8);
    expect(profile.verification.maxCaptureDurationSec).toBe(150);
  });

  it('refuse a model this server cannot run, and out-of-range values', async () => {
    const t = makeTestApp('production', { staffToken: TOKEN });
    expect(await json(await settings(t, { primary: { provider: 'openai', model: 'nope' } }))).toMatchObject({ error: 'model_unavailable' });
    expect((await settings(t, { verification: { reviewFrameRetentionHours: 1000 } })).status).toBe(422);
  });
});
