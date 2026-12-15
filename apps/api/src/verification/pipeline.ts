import { createHash } from 'node:crypto';
import { and, asc, eq, gte, inArray, isNull, lt, ne, or, sql } from 'drizzle-orm';
import {
  DevSettingsSchema,
  devAllowed,
  effectiveProfile,
  locationChecksOn,
  sceneOf,
  type DevSettings,
  type FrameAnalysis,
  type FrameResult,
  type ScanMeta,
  type SimScenario,
  type SubmissionFrame,
  type VerificationCheck,
  type VerificationResult,
} from '@app/shared';
import { VisionOutputError, frameInstructions, type FrameInput, type VisionProvider } from '@app/vlm';
import type { AdminStore } from '../admin/store';
import type { AppConfig } from '../config';
import { atomic, changes, schema, type Db } from '../db';
import type { RegionRegistry } from '../regions/registry';
import { aggregate } from './aggregate';
import { evaluateRules, type RuleFrame } from './rules';

const FRAME_TIMEOUT_MS = 45_000;
const FRAME_CONCURRENCY = 3;
/** A photo whose analysis keeps failing (both providers down) is given up on after this many tries. */
export const MAX_FRAME_ATTEMPTS = 3;
/** The sweep waits this long before retrying a failed photo, so it doesn't race a live attempt. */
const RETRY_AFTER_MS = 60_000;
/** Photos re-tried per sweep, so one sweep stays short. */
const SWEEP_FRAME_LIMIT = 12;

export const sha256 = (buf: Buffer) => createHash('sha256').update(buf).digest('hex');

export interface PipelineDeps {
  config: AppConfig;
  db: Db;
  regions: RegionRegistry;
  vision: VisionProvider;
  /** The provider for a scan: dev mode's or the dashboard's models. Without it every scan uses `vision`. */
  visionFor?: (s: DevSettings | null) => Promise<VisionProvider>;
  /** Settings managed in the dashboard. */
  admin?: AdminStore;
}

/** The server's profile, including the dashboard's settings. */
const serverProfile = (deps: PipelineDeps) => deps.admin?.profile ?? deps.config.profile;

/** The profile a scan is judged by. */
const profileFor = (deps: PipelineDeps, s: DevSettings | null) => effectiveProfile(serverProfile(deps), s, deps.admin?.settings);

type SubmissionRow = typeof schema.submissions.$inferSelect;

/** The dev settings a scan was taken with (always none on a production server). */
export function scanSettings(deps: PipelineDeps, sub: Pick<SubmissionRow, 'devSettings'>): DevSettings | null {
  if (!sub.devSettings || !devAllowed(deps.config.profile)) return null;
  try {
    const parsed = DevSettingsSchema.safeParse(JSON.parse(sub.devSettings));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

function visionForScan(deps: PipelineDeps, s: DevSettings | null): Promise<VisionProvider> {
  return deps.visionFor ? deps.visionFor(s) : Promise.resolve(deps.vision);
}

/** Instructions for a scan: the standard ones unless dev mode or the dashboard changed the scene or added text. */
export function instructionsFor(deps: PipelineDeps, s: DevSettings | null): string | undefined {
  const admin = deps.admin?.settings;
  const scene = sceneOf(s, admin);
  const extra = ((s?.mode === 'dev' ? s.extraInstructions : undefined) ?? admin?.extraInstructions)?.trim();
  return scene === 'desert' && !extra ? undefined : frameInstructions(scene, extra);
}

/* ------------------------------------------------------------------ */
/* Vision calls (also used by the photo test)                          */
/* ------------------------------------------------------------------ */

async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T, i: number) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  async function worker() {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i] as T, i);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}

async function analyzeWithRetry(vision: VisionProvider, frame: FrameInput) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await vision.analyzeFrame(frame, { signal: AbortSignal.timeout(FRAME_TIMEOUT_MS) });
    } catch (err) {
      if (err instanceof VisionOutputError || attempt >= 1) throw err;
    }
  }
}

/**
 * Send several frames to the vision model, a few at a time (photo test). A frame whose analysis
 * fails is kept with `analysis: null`; failures of the service itself are counted.
 */
