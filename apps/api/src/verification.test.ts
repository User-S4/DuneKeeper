import { eq, sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { PROFILES, type FrameAnalysis, type FrameResult } from '@app/shared';
import { VisionOutputError, type VisionProvider } from '@app/vlm';
import { schema } from './db';
import { DEMO_CENTER, checkIn, get, json, makeSubmission, makeTestApp, post, type TestApp } from './test-helpers';
import { aggregate } from './verification/aggregate';
import { evaluateRules, type RuleInput } from './verification/rules';

async function submitAndWait(t: TestApp, body: unknown) {
  const res = await post(t, '/api/regions/demo-dunes/submissions', body);
  expect(res.status).toBe(202);
  const { id } = await json(res);
  await t.idle();
  return json(await get(t, `/api/regions/demo-dunes/submissions/${id}`));
}

const frameCount = async (t: TestApp) => (await t.db.select({ n: sql<number>`count(*)` }).from(schema.submissionFrames).get())!.n;

describe('campsite verification end to end (sim)', () => {
  it('verifies a clean pan, awards the campsite and deletes the frames', async () => {
    const t = makeTestApp('sim');
    const ci = await checkIn(t);
    const result = await submitAndWait(t, makeSubmission(ci, { scenario: 'clean' }));
    expect(result).toMatchObject({ status: 'verified', rating: 'camel_safe' });
    expect(await frameCount(t)).toBe(0);
    const me = await json(await get(t, '/api/regions/demo-dunes/me'));
    expect(me.cleanCampsites).toBe(1);
    expect(me.badges.map((b: any) => b.rewardId)).toContain('badge-camel-guardian');
  });

  it('asks for cleanup when litter is found', async () => {
    const t = makeTestApp('sim');
    const ci = await checkIn(t);
    const light = await submitAndWait(t, makeSubmission(ci, { scenario: 'light_litter' }));
    expect(light).toMatchObject({ status: 'needs_cleanup', rating: 'almost' });
    expect(light.litter.length).toBeGreaterThan(0);
    const heavy = await submitAndWait(t, makeSubmission(ci, { scenario: 'heavy_litter' }));
    expect(heavy).toMatchObject({ status: 'needs_cleanup', rating: 'not_safe' });
  });

  it('rejects frames that are not a campsite', async () => {
    const t = makeTestApp('sim');
    const ci = await checkIn(t);
    expect((await submitAndWait(t, makeSubmission(ci, { scenario: 'not_campsite' }))).status).toBe('rejected');
  });

  it('rejects without calling the model when hard rules fail', async () => {
    let calls = 0;
    const counting: VisionProvider = {
      id: 'mock',
      model: 'counting',
      analyzeFrame: async () => {
        calls++;
        return { isCampsiteScene: true, imageQuality: 'good', litter: [], notes: '' };
      },
    };
    const t = makeTestApp('sim', { vision: counting });
    const ci = await checkIn(t);
    const narrow = await submitAndWait(t, makeSubmission(ci, { headings: [0, 20, 40, 60, 80] }));
    expect(narrow.status).toBe('rejected');
    expect(narrow.reasons).toContain('check:heading_coverage');
    expect(calls).toBe(0);
  });

  it('sends missing compass data to staff review and keeps frames until decided', async () => {
    const t = makeTestApp('sim');
    const ci = await checkIn(t);
    const r = await submitAndWait(t, makeSubmission(ci, { scenario: 'clean', headings: [null, null, null, null, null] }));
    expect(r.status).toBe('needs_review');
    expect(r.reasons).toContain('check:heading_coverage');
    expect(await frameCount(t)).toBe(5);

    const queue = await json(await t.app.request('/api/staff/demo-dunes/review'));
    expect(queue.items).toHaveLength(1);
    expect(queue.items[0].frames[0].src).toMatch(/^data:image\/jpeg;base64,/);

    const decided = await json(await post(t, `/api/staff/submissions/${r.id}/decision`, { decision: 'approve' }));
    expect(decided).toMatchObject({ status: 'verified', rating: 'camel_safe' });
    expect(await frameCount(t)).toBe(0);
  });

  it('rejects re-used frames', async () => {
    const t = makeTestApp('sim');
    const ci = await checkIn(t);
    const first = makeSubmission(ci, { scenario: 'clean' });
    await submitAndWait(t, first);
    const replay = { ...first, clientId: crypto.randomUUID() };
    const r = await submitAndWait(t, replay);
    expect(r.status).toBe('rejected');
    expect(r.reasons).toContain('check:not_reused');
  });

  it('rejects submissions with no check-in', async () => {
    const t = makeTestApp('sim');
    const r = await submitAndWait(t, makeSubmission(crypto.randomUUID(), { scenario: 'clean' }));
    expect(r.reasons).toContain('check:checkin_present');
  });

  it('ignores scenario hints outside sim', async () => {
    const t = makeTestApp('field', { profileOverride: { minCheckinAgeMinutes: 0 } as never });
    const r = await t.app.request('/api/config');
    expect((await json(r)).profile.id).toBe('field');
    // Field rejects simulated cameras outright.
    const ci = await checkIn(t, 'demo-dunes');
    const res = await post(t, '/api/regions/demo-dunes/submissions', makeSubmission(ci, { scenario: 'heavy_litter' }));
    const { id } = await json(res);
    await t.idle();
    const out = await json(await get(t, `/api/regions/demo-dunes/submissions/${id}`));
    expect(out.reasons).toContain('check:camera_source');
  });

  it('retries later when the vision service is down, then falls back to review', async () => {
    const down: VisionProvider = {
      id: 'mock',
      model: 'down',
      analyzeFrame: async () => {
        throw new Error('ECONNRESET');
      },
    };
    const t = makeTestApp('sim', { vision: down });
    const ci = await checkIn(t);
    const res = await post(t, '/api/regions/demo-dunes/submissions', makeSubmission(ci, { scenario: 'clean' }));
    const { id } = await json(res);
    await t.idle();
    const status = async () => (await t.db.select().from(schema.submissions).where(eq(schema.submissions.id, id)).get())!.status;
    // Every photo failed once: the scan waits for the minute-by-minute retry instead of being judged.
    expect(await status()).toBe('queued');
    // A sweep right away does not retry yet (it waits a minute between tries)...
    await t.runSweep(0);
    expect(['queued', 'processing']).toContain(await status());
    // ...and after the last allowed try the scan goes to staff review.
    await t.runSweep(2);
    await t.runSweep(4);
    expect(await status()).toBe('needs_review');
  });
});

describe('rules', () => {
  const base = (): RuleInput => ({
    profile: PROFILES.production,
    region: {
      id: 'r',
      kind: 'live',
      name: { en: 'r' },
      boundary: { type: 'Polygon', coordinates: [[[-5, 30], [-3, 30], [-3, 32], [-5, 32], [-5, 30]]] },
      center: DEMO_CENTER,
      defaultZoom: 12,
      rules: { campsiteGeofenceMeters: 200, refillGeofenceMeters: 75, refillCooldownMinutes: 30, dailyRefillCap: 8 },
      rewards: [],
    },
    submission: {
      startedAt: new Date(Date.now() - 60_000).toISOString(),
      finishedAt: new Date(Date.now() - 30_000).toISOString(),
      receivedAt: new Date().toISOString(),
      cameraSource: 'device',
    },
    frames: [0, 72, 144, 216, 288].map((h, i) => ({
      capturedAt: new Date(Date.now() - 55_000 + i * 5000).toISOString(),
      heading: h,
      location: DEMO_CENTER,
      accuracy: 5,
      bytes: 80_000,
      sha256: `h${i}`,
    })),
    checkin: { location: DEMO_CENTER, checkedInAt: new Date(Date.now() - 3 * 3_600_000).toISOString(), accuracy: 5 },
    reusedFrameCount: 0,
    submissionsInLastDay: 0,
  });
  const failed = (input: RuleInput) => evaluateRules(input).filter((c) => !c.passed).map((c) => `${c.id}:${c.onFail}`);

  it('passes a well-formed production capture', () => {
    expect(failed(base())).toEqual([]);
  });

  it('requires the minimum stay since check-in in production', () => {
    const i = base();
    i.checkin!.checkedInAt = new Date(Date.now() - 10 * 60_000).toISOString();
    expect(failed(i)).toContain('checkin_age:reject');
  });

  it('rejects captures mostly away from the check-in and reviews partial drift', () => {
    const far = base();
    far.frames = far.frames.map((f) => ({ ...f, location: [-4.0, 31.135] as [number, number] }));
    expect(failed(far)).toContain('campsite_geofence:reject');
    const partial = base();
    partial.frames[0] = { ...partial.frames[0]!, location: [-4.0, 31.135] };
    expect(failed(partial)).toContain('campsite_geofence:review');
  });

  it('sends far-away frames to review, not rejection, when the GPS was imprecise', () => {
    // An indoor check-in at ±131 m, then frames that read ~300 m away: the distance can't be trusted.
    const i = base();
    i.checkin = { ...i.checkin!, accuracy: 131 };
    i.frames = i.frames.map((f) => ({ ...f, location: [-4.0088, 31.135] as [number, number], accuracy: 20 }));
    expect(failed(i)).toContain('campsite_geofence:review');
    expect(failed(i)).not.toContain('campsite_geofence:reject');
  });

  it('credits the check-in accuracy as well as the frame accuracy', () => {
    // ~257 m away: beyond 200 m + 20 m frame credit, but within it once the check-in's ±45 m is added.
    const i = base();
    i.checkin = { ...i.checkin!, accuracy: 45 };
    i.frames = i.frames.map((f) => ({ ...f, location: [-4.0093, 31.135] as [number, number], accuracy: 20 }));
    expect(failed(i).some((c) => c.startsWith('campsite_geofence'))).toBe(false);
  });

  it('rejects simulated cameras, stale syncs and duplicate frames', () => {
    const i = base();
    i.submission.cameraSource = 'simulated';
    i.submission.receivedAt = new Date(Date.now() + 49 * 3_600_000).toISOString();
    i.frames[1] = { ...i.frames[1]!, sha256: 'h0' };
    expect(failed(i)).toEqual(expect.arrayContaining(['camera_source:reject', 'sync_delay:reject', 'unique_frames:reject']));
  });
});

describe('aggregate', () => {
  const frame = (a: Partial<FrameAnalysis> | null, i = 0): FrameResult => ({
    index: i,
    heading: i * 72,
    analysis: a ? { isCampsiteScene: true, imageQuality: 'good', litter: [], notes: '', ...a } : null,
  });

  it('uses the max count per category instead of summing overlapping frames', () => {
    const frames = [
      frame({ litter: [{ category: 'plastic_bottle', count: 2 }] }, 0),
      frame({ litter: [{ category: 'plastic_bottle', count: 1 }] }, 1),
      frame({}, 2),
      frame({}, 3),
    ];
    const d = aggregate(frames, [], PROFILES.sim);
    expect(d.litter).toEqual([{ category: 'plastic_bottle', count: 2 }]);
    expect(d).toMatchObject({ status: 'needs_cleanup', rating: 'almost' });
  });

  it('reviews when most frames are unusable', () => {
    const frames = [frame({ imageQuality: 'unusable' }, 0), frame({ imageQuality: 'unusable' }, 1), frame({}, 2), frame({}, 3)];
    expect(aggregate(frames, [], PROFILES.production).reasons).toContain('too_few_usable_frames');
  });

  it('reviews when the model output was invalid for half the frames', () => {
    const frames = [frame(null, 0), frame(null, 1), frame({}, 2), frame({}, 3)];
    const d = aggregate(frames, [], PROFILES.sim);
    expect(d.status).toBe('needs_review');
  });
});

describe('staff', () => {
  it('requires the token when one is configured', async () => {
    const t = makeTestApp('sim', { staffToken: 'test-token-123456' });
    expect((await t.app.request('/api/staff/demo-dunes/stats')).status).toBe(401);
    const ok = await t.app.request('/api/staff/demo-dunes/stats', { headers: { authorization: 'Bearer test-token-123456' } });
    expect(ok.status).toBe(200);
  });

  it('is disabled in production without a token', async () => {
    const t = makeTestApp('production');
    expect((await t.app.request('/api/staff/auth-check')).status).toBe(503);
  });

  it('reports totals, daily series and hotspots', async () => {
    const t = makeTestApp('sim');
    const ci = await checkIn(t);
    await submitAndWait(t, makeSubmission(ci, { scenario: 'heavy_litter' }));
    await post(t, '/api/regions/demo-dunes/refills', { clientId: crypto.randomUUID(), qrToken: 'demo-refill-a', scannedAt: new Date().toISOString() });
    await post(t, '/api/regions/demo-dunes/reports', { clientId: crypto.randomUUID(), poiId: 'bin-1', binFill: 'overflowing', reportedAt: new Date().toISOString() });
    const stats = await json(await t.app.request('/api/staff/demo-dunes/stats'));
    expect(stats.totals.bottlesSaved).toBe(1);
    expect(stats.totals.litterItemsFound).toBeGreaterThan(0);
    expect(stats.daily).toHaveLength(14);
    expect(stats.hotspots.map((h: any) => h.kind).sort()).toEqual(['bin_full', 'campsite_litter']);
  });

  it('redeems a voucher code once', async () => {
    const t = makeTestApp('sim');
    const ci = await checkIn(t);
    await submitAndWait(t, makeSubmission(ci, { scenario: 'clean' }));
    for (const token of ['demo-refill-a', 'demo-refill-b', 'demo-refill-c', 'demo-refill-d']) {
      await post(t, '/api/regions/demo-dunes/refills', { clientId: crypto.randomUUID(), qrToken: token, scannedAt: new Date().toISOString() });
    }
    await post(t, '/api/regions/demo-dunes/refills', {
      clientId: crypto.randomUUID(),
      qrToken: 'demo-refill-a',
      scannedAt: new Date(Date.now() - 40 * 60_000).toISOString(),
    });
    const claim = await json(await post(t, '/api/regions/demo-dunes/claims', { clientId: crypto.randomUUID(), rewardId: 'voucher-food-10' }));
    expect(claim.code).toBeDefined();
    const first = await post(t, '/api/staff/demo-dunes/redeem', { code: claim.code.toLowerCase() });
    expect(first.status).toBe(200);
    const second = await post(t, '/api/staff/demo-dunes/redeem', { code: claim.code });
    expect(second.status).toBe(409);
  });
});

// Keep the import used so the type stays checked.
void VisionOutputError;
