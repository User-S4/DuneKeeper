import { describe, expect, it } from 'vitest';
import { DEV_SETTINGS_HEADER, encodeDevSettings, type DevSettings } from '@app/shared';
import { MockVisionProvider, type FrameInput, type VisionProvider } from '@app/vlm';
import { checkIn, get, json, makeSubmission, makeTestApp, post, type TestApp } from './test-helpers';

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