export async function analyzeFrames(
  vision: VisionProvider,
  inputs: FrameInput[],
  headings: Array<number | null> = [],
): Promise<{ frameResults: FrameResult[]; transientFailures: number }> {
  let transientFailures = 0;
  const frameResults = await mapLimit(inputs, FRAME_CONCURRENCY, async (input, i): Promise<FrameResult> => {
    const heading = headings[i] ?? null;
    try {
      return { index: i, heading, analysis: await analyzeWithRetry(vision, input) };
    } catch (err) {
      if (!(err instanceof VisionOutputError)) transientFailures++;
      return { index: i, heading, analysis: null, error: err instanceof Error ? err.message.slice(0, 200) : 'unknown error' };
    }
  });
  return { frameResults, transientFailures };
}

/* ------------------------------------------------------------------ */
/* Scan photos: stored one by one, analysed as they arrive             */
/* ------------------------------------------------------------------ */

/**
 * Store one uploaded photo of a scan. Idempotent: re-sending the same index (a retried upload)
 * changes nothing. Returns whether the photo was new.
 */
export async function storeFrame(db: Db, submissionId: string, deviceId: string, idx: number, f: SubmissionFrame): Promise<boolean> {
  const data = Buffer.from(f.imageBase64, 'base64');
  const hash = sha256(data);
  const existing = await db
    .select({ idx: schema.submissionFrames.idx })
    .from(schema.submissionFrames)
    .where(and(eq(schema.submissionFrames.submissionId, submissionId), eq(schema.submissionFrames.idx, idx)))
    .get();
  if (existing) return false;
  await atomic(db, [
    db
      .insert(schema.submissionFrames)
      .values({
        submissionId,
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
        bytes: data.length,
        sha256: hash,
      })
      .onConflictDoNothing(),
    db.insert(schema.frameHashes).values({ sha256: hash, submissionId, deviceId }).onConflictDoNothing(),
  ]);
  return true;
}

/**
 * Analyse one stored photo, then try to finish the scan. Safe to call more than once: a photo
 * that is already done is skipped. A failure of the vision service leaves the photo for the
 * sweep to retry; after MAX_FRAME_ATTEMPTS it is given up on (counted as unusable).
 */
export async function analyzeStoredFrame(deps: PipelineDeps, submissionId: string, idx: number): Promise<void> {
  const { db } = deps;
  const sub = await db.select({ devSettings: schema.submissions.devSettings }).from(schema.submissions).where(eq(schema.submissions.id, submissionId)).get();
  const settings = sub ? scanSettings(deps, sub) : null;
  const profile = profileFor(deps, settings);
  const frame = await db
    .select()
    .from(schema.submissionFrames)
    .where(and(eq(schema.submissionFrames.submissionId, submissionId), eq(schema.submissionFrames.idx, idx)))
    .get();
  if (!frame || frame.analyzedAt) return;

  const now = new Date().toISOString();
  const attempts = frame.attempts + 1;
  const where = and(eq(schema.submissionFrames.submissionId, submissionId), eq(schema.submissionFrames.idx, idx));
  try {
    const vision = await visionForScan(deps, settings);
    const analysis: FrameAnalysis = await analyzeWithRetry(vision, {
      imageBase64: Buffer.from(frame.data).toString('base64'),
      mimeType: frame.mimeType as FrameInput['mimeType'],
      simScenario: profile.camera === 'simulated' ? ((frame.simScenario ?? undefined) as SimScenario | undefined) : undefined,
      instructions: instructionsFor(deps, settings),
    });
    await db
      .update(schema.submissionFrames)
      .set({ analysis: JSON.stringify(analysis), analysisError: null, attempts, lastAttemptAt: now, analyzedAt: now })
      .where(where)
      .run();
  } catch (err) {
    const message = err instanceof Error ? err.message.slice(0, 200) : 'unknown error';
    // Bad output is final; a service failure is retried until the attempts run out.
    const giveUp = err instanceof VisionOutputError || attempts >= MAX_FRAME_ATTEMPTS;
    await db
      .update(schema.submissionFrames)
      .set({ analysisError: message, attempts, lastAttemptAt: now, analyzedAt: giveUp ? now : null })
      .where(where)
      .run();
    if (!giveUp) return;
  }
  await finalizeSubmission(deps, submissionId);
}

