import { randomUUID } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { CampsiteSubmissionInputSchema } from '@app/shared';
import { schema } from '../db';
import { requireDevice, type AppDeps, type AppEnv } from '../context';
import { sha256 } from '../verification/pipeline';

/** 12 frames × ~1.6 MB base64 worst case, plus JSON overhead. Real guided scans are ~1.5–2.5 MB. */
const MAX_BODY_BYTES = 22 * 1024 * 1024;

export function submissionRoutes({ db, regions, runner }: AppDeps) {
  const app = new Hono<AppEnv>();

  const device = requireDevice(regions);

  app.post('/:regionId/submissions', device, bodyLimit({ maxSize: MAX_BODY_BYTES, onError: (c) => c.json({ error: 'payload_too_large' }, 413) }), async (c) => {
    const regionId = c.req.param('regionId');
    const deviceId = c.get('deviceId');
    const input = CampsiteSubmissionInputSchema.safeParse(await c.req.json().catch(() => null));
    if (!input.success) return c.json({ error: 'invalid_body', issues: input.error.issues.slice(0, 10) }, 400);
    const s = input.data;

    const existing = db.select().from(schema.submissions).where(eq(schema.submissions.clientId, s.clientId)).get();
    if (existing) {
      if (existing.deviceId !== deviceId) return c.json({ error: 'client_id_conflict' }, 409);
      return c.json({ id: existing.id, status: existing.status, duplicate: true });
    }

    const id = randomUUID();
    const buffers = s.frames.map((f) => Buffer.from(f.imageBase64, 'base64'));
    const checkin = db.select().from(schema.checkins).where(eq(schema.checkins.clientId, s.checkinClientId)).get();
    const anchor = checkin ? [checkin.lng, checkin.lat] : (s.frames.find((f) => f.location)?.location ?? null);

    db.transaction((tx) => {
      tx.insert(schema.submissions)
        .values({
          id,
          clientId: s.clientId,
          regionId,
          deviceId,
          checkinClientId: s.checkinClientId,
          cameraSource: s.cameraSource,
          status: 'queued',
          lng: anchor?.[0] ?? null,
          lat: anchor?.[1] ?? null,
          startedAt: s.startedAt,
          finishedAt: s.finishedAt,
          receivedAt: new Date().toISOString(),
          captureMode: s.scan?.mode ?? null,
          scan: s.scan ? JSON.stringify(s.scan) : null,
        })
        .run();
      s.frames.forEach((f, idx) => {
        const data = buffers[idx] as Buffer;
        tx.insert(schema.submissionFrames)
          .values({
            submissionId: id,
            idx,
            mimeType: f.mimeType,
            data,
            capturedAt: f.capturedAt,
            heading: f.heading,
            lng: f.location?.[0] ?? null,
            lat: f.location?.[1] ?? null,
            accuracy: f.accuracy,
            simScenario: f.simScenario ?? null,
            turnDeg: f.turnDeg ?? null,
            pitchDeg: f.pitchDeg ?? null,
            sharpness: f.sharpness ?? null,
            bright: f.bright ?? null,
            slot: f.slot ?? null,
          })
          .run();
        tx.insert(schema.frameHashes).values({ sha256: sha256(data), submissionId: id, deviceId }).onConflictDoNothing().run();
      });
    });

    runner.enqueue(id);
    return c.json({ id, status: 'queued' }, 202);
  });

  app.get('/:regionId/submissions/:id', device, (c) => {
    const row = db
      .select()
      .from(schema.submissions)
      .where(and(eq(schema.submissions.id, c.req.param('id')), eq(schema.submissions.deviceId, c.get('deviceId'))))
      .get();
    if (!row) return c.json({ error: 'not_found' }, 404);
    const result = row.result ? JSON.parse(row.result) : null;
    return c.json({
      id: row.id,
      clientId: row.clientId,
      status: row.status,
      rating: row.rating,
      reasons: JSON.parse(row.reasons),
      litter: result?.litter ?? [],
      receivedAt: row.receivedAt,
      decidedAt: row.decidedAt,
    });
  });

  return app;
}
