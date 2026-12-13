import { describe, expect, it } from 'vitest';
import type { VisionProvider } from '@app/vlm';
import { checkIn, get, json, makeSubmission, makeTestApp, post, type TestApp } from './test-helpers';

const base = '/api/regions/demo-dunes/submissions';

/** Split a whole-scan body into the start request and the per-photo bodies, as the app sends them. */
function split(sub: ReturnType<typeof makeSubmission>) {
  const { frames, ...rest } = sub;
  return { start: { ...rest, frames: frames.map(({ imageBase64: _i, ...meta }) => meta) }, photos: frames };
}

async function result(t: TestApp, id: string) {
  await t.idle();
  return json(await get(t, `${base}/${id}`));
}

describe('scan upload, one photo per request', () => {
  it('checks each photo as it arrives and decides once the last one is in', async () => {
    const t = makeTestApp('sim');
    const ci = await checkIn(t);
    const { start, photos } = split(makeSubmission(ci, { scenario: 'clean' }));

    const started = await json(await post(t, base, start));
    expect(started).toMatchObject({ status: 'queued', received: [] });

    for (const [i, p] of photos.slice(0, -1).entries()) {
      const r = await post(t, `${base}/${started.id}/frames/${i}`, p);
      expect(r.status).toBe(201);
    }
    expect((await result(t, started.id)).status).toMatch(/queued|processing/);

    await post(t, `${base}/${started.id}/frames/${photos.length - 1}`, photos.at(-1));
    const done = await result(t, started.id);
    expect(done).toMatchObject({ status: 'verified', rating: 'camel_safe' });
  });

  it('resumes an interrupted upload and ignores re-sent photos', async () => {
    const t = makeTestApp('sim');
    const ci = await checkIn(t);
    const { start, photos } = split(makeSubmission(ci, { scenario: 'clean' }));
    const first = await json(await post(t, base, start));
    await post(t, `${base}/${first.id}/frames/0`, photos[0]);
    await post(t, `${base}/${first.id}/frames/1`, photos[1]);

    // The phone lost signal; on reconnect it starts again with the same client id.
    const again = await json(await post(t, base, start));
    expect(again).toMatchObject({ id: first.id, duplicate: true, received: [0, 1] });

    const dup = await post(t, `${base}/${first.id}/frames/1`, photos[1]);
    expect(await json(dup)).toMatchObject({ stored: false });
    for (let i = 2; i < photos.length; i++) await post(t, `${base}/${first.id}/frames/${i}`, photos[i]);
    expect((await result(t, first.id)).status).toBe('verified');
  });

  it('rejects before any photo is uploaded when the photo details fail the hard rules', async () => {
    let calls = 0;
    const counting: VisionProvider = {
      id: 'mock',
      model: 'counting',
      analyzeFrame: async () => {
        calls++;
        throw new Error('should not be called');
      },
    };
    const t = makeTestApp('sim', { vision: counting });
    const ci = await checkIn(t);
    const { start, photos } = split(makeSubmission(ci, { headings: [0, 20, 40, 60, 80] }));
    const started = await json(await post(t, base, start));
    expect(started.status).toBe('rejected');

    // Late photos are acknowledged but not stored or analysed.
    const late = await json(await post(t, `${base}/${started.id}/frames/0`, photos[0]));
    expect(late).toMatchObject({ stored: false, status: 'rejected' });
    await t.idle();
    expect(calls).toBe(0);
    expect((await result(t, started.id)).reasons).toContain('check:heading_coverage');
  });

  it('refuses photo indexes outside the announced count and other devices', async () => {
    const t = makeTestApp('sim');
    const ci = await checkIn(t);
    const { start, photos } = split(makeSubmission(ci, { scenario: 'clean' }));
    const started = await json(await post(t, base, start));
    expect((await post(t, `${base}/${started.id}/frames/${photos.length}`, photos[0])).status).toBe(400);
    expect((await post(t, `${base}/${started.id}/frames/0`, photos[0], '9a8b7c6d-5e4f-4a3b-9c2d-1e0f9a8b7c6d')).status).toBe(404);
  });
});