/**
 * Decide the scan once every photo has arrived and been analysed: rules first, then the
 * combined vision result. Returns null while the scan is still uploading or being analysed.
 * Safe to call repeatedly and concurrently: only the first call to finish records a result.
 */
export async function finalizeSubmission(deps: PipelineDeps, submissionId: string): Promise<VerificationResult | null> {
  const { db, regions } = deps;

  const sub = await db.select().from(schema.submissions).where(eq(schema.submissions.id, submissionId)).get();
  if (!sub || (sub.status !== 'queued' && sub.status !== 'processing')) return null;
  const settings = scanSettings(deps, sub);
  const profile = profileFor(deps, settings);

  const frames = await db
    .select({
      idx: schema.submissionFrames.idx,
      capturedAt: schema.submissionFrames.capturedAt,
      heading: schema.submissionFrames.heading,
      turnDeg: schema.submissionFrames.turnDeg,
      pitchDeg: schema.submissionFrames.pitchDeg,
      lng: schema.submissionFrames.lng,
      lat: schema.submissionFrames.lat,
      accuracy: schema.submissionFrames.accuracy,
      bytes: schema.submissionFrames.bytes,
      sha256: schema.submissionFrames.sha256,
      analysis: schema.submissionFrames.analysis,
      analysisError: schema.submissionFrames.analysisError,
      analyzedAt: schema.submissionFrames.analyzedAt,
    })
    .from(schema.submissionFrames)
    .where(eq(schema.submissionFrames.submissionId, submissionId))
    .orderBy(asc(schema.submissionFrames.idx))
    .all();

  const expected = sub.frameCount ?? frames.length;
  if (frames.length < expected) return null;
  if (frames.some((f) => !f.analyzedAt)) {
    if (sub.status === 'queued') await db.update(schema.submissions).set({ status: 'processing' }).where(eq(schema.submissions.id, submissionId)).run();
    return null;
  }

  const region = regions.view(sub.regionId);
  const vision = await visionForScan(deps, settings);
  const base = { visionProvider: vision.id, visionModel: vision.model };
  if (!region) {
    return persist(deps, submissionId, { ...base, status: 'rejected', rating: null, reasons: ['region_unavailable'], checks: [], frames: [], litter: [], usableFrames: 0, agreement: null });
  }

  const checks = await ruleChecks(
    deps,
    sub,
    frames.map((f) => ({
      capturedAt: f.capturedAt,
      heading: f.heading,
      turnDeg: f.turnDeg,
      pitchDeg: f.pitchDeg,
      location: f.lng !== null && f.lat !== null ? [f.lng, f.lat] : null,
      accuracy: f.accuracy,
      bytes: f.bytes ?? 0,
      sha256: f.sha256 ?? '',
    })),
  );

  const frameResults: FrameResult[] = frames.map((f, i) => ({
    index: i,
    heading: f.heading,
    analysis: f.analysis ? (JSON.parse(f.analysis) as FrameAnalysis) : null,
    ...(f.analysis ? {} : { error: f.analysisError ?? 'unknown error' }),
  }));

  const rejections = checks.filter((c) => !c.passed && c.onFail === 'reject');
  if (rejections.length > 0) {
    return persist(deps, submissionId, {
      ...base,
      status: 'rejected',
      rating: null,
      reasons: rejections.map((c) => `check:${c.id}`),
      checks,
      frames: frameResults.map((f) => ({ index: f.index, heading: f.heading, analysis: null })),
      litter: [],
      usableFrames: 0,
      agreement: null,
    });
  }

  const decision = aggregate(frameResults, checks, profile);
  return persist(deps, submissionId, { ...base, ...decision, checks, frames: frameResults });
}

