import { randomUUID } from 'node:crypto';
import { and, asc, eq, gte, inArray, like, notLike, sql } from 'drizzle-orm';
import { Hono, type Context } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import {
  CampsiteSubmissionInputSchema,
  CampsiteSubmissionStartSchema,
  GUEST_SCANS_PER_DAY,
  GUEST_SCAN_MAX_MS,
  SubmissionFrameSchema,
  type CampsiteSubmissionStart,
  type SubmissionStartResponse,
  type SubmissionStatus,
} from '@app/shared';
import { schema } from '../db';
import { allowedDev, requireDevice, type AppDeps, type AppEnv } from '../context';
import { analyzeStoredFrame, finalizeSubmission, precheckSubmission, storeFrame } from '../verification/pipeline';

/** Whole scan in one request (older app versions and tests): 12 frames × ~1.6 MB base64 worst case. */
const MAX_BODY_BYTES = 22 * 1024 * 1024;
/** One photo per request: a ~1.6 MB base64 worst case plus its metadata. */
const MAX_FRAME_BODY_BYTES = 2 * 1024 * 1024;

/** How a guest's scan is told apart in its stored settings (ignored when those are read back). */
const GUEST_MARK = '"guest":true';

const tooLarge = (c: Context) => c.json({ error: 'payload_too_large' }, 413);

