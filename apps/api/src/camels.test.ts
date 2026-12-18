import { describe, expect, it } from 'vitest';
import { CAMEL_DAILY_CAP, CAMEL_WAIT_MINUTES, DEV_TOKEN_HEADER, encodeDevSettings, publicSpot, type AreaInput, type StaffCamelSighting } from '@app/shared';
import { schema } from './db';
import { DEVICE, DEVICE_2, get, json, makeTestApp, post, type TestApp } from './test-helpers';

const TOKEN = 'test-staff-token';
const HERE: [number, number] = [20, 20];
const FAR: [number, number] = [25, 25];
const ago = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();
/** A camper's phone: no dev mode password. */
const camper = { [DEV_TOKEN_HEADER]: '' };
const tester = { 'x-dev-settings': encodeDevSettings({ mode: 'dev' }) };

function call(t: TestApp, method: string, path: string, body?: unknown, token: string | null = TOKEN) {
  return t.app.request(`/api/staff/admin${path}`, {
    method,
    headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}
async function setup(over: Partial<AreaInput> = {}) {
  const t = makeTestApp('field', { staffToken: TOKEN });
  const area: AreaInput = { name: { en: 'Dunes' }, active: true, shape: { type: 'circle', center: HERE, radiusM: 3000 }, rules: { campsiteGeofenceMeters: 200, refillGeofenceMeters: 75, refillCooldownMinutes: 30, dailyRefillCap: 8 }, rewards: [], ...over };
  const { id } = await json(await call(t, 'POST', '/areas', area));
  return { t, id: id as string };
}
const sighting = (over: Record<string, unknown> = {}) => ({ clientId: crypto.randomUUID(), herd: '2-5', nearLitter: 'yes', location: HERE, accuracy: 8, seenAt: new Date().toISOString(), ...over });
const report = (t: TestApp, id: string, over: Record<string, unknown> = {}, device = DEVICE, headers: Record<string, string> = camper) => post(t, `/api/regions/${id}/camels`, sighting(over), device, headers);
const onMap = async (t: TestApp, id: string, headers: Record<string, string> = camper) => (await json(await get(t, `/api/regions/${id}/camels`, DEVICE, headers))).camels;
const forStaff = async (t: TestApp, id: string): Promise<StaffCamelSighting[]> => (await json(await call(t, 'GET', `/areas/${id}/camels`))).camels;

describe('reporting camels', () => {
  it('keeps the phone\'s time, and shows campers a rounded position and nothing about the reporter', async () => {
    const { t, id } = await setup();
    const seenAt = ago(3);
    expect((await report(t, id, { seenAt })).status).toBe(201);
    const [seen] = await onMap(t, id);
    expect(Object.keys(seen).sort()).toEqual(['herd', 'id', 'location', 'nearLitter', 'seenAt']);
    expect(seen).toMatchObject({ herd: '2-5', nearLitter: 'yes', seenAt, location: publicSpot(HERE) });
    expect(seen.location).not.toEqual(HERE);
    const [full] = await forStaff(t, id);
    expect(full).toMatchObject({ location: HERE, seenAt, byStaff: false, tester: false });
    expect(full!.receivedAt > seenAt).toBe(true);
  });

  it('stores a sighting sent twice once, and corrects a clock that runs ahead', async () => {
    const { t, id } = await setup();
    const clientId = crypto.randomUUID();
    for (let i = 0; i < 2; i++) expect(await json(await report(t, id, { clientId, seenAt: ago(-2) }))).toEqual({ stored: true });
    const list = await forStaff(t, id);
    expect(list).toHaveLength(1);
    expect(new Date(list[0]!.seenAt).getTime()).toBeLessThanOrEqual(Date.now());
  });

  it('needs a herd size, a position inside the area and a device', async () => {
    const { t, id } = await setup();
    expect((await report(t, id, { herd: '7' })).status).toBe(400);
    expect((await report(t, id, { location: undefined })).status).toBe(400);
    expect((await report(t, id, { location: FAR })).status).toBe(422);
    expect((await report(t, id, {}, 'nobody')).status).toBe(400);
    expect((await report(t, id, { nearLitter: undefined })).status).toBe(201);
    expect((await report(t, 'nowhere')).status).toBe(404);
  });

  it('limits each phone per day of sighting, not per day of upload', async () => {
    const { t, id } = await setup();
    await call(t, 'PUT', '/settings', { camelWaitMinutes: 0 });
    for (let i = 0; i < CAMEL_DAILY_CAP; i++) expect((await report(t, id)).status).toBe(201);
    expect(await json(await report(t, id))).toEqual({ stored: false, reason: 'daily_cap' });
    expect((await report(t, id, { seenAt: ago(3) })).status).toBe(201); // saved offline three days ago
    expect((await report(t, id, {}, DEVICE_2)).status).toBe(201);
    expect((await report(t, id, {}, DEVICE, tester)).status).toBe(201);
  });
});

describe('reporting the same camels again', () => {
  const minutes = (n: number) => ago(n / 1440);

  it('has to wait on the same phone at the same place, whatever the description', async () => {
    const { t, id } = await setup();
    expect(await json(await report(t, id, { seenAt: minutes(CAMEL_WAIT_MINUTES + 10) }))).toEqual({ stored: true });
    expect(await json(await report(t, id, { seenAt: minutes(5) }))).toEqual({ stored: true });
    expect(await json(await report(t, id, { herd: '10+', nearLitter: 'no' }))).toEqual({ stored: false, reason: 'too_soon' });
    expect(await json(await report(t, id, { location: [20.002, 20] }))).toEqual({ stored: false, reason: 'too_soon' }); // 210 m on
    expect(await json(await report(t, id, { location: [20.01, 20] }))).toEqual({ stored: true }); // 1 km on
    expect(await json(await report(t, id, {}, DEVICE_2))).toEqual({ stored: true });
    expect(await onMap(t, id)).toHaveLength(4);
  });

  it('goes by when they were seen, also for sightings that arrive late or out of order', async () => {
    const { t, id } = await setup();
    const clientId = crypto.randomUUID();
    await report(t, id, { clientId, seenAt: minutes(300) });
    expect((await json(await report(t, id, { seenAt: minutes(320) }))).reason).toBe('too_soon');
    expect((await json(await report(t, id, { seenAt: minutes(200) }))).stored).toBe(true);
    expect((await json(await report(t, id, { clientId, seenAt: minutes(300) }))).stored).toBe(true); // the same one, sent twice
    expect(await forStaff(t, id)).toHaveLength(2);
  });

  it('follows the dashboard setting, and applies to testers too', async () => {
    const { t, id } = await setup();
    await report(t, id, {}, DEVICE, tester);
    expect((await json(await report(t, id, {}, DEVICE, tester))).reason).toBe('too_soon');
    await call(t, 'PUT', '/settings', { camelWaitMinutes: 0 });
    expect((await json(await report(t, id, {}, DEVICE, tester))).stored).toBe(true);
    expect((await json(await get(t, '/api/config'))).settings.camelWaitMinutes).toBe(0);
  });
});

describe('what the map shows', () => {
  it('drops sightings older than the dashboard setting', async () => {
    const { t, id } = await setup();
    for (const days of [1, 6, 13.9, 14.1]) await report(t, id, { seenAt: ago(days) });
    expect(await onMap(t, id)).toHaveLength(3);
    await call(t, 'PUT', '/settings', { camelDays: 5 });
    expect(await onMap(t, id)).toHaveLength(1);
    expect((await json(await get(t, '/api/config'))).settings.camelDays).toBe(5);
    expect(await forStaff(t, id)).toHaveLength(4);
    expect((await call(t, 'PUT', '/settings', { camelDays: 0 })).status).toBe(422);
  });

  it('keeps testers\' sightings away from campers', async () => {
    const { t, id } = await setup();
    await report(t, id, {}, DEVICE, tester);
    expect(await onMap(t, id)).toHaveLength(0);
    expect(await onMap(t, id, tester)).toHaveLength(1);
    expect((await forStaff(t, id))[0]!.tester).toBe(true);
  });

  it('goes by place, so overlapping areas share sightings, and is saved for use without signal', async () => {
    const { t, id } = await setup();
    const { id: other } = await json(await call(t, 'POST', '/areas', { name: { en: 'Wider' }, active: true, shape: { type: 'circle', center: HERE, radiusM: 9000 }, rules: { campsiteGeofenceMeters: 200, refillGeofenceMeters: 75, refillCooldownMinutes: 30, dailyRefillCap: 8 }, rewards: [] }));
    await report(t, id);
    expect(await onMap(t, other)).toHaveLength(1);
    const { areas } = await json(await get(t, '/api/regions/offline', DEVICE, camper));
    expect(areas.find((a: { region: { id: string } }) => a.region.id === id).camels).toHaveLength(1);
  });
});

describe('camels in the dashboard', () => {
  it('can be added and deleted by staff only', async () => {
    const { t, id } = await setup();
    const input = { herd: '10+', nearLitter: 'no', location: HERE, seenAt: ago(1) };
    expect((await call(t, 'POST', `/areas/${id}/camels`, input, null)).status).toBe(401);
    const { id: sid } = await json(await call(t, 'POST', `/areas/${id}/camels`, input));
    expect((await forStaff(t, id))[0]).toMatchObject({ id: sid, byStaff: true, herd: '10+' });
    expect(await onMap(t, id)).toHaveLength(1);
    expect((await call(t, 'DELETE', `/areas/${id}/camels/${sid}`, undefined, 'wrong-token-here')).status).toBe(401);
    expect((await call(t, 'DELETE', `/areas/${id}/camels/${sid}`)).status).toBe(200);
    expect(await onMap(t, id)).toHaveLength(0);
    expect((await call(t, 'DELETE', `/areas/${id}/camels/${sid}`)).status).toBe(404);
  });

  it('cannot be added outside the area or in the future', async () => {
    const { t, id } = await setup();
    const add = async (over: object) => json(await call(t, 'POST', `/areas/${id}/camels`, { herd: '1', location: HERE, seenAt: ago(1), ...over }));
    expect((await add({ location: FAR })).error).toBe('outside_region');
    expect((await add({ seenAt: ago(-1) })).error).toBe('in_future');
  });

  it('counts sightings near litter: said so by the camper, or close to where a scan found some', async () => {
    const { t, id } = await setup();
    await call(t, 'PUT', '/settings', { camelWaitMinutes: 0 });
    const stats = async () => (await json(await t.app.request(`/api/staff/${id}/stats`, { headers: { authorization: `Bearer ${TOKEN}` } }))).camels;
    await report(t, id, { nearLitter: 'yes' });
    await report(t, id, { nearLitter: 'no' });
    await report(t, id, { nearLitter: 'no', location: [20, 20.02] });
    await report(t, id, { nearLitter: 'yes' }, DEVICE, tester);
    expect(await stats()).toMatchObject({ days: 14, nearLitter: 1 });
    const now = new Date().toISOString();
    // About 330 m from the first two, 1.9 km from the third.
    await t.db.insert(schema.submissions).values({ id: 'x', clientId: 'x', regionId: id, deviceId: DEVICE, checkinClientId: 'x', cameraSource: 'device', status: 'needs_cleanup', litterTotal: 2, lng: 20, lat: 20.003, startedAt: now, finishedAt: now, receivedAt: now }).run();
    const s = await stats();
    expect([s.nearLitter, s.sightings.length]).toEqual([2, 3]);
  });

  it('follow a test area that becomes a named one', async () => {
    const t = makeTestApp('field', { staffToken: TOKEN });
    await call(t, 'PUT', '/settings', { testAreas: true });
    const test = (await json(await get(t, `/api/regions/resolve?lat=${HERE[1]}&lng=${HERE[0]}`, DEVICE, camper))).region.id;
    expect((await report(t, test)).status).toBe(201);
    const { id } = await json(await call(t, 'POST', '/areas', { name: { en: 'Camp' }, active: true, shape: { type: 'circle', center: HERE, radiusM: 30_000 }, rules: { campsiteGeofenceMeters: 200, refillGeofenceMeters: 75, refillCooldownMinutes: 30, dailyRefillCap: 8 }, rewards: [], includeTestAreas: true }));
    expect((await t.db.select().from(schema.camelSightings).all()).map((r) => r.regionId)).toEqual([id]);
  });
});

describe('demo area camels', () => {
  it('shows the example sightings from the demo area file, recent enough to stay on the map', async () => {
    const t = makeTestApp('sim');
    const camels = (await json(await get(t, '/api/regions/demo-dunes/camels'))).camels as Array<{ id: string; seenAt: string }>;
    const demo = camels.filter((c) => c.id.startsWith('demo-'));
    expect(demo.length).toBe(5);
    for (const c of demo) expect(Date.now() - new Date(c.seenAt).getTime()).toBeLessThan(14 * 86_400_000);
  });
});