/** Evaluate every rule for a scan. Frame hashes that are empty are not checked for re-use. */
async function ruleChecks(deps: PipelineDeps, sub: SubmissionRow, frames: RuleFrame[]): Promise<VerificationCheck[]> {
  const { db, regions } = deps;
  const region = regions.view(sub.regionId)!;
  const checkin = await db.select().from(schema.checkins).where(eq(schema.checkins.clientId, sub.checkinClientId)).get();
  const ownCheckin = checkin && checkin.deviceId === sub.deviceId && checkin.regionId === sub.regionId ? checkin : null;

  const hashes = frames.map((f) => f.sha256).filter(Boolean);
  const reused = hashes.length
    ? await db
        .select({ sha256: schema.frameHashes.sha256 })
        .from(schema.frameHashes)
        .where(and(inArray(schema.frameHashes.sha256, hashes), ne(schema.frameHashes.submissionId, sub.id)))
        .all()
    : [];
  const reusedSet = new Set(reused.map((r) => r.sha256));
  const reusedFrameCount = hashes.filter((h) => reusedSet.has(h)).length;

  const dayBefore = new Date(new Date(sub.receivedAt).getTime() - 86_400_000).toISOString();
  const submissionsInLastDay =
    (
      await db
        .select({ n: sql<number>`count(*)` })
        .from(schema.submissions)
        .where(
          and(
            eq(schema.submissions.regionId, sub.regionId),
            eq(schema.submissions.deviceId, sub.deviceId),
            ne(schema.submissions.id, sub.id),
            gte(schema.submissions.receivedAt, dayBefore),
            sql`${schema.submissions.receivedAt} <= ${sub.receivedAt}`,
          ),
        )
        .get()
    )?.n ?? 0;

  const settings = scanSettings(deps, sub);
  return evaluateRules({
    profile: profileFor(deps, settings),
    locationChecks: locationChecksOn(settings),
    region,
    submission: {
      startedAt: sub.startedAt,
      finishedAt: sub.finishedAt,
      receivedAt: sub.receivedAt,
      cameraSource: sub.cameraSource as 'device' | 'simulated',
      scan: sub.scan ? (JSON.parse(sub.scan) as ScanMeta) : null,
    },
    frames,
    checkin: ownCheckin ? { location: [ownCheckin.lng, ownCheckin.lat], checkedInAt: ownCheckin.checkedInAt, accuracy: ownCheckin.accuracy } : null,
    reusedFrameCount,
    submissionsInLastDay,
  });
}

/** Rules that need the image bytes; they can only run once the photos have arrived. */
const IMAGE_RULES = new Set(['frame_size', 'unique_frames', 'not_reused']);

/**
 * Run the hard rules on a scan's photo details before any photo is uploaded. A scan that fails
 * is rejected straight away: no photos are uploaded and the vision model is never called.
 * Returns the result when rejected, otherwise null.
 */
export async function precheckSubmission(deps: PipelineDeps, submissionId: string, frames: Array<Omit<SubmissionFrame, 'imageBase64'>>): Promise<VerificationResult | null> {
  const { db, regions } = deps;
  const sub = await db.select().from(schema.submissions).where(eq(schema.submissions.id, submissionId)).get();
  if (!sub) return null;
  const vision = await visionForScan(deps, scanSettings(deps, sub));
  const base = { visionProvider: vision.id, visionModel: vision.model };
  if (!regions.view(sub.regionId)) {
    return persist(deps, submissionId, { ...base, status: 'rejected', rating: null, reasons: ['region_unavailable'], checks: [], frames: [], litter: [], usableFrames: 0, agreement: null });
  }
  const checks = await ruleChecks(
    deps,
    sub,
    frames.map((f) => ({
      capturedAt: f.capturedAt,
      heading: f.heading,
      turnDeg: f.turnDeg ?? null,
      pitchDeg: f.pitchDeg ?? null,
      location: f.location,
      accuracy: f.accuracy,
      bytes: 0,
      sha256: '',
    })),
  );
  const rejections = checks.filter((c) => !c.passed && c.onFail === 'reject' && !IMAGE_RULES.has(c.id));
  if (rejections.length === 0) return null;
  return persist(deps, submissionId, {
    ...base,
    status: 'rejected',
    rating: null,
    reasons: rejections.map((c) => `check:${c.id}`),
    checks: checks.filter((c) => !IMAGE_RULES.has(c.id)),
    frames: [],
    litter: [],
    usableFrames: 0,
    agreement: null,
  });
}