export function submissionRoutes(deps: AppDeps) {
  const { db, regions, defer } = deps;
  const app = new Hono<AppEnv>();

  const device = requireDevice(regions);

  const received = async (submissionId: string) =>
    (
      await db
        .select({ idx: schema.submissionFrames.idx })
        .from(schema.submissionFrames)
        .where(eq(schema.submissionFrames.submissionId, submissionId))
        .orderBy(asc(schema.submissionFrames.idx))
        .all()
    ).map((r) => r.idx);

  /**
   * Start a scan upload. The photos follow one by one (see below). For older app versions and
   * tests, the whole scan with its `frames` is still accepted in this one request.
   */
  app.post('/:regionId/submissions', device, bodyLimit({ maxSize: MAX_BODY_BYTES, onError: tooLarge }), async (c) => {
    const regionId = c.req.param('regionId');
    const deviceId = c.get('deviceId');
    const body = await c.req.json().catch(() => null);
    // A whole scan carries the images inline; a start carries only the photo details.
    const frames = (body as { frames?: unknown } | null)?.frames;
    const isWhole = Array.isArray(frames) && frames.some((f) => typeof (f as { imageBase64?: unknown })?.imageBase64 === 'string');
    const whole = isWhole ? CampsiteSubmissionInputSchema.safeParse(body) : null;
    const start = whole ? null : CampsiteSubmissionStartSchema.safeParse(body);
    const parsed = whole ?? start!;
    if (!parsed.success) return c.json({ error: 'invalid_body', issues: parsed.error.issues.slice(0, 10) }, 400);
    const s: CampsiteSubmissionStart = whole?.success ? whole.data : (start!.data as CampsiteSubmissionStart);

    const existing = await db.select().from(schema.submissions).where(eq(schema.submissions.clientId, s.clientId)).get();
    if (existing) {
      if (existing.deviceId !== deviceId) return c.json({ error: 'client_id_conflict' }, 409);
      const reply: SubmissionStartResponse = { id: existing.id, status: existing.status as SubmissionStatus, duplicate: true, received: await received(existing.id) };
      return c.json(reply);
    }

    const id = randomUUID();
    // A scan keeps the dev settings it was taken with (sent with it, else the request's).
    const guest = c.get('guest');
    const dev = allowedDev(deps.config, { unlocked: c.get('devUnlocked'), guest }, s.dev ?? c.get('dev'));
    // The mock model is free and unlimited; the real one is a free plan that all guests share.
    if (guest && dev?.primary?.provider !== 'mock') {
      const ago = (ms: number) => new Date(Date.now() - ms).toISOString();
      const aiScans = and(like(schema.submissions.devSettings, `%${GUEST_MARK}%`), notLike(schema.submissions.devSettings, '%"provider":"mock"%'));
      const n = sql<number>`count(*)`;
      const today = await db.select({ n }).from(schema.submissions).where(and(aiScans, gte(schema.submissions.receivedAt, ago(86_400_000)))).get();
      if ((today?.n ?? 0) >= GUEST_SCANS_PER_DAY) return c.json({ error: 'guest_limit' }, 403);
      const running = await db
        .select({ n })
        .from(schema.submissions)
        .where(and(aiScans, inArray(schema.submissions.status, ['queued', 'processing']), gte(schema.submissions.receivedAt, ago(GUEST_SCAN_MAX_MS))))
        .get();
      // The phone keeps the scan and tries again by itself.
      if (running?.n) return c.json({ error: 'guest_busy' }, 429);
    }
    const checkin = await db.select().from(schema.checkins).where(eq(schema.checkins.clientId, s.checkinClientId)).get();
    const firstFix = s.frames.find((f) => f.location)?.location ?? null;
    const anchor = checkin ? [checkin.lng, checkin.lat] : firstFix;

    await db
      .insert(schema.submissions)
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
        frameCount: s.frames.length,
        devSettings: dev ? JSON.stringify(guest ? { ...dev, guest: true } : dev) : null,
      })
      .run();

    // Hard rules on the photo details first: a scan that fails them is rejected before any upload.
    const early = await precheckSubmission(deps, id, s.frames);
    if (early) {
      const reply: SubmissionStartResponse = { id, status: early.status, received: [] };
      return c.json(reply, 202);
    }

    if (whole?.success) {
      for (const [idx, f] of whole.data.frames.entries()) await storeFrame(db, id, deviceId, idx, f);
      defer(c, Promise.all(whole.data.frames.map((_, idx) => analyzeStoredFrame(deps, id, idx))));
    }

    const reply: SubmissionStartResponse = { id, status: 'queued', received: whole?.success ? whole.data.frames.map((_, i) => i) : [] };
    return c.json(reply, 202);
  });

  /** One photo of a scan. It is analysed straight away, in the background. */
  app.post('/:regionId/submissions/:id/frames/:idx', device, bodyLimit({ maxSize: MAX_FRAME_BODY_BYTES, onError: tooLarge }), async (c) => {
    const id = c.req.param('id');
    const idx = Number(c.req.param('idx'));
    const deviceId = c.get('deviceId');
    const sub = await db
      .select({ status: schema.submissions.status, frameCount: schema.submissions.frameCount, regionId: schema.submissions.regionId })
      .from(schema.submissions)
      .where(and(eq(schema.submissions.id, id), eq(schema.submissions.deviceId, deviceId)))
      .get();
    if (!sub || sub.regionId !== c.req.param('regionId')) return c.json({ error: 'not_found' }, 404);
    if (!Number.isInteger(idx) || idx < 0 || idx >= (sub.frameCount ?? 0)) return c.json({ error: 'invalid_frame_index' }, 400);
    // Already decided (e.g. a retry after the result came in): nothing more to do.
    if (sub.status !== 'queued' && sub.status !== 'processing') return c.json({ stored: false, status: sub.status });

    const frame = SubmissionFrameSchema.safeParse(await c.req.json().catch(() => null));
    if (!frame.success) return c.json({ error: 'invalid_body', issues: frame.error.issues.slice(0, 10) }, 400);

    const stored = await storeFrame(db, id, deviceId, idx, frame.data);
    if (stored) defer(c, analyzeStoredFrame(deps, id, idx));
    return c.json({ stored, status: sub.status }, stored ? 201 : 200);
  });

  app.get('/:regionId/submissions/:id', device, async (c) => {
    const where = and(eq(schema.submissions.id, c.req.param('id')), eq(schema.submissions.deviceId, c.get('deviceId')));
    let row = await db.select().from(schema.submissions).where(where).get();
    if (!row) return c.json({ error: 'not_found' }, 404);
    // Cheap catch-up: if every photo is done but the scan wasn't finalised yet, do it now.
    if (row.status === 'queued' || row.status === 'processing') {
      if (await finalizeSubmission(deps, row.id)) row = (await db.select().from(schema.submissions).where(where).get()) ?? row;
    }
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
