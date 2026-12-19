import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { DEV_SETTINGS_HEADER, DEV_MODELS, DEV_TOKEN_HEADER, GUEST_SCANS_PER_DAY, GUEST_SCAN_MAX_MS, encodeDevSettings, guestDevSettings, type DevSettings } from '@app/shared';
import { loadConfig } from './config';
import { schema } from './db';
import type { VisionProvider } from '@app/vlm';
import { checkIn, get, json, makeSubmission, makeTestApp, post } from './test-helpers';

const STAFF = 'staff-password-1';
const GUEST = 'guest-password-1';
const base = '/api/regions/demo-dunes/submissions';
const bearer = { authorization: `Bearer ${GUEST}` };
const asGuest = (s: DevSettings) => ({ [DEV_TOKEN_HEADER]: GUEST, [DEV_SETTINGS_HEADER]: encodeDevSettings(s) });
/** The free AI model guests get. The stand-in below answers for it, so nothing is sent out. */
const free = { provider: 'gemini', model: DEV_MODELS.gemini[0]! } as const;
const gemini: VisionProvider = {
  id: free.provider,
  model: free.model,
  analyzeFrame: () => Promise.reject(new Error('not used')),
};
const app = () => makeTestApp('field', { staffToken: STAFF, guestToken: GUEST, geminiKey: 'test-key', vision: gemini });

describe('guest password', () => {
  it('opens the dashboard but refuses every change and the paid photo test', async () => {
    const t = app();
    expect(await json(await get(t, '/api/staff/auth-check', undefined, bearer))).toMatchObject({ ok: true, viewOnly: true });
    expect(await json(await get(t, '/api/staff/admin/state', undefined, bearer))).toMatchObject({ canEdit: false, viewOnly: true });
    expect((await get(t, '/api/staff/demo-dunes/stats', undefined, bearer)).status).toBe(200);
    for (const [method, path] of [
      ['PUT', '/admin/settings'],
      ['POST', '/admin/areas'],
      ['DELETE', '/admin/areas/area-1'],
      ['POST', '/admin/areas/demo-dunes/points'],
      ['POST', '/admin/areas/demo-dunes/camels'],
      ['POST', '/submissions/x/decision'],
      ['POST', '/demo-dunes/redeem'],
      ['POST', '/community-pois/x/hidden'],
      ['POST', '/lab/analyze'],
    ] as const) {
      const res = await t.app.request(`/api/staff${path}`, { method, headers: { 'content-type': 'application/json', ...bearer }, body: '{}' });
      expect([path, res.status, (await json(res)).error]).toEqual([path, 403, 'view_only']);
    }
  });

  it('leaves the staff password with full access, even on a phone signed in as a guest', async () => {
    const t = app();
    const state = await json(await get(t, '/api/staff/admin/state', undefined, { authorization: `Bearer ${STAFF}`, [DEV_TOKEN_HEADER]: GUEST }));
    expect(state.canEdit).toBe(true);
    expect(state.viewOnly).toBeUndefined();
    expect((await get(t, '/api/staff/admin/state', undefined, { authorization: 'Bearer wrong-password-1' })).status).toBe(401);
  });

  it('opens dev mode without anything that costs money or goes over the free AI plan', async () => {
    const t = app();
    const options = await json(await get(t, '/api/dev/options', undefined, { [DEV_TOKEN_HEADER]: GUEST }));
    expect(options).toMatchObject({ viewOnly: true, defaults: { primary: free, backup: null } });
    expect((await json(await get(t, '/api/dev/options'))).viewOnly).toBeUndefined();
    const wanted: DevSettings = {
      mode: 'dev',
      camera: 'simulated',
      scene: 'any',
      primary: { provider: 'anthropic', model: 'claude-opus-5-5' },
      backup: { provider: 'anthropic', model: 'claude-opus-5-5' },
      extraInstructions: 'count cups',
      guidedScan: { stepDeg: 15, minFrames: 4 },
      verification: { minCheckinAgeMinutes: 0, maxSubmissionsPerDay: 1000 },
    };
    const allowed = { ...wanted, primary: free, backup: null, guidedScan: { minFrames: 4 }, verification: { minCheckinAgeMinutes: 0 } };
    expect(guestDevSettings(wanted, free)).toEqual(allowed);
    const mock = { provider: 'mock', model: 'mock-v1' } as const;
    expect(guestDevSettings({ ...wanted, primary: mock }, free).primary).toEqual(mock);

    // The same holds for the settings stored with a scan, which are the ones the AI check uses.
    const ci = await checkIn(t);
    expect((await post(t, base, { ...makeSubmission(ci), dev: wanted }, undefined, asGuest(wanted))).status).toBe(202);
    await t.idle();
    const row = await t.db.select().from(schema.submissions).get();
    expect(JSON.parse(row!.devSettings!)).toEqual({ ...allowed, guest: true });
  });

  it('keeps all guests together within the free AI plan, and nobody else', async () => {
    const t = app();
    const ci = await checkIn(t);
    const dev: DevSettings = { mode: 'dev', camera: 'simulated' };
    const stored = (id: string, status: 'verified' | 'processing', ageMs = 0) => {
      const at = new Date(Date.now() - ageMs).toISOString();
      return t.db.insert(schema.submissions).values({ id, clientId: id, regionId: 'demo-dunes', deviceId: id, checkinClientId: 'x', cameraSource: 'simulated', status, startedAt: at, finishedAt: at, receivedAt: at, devSettings: JSON.stringify({ ...dev, primary: free, guest: true }) }).run();
    };
    const send = async (d: DevSettings, guest = true) => {
      const res = await post(t, base, { ...makeSubmission(ci), dev: d }, undefined, guest ? asGuest(d) : undefined);
      return [res.status, (await json(res)).error];
    };
    const mock: DevSettings = { ...dev, primary: { provider: 'mock', model: 'mock-v1' } };

    // One at a time; a scan that got stuck does not block the next one for ever.
    await stored('stuck', 'processing', GUEST_SCAN_MAX_MS + 1_000);
    await stored('running', 'processing');
    expect(await send(dev)).toEqual([429, 'guest_busy']);
    expect((await send(mock))[0]).toBe(202);
    await t.db.update(schema.submissions).set({ status: 'verified' }).where(eq(schema.submissions.id, 'running')).run();

    for (let i = 2; i < GUEST_SCANS_PER_DAY; i++) await stored(`g${i}`, 'verified');
    expect(await send(dev)).toEqual([403, 'guest_limit']);
    expect((await send(mock))[0]).toBe(202);
    expect((await send(dev, false))[0]).toBe(202);
    await t.idle();
  });

  it('is off without GUEST_TOKEN, on a production server, and may not match a full password', () => {
    const env = { VLM_PROVIDER: 'mock', STAFF_TOKEN: STAFF, GUEST_TOKEN: GUEST };
    expect(loadConfig({ ...env, APP_PROFILE: 'field' }).guestToken).toBe(GUEST);
    expect(loadConfig({ APP_PROFILE: 'production', VLM_PROVIDER: 'gemini', VLM_MODEL: 'm', GEMINI_API_KEY: 'k', STAFF_TOKEN: STAFF, GUEST_TOKEN: GUEST }).guestToken).toBeUndefined();
    expect(() => loadConfig({ ...env, APP_PROFILE: 'field', GUEST_TOKEN: STAFF })).toThrow(/must differ/);
  });
});