async function persist(deps: PipelineDeps, submissionId: string, result: VerificationResult): Promise<VerificationResult | null> {
  const { db } = deps;
  const now = new Date().toISOString();
  const total = result.litter.reduce((s, l) => s + l.count, 0);
  const review = result.status === 'needs_review';
  // Guarded on the current status, so a second finaliser racing this one changes nothing.
  const res = await db
    .update(schema.submissions)
    .set({
      status: result.status,
      rating: result.rating,
      reasons: JSON.stringify(result.reasons),
      result: JSON.stringify(result),
      litterTotal: total,
      decidedAt: review ? null : now,
      decidedBy: review ? null : 'pipeline',
    })
    .where(and(eq(schema.submissions.id, submissionId), inArray(schema.submissions.status, ['queued', 'processing'])))
    .run();
  if (changes(res) === 0) return null;
  if (!review) await db.delete(schema.submissionFrames).where(eq(schema.submissionFrames.submissionId, submissionId)).run();
  return result;
}

/* ------------------------------------------------------------------ */
/* Sweep: runs every minute (cron on Cloudflare, a timer locally)      */
/* ------------------------------------------------------------------ */

/**
 * Housekeeping:
 * - retry photos whose analysis failed because the vision service was down,
 * - finish scans that have everything but were never finalised,
 * - reject scans whose upload never completed,
 * - delete photos that are no longer needed.
 */
export async function sweep(deps: PipelineDeps, now = Date.now()): Promise<{ retried: number; finalized: number; abandoned: number; purged: number }> {
  const { db } = deps;
  await deps.admin?.refresh();
  const open = inArray(schema.submissions.status, ['queued', 'processing']);

  // 1. Photos to retry.
  const retryBefore = new Date(now - RETRY_AFTER_MS).toISOString();
  const pending = await db
    .select({ submissionId: schema.submissionFrames.submissionId, idx: schema.submissionFrames.idx })
    .from(schema.submissionFrames)
    .innerJoin(schema.submissions, eq(schema.submissions.id, schema.submissionFrames.submissionId))
    .where(
      and(
        open,
        isNull(schema.submissionFrames.analyzedAt),
        or(isNull(schema.submissionFrames.lastAttemptAt), lt(schema.submissionFrames.lastAttemptAt, retryBefore)),
      ),
    )
    .limit(SWEEP_FRAME_LIMIT)
    .all();
  for (const p of pending) await analyzeStoredFrame(deps, p.submissionId, p.idx);

  // 2. Scans still open: finish them if complete, give up on uploads that never completed.
  const abandonBefore = new Date(now - serverProfile(deps).verification.maxSyncDelayHours * 3_600_000).toISOString();
  const openSubs = await db.select({ id: schema.submissions.id, receivedAt: schema.submissions.receivedAt }).from(schema.submissions).where(open).limit(50).all();
  let finalized = 0;
  let abandoned = 0;
  for (const s of openSubs) {
    if (await finalizeSubmission(deps, s.id)) {
      finalized++;
      continue;
    }
    if (s.receivedAt < abandonBefore) {
      const res = await db
        .update(schema.submissions)
        .set({ status: 'rejected', reasons: JSON.stringify(['upload_incomplete']), decidedAt: new Date(now).toISOString(), decidedBy: 'pipeline' })
        .where(and(eq(schema.submissions.id, s.id), open))
        .run();
      if (changes(res)) abandoned++;
    }
  }

  return { retried: pending.length, finalized, abandoned, purged: await purgeFrames(deps, now) };
}

/**
 * Delete image bytes that are no longer needed: photos of decided scans, and photos of review
 * cases older than the profile's retention window.
 */
export async function purgeFrames(deps: PipelineDeps, now = Date.now()): Promise<number> {
  const { db } = deps;
  const cutoff = new Date(now - serverProfile(deps).verification.reviewFrameRetentionHours * 3_600_000).toISOString();
  const res = await db
    .delete(schema.submissionFrames)
    .where(
      sql`${schema.submissionFrames.submissionId} IN (SELECT id FROM submissions WHERE status NOT IN ('queued', 'processing', 'needs_review'))
        OR ${schema.submissionFrames.submissionId} IN (SELECT id FROM submissions WHERE status = 'needs_review' AND received_at < ${cutoff})`,
    )
    .run();
  return changes(res);
}
