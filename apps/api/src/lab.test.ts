import { describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import { outcomeLabel, type FrameAnalysis } from '@app/shared';
import type { VisionProvider } from '@app/vlm';
import { schema } from './db';
import { fakeFrameBase64, json, makeTestApp } from './test-helpers';

const TOKEN = 'lab-test-token-123456';
const auth = { authorization: `Bearer ${TOKEN}` };

/** Answers by the frame's label, which the test smuggles in as the first characters of the base64. */
function stubVision(byPrefix: Record<string, FrameAnalysis>): VisionProvider {
  return {
    id: 'mock',
    model: 'stub',
    async analyzeFrame(frame) {
      const hit = Object.entries(byPrefix).find(([p]) => frame.imageBase64.startsWith(p));
      if (!hit) throw new Error('unexpected frame');
      return hit[1];
    },
  };
}

const CLEAN: FrameAnalysis = { isCampsiteScene: true, imageQuality: 'good', litter: [], notes: '' };
const BOTTLE: FrameAnalysis = { isCampsiteScene: true, imageQuality: 'good', litter: [{ category: 'plastic_bottle', count: 1 }], notes: '' };
const INDOOR: FrameAnalysis = { isCampsiteScene: false, imageQuality: 'good', litter: [], notes: '' };

const frame = (prefix: string, label?: string) => ({ imageBase64: prefix + fakeFrameBase64(3000), mimeType: 'image/jpeg' as const, label });

function labApp() {
  return makeTestApp('field', { staffToken: TOKEN, vision: stubVision({ CLEAN: CLEAN, BOTTLE: BOTTLE, INDOOR: INDOOR }) });
}

async function analyze(t: ReturnType<typeof labApp>, body: unknown, headers: Record<string, string> = auth) {
  return t.app.request('/api/staff/lab/analyze', {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });
}

describe('photo test (staff lab)', () => {
  it('is staff-only', async () => {
    const t = labApp();
    expect((await analyze(t, { frames: [frame('CLEAN')] }, {})).status).toBe(401);
    expect((await t.app.request('/api/staff/lab/providers')).status).toBe(401);
  });

  it('lists only providers that can run', async () => {
    const t = labApp();
    const r = await json(await t.app.request('/api/staff/lab/providers', { headers: auth }));
    expect(r.providers).toEqual([{ id: 'mock', model: 'stub', isDefault: true }]);
    expect((await analyze(t, { frames: [frame('CLEAN')], provider: 'openai' })).status).toBe(400);
  });

  it('judges a single clean photo as safe, with no capture rules', async () => {
    const t = labApp();
    const r = await json(await analyze(t, { frames: [frame('CLEAN', 'site.jpg')] }));
    expect(r.decision.status).toBe('verified');
    expect(r.decision.rating).toBe('camel_safe');
    expect(r.frames[0].label).toBe('site.jpg');
    expect(outcomeLabel(r.decision)).toBe('clean');
  });

  it('uses the max litter count across photos, like the live pipeline', async () => {
    const t = labApp();
    const r = await json(await analyze(t, { frames: [frame('BOTTLE'), frame('BOTTLE'), frame('CLEAN')] }));
    expect(r.decision.status).toBe('needs_cleanup');
    expect(r.decision.rating).toBe('almost');
    expect(r.decision.litter).toEqual([{ category: 'plastic_bottle', count: 1 }]);
    expect(outcomeLabel(r.decision)).toBe('light_litter');
  });

  it('rejects a photo that is not a campsite', async () => {
    const t = labApp();
    const r = await json(await analyze(t, { frames: [frame('INDOOR')] }));
    expect(r.decision.status).toBe('rejected');
    expect(r.decision.reasons).toContain('not_a_campsite');
  });

  it('keeps a failed frame visible instead of failing the request', async () => {
    const t = labApp();
    const r = await json(await analyze(t, { frames: [frame('CLEAN'), frame('????')] }));
    expect(r.frames[1].analysis).toBeNull();
    expect(r.frames[1].error).toMatch(/unexpected frame/);
  });

  it('never creates submissions', async () => {
    const t = labApp();
    await analyze(t, { frames: [frame('BOTTLE')] });
    const n = (await t.db.select({ n: sql<number>`count(*)` }).from(schema.submissions).get())!.n;
    expect(n).toBe(0);
  });
});
