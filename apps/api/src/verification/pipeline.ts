import { createHash } from 'node:crypto';
import { and, asc, eq, gte, ne, sql } from 'drizzle-orm';
import type { FrameResult, ScanMeta, SimScenario, VerificationResult } from '@app/shared';
import { VisionOutputError, type FrameInput, type VisionProvider } from '@app/vlm';
import type { AppConfig } from '../config';
import { schema, type Db } from '../db';
import type { RegionRegistry } from '../regions/registry';
import { aggregate } from './aggregate';
import { evaluateRules } from './rules';

const FRAME_TIMEOUT_MS = 45_000;
const FRAME_CONCURRENCY = 3;

export const sha256 = (buf: Buffer) => createHash('sha256').update(buf).digest('hex');

/** The vision service itself failed (network, rate limit, outage). The submission is retried later, not judged. */
export class TransientVisionError extends Error {}

export interface PipelineDeps {
  config: AppConfig;
  db: Db;
  regions: RegionRegistry;
  vision: VisionProvider;
}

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

async function analyzeWithRetry(vision: VisionProvider, frame: Parameters<VisionProvider['analyzeFrame']>[0]) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await vision.analyzeFrame(frame, { signal: AbortSignal.timeout(FRAME_TIMEOUT_MS) });
    } catch (err) {
      if (err instanceof VisionOutputError || attempt >= 1) throw err;
    }
  }
}

/**
 * Send frames to the vision model, a few at a time. A frame whose analysis fails is kept with
 * `analysis: null`; failures caused by the service itself (not by bad output) are counted so the
 * caller can retry later instead of judging on too little evidence.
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

/**
 * Run one submission through rules → vision → aggregation and persist the result.
 * Frames are deleted afterwards unless the case needs staff review.
 */
export async function verifySubmission(deps: PipelineDeps, submissionId: string): Promise<VerificationResult | null> {
  const { config, db, regions, vision } = deps;
  const { profile } = config;

  const sub = db.select().from(schema.submissions).where(eq(schema.submissions.id, submissionId)).get();
  if (!sub || (sub.status !== 'queued' && sub.status !== 'processing')) return null;
  const region = regions.view(sub.regionId);

  db.update(schema.submissions).set({ status: 'processing' }).where(eq(schema.submissions.id, submissionId)).run();

  const frames = db
    .select()
    .from(schema.submissionFrames)
    .where(eq(schema.submissionFrames.submissionId, submissionId))
    .orderBy(asc(schema.submissionFrames.idx))
    .all();

  const checkin = db.select().from(schema.checkins).where(eq(schema.checkins.clientId, sub.checkinClientId)).get();
  const ownCheckin = checkin && checkin.deviceId === sub.deviceId && checkin.regionId === sub.regionId ? checkin : null;

  const hashes = frames.map((f) => sha256(f.data));
  const reusedFrameCount = hashes.filter(
    (h) =>
      db
        .select({ n: sql<number>`count(*)` })
        .from(schema.frameHashes)
        .where(and(eq(schema.frameHashes.sha256, h), ne(schema.frameHashes.submissionId, submissionId)))
        .get()!.n > 0,
  ).length;

  const dayBefore = new Date(new Date(sub.receivedAt).getTime() - 86_400_000).toISOString();
  const submissionsInLastDay = db
    .select({ n: sql<number>`count(*)` })
    .from(schema.submissions)
    .where(
      and(
        eq(schema.submissions.regionId, sub.regionId),
        eq(schema.submissions.deviceId, sub.deviceId),
        ne(schema.submissions.id, submissionId),
        gte(schema.submissions.receivedAt, dayBefore),
        sql`${schema.submissions.receivedAt} <= ${sub.receivedAt}`,
      ),
    )
    .get()!.n;

  const base = { visionProvider: vision.id, visionModel: vision.model };

  if (!region) {
    return persist(deps, submissionId, {
      ...base,
      status: 'rejected',
      rating: null,
      reasons: ['region_unavailable'],
      checks: [],
      frames: [],
      litter: [],
      usableFrames: 0,
      agreement: null,
    });
  }

  const checks = evaluateRules({
    profile,
    region,
    submission: {
      startedAt: sub.startedAt,
      finishedAt: sub.finishedAt,
      receivedAt: sub.receivedAt,
      cameraSource: sub.cameraSource as 'device' | 'simulated',
      scan: sub.scan ? (JSON.parse(sub.scan) as ScanMeta) : null,
    },
    frames: frames.map((f, i) => ({
      capturedAt: f.capturedAt,
      heading: f.heading,
      turnDeg: f.turnDeg,
      pitchDeg: f.pitchDeg,
      location: f.lng !== null && f.lat !== null ? [f.lng, f.lat] : null,
      accuracy: f.accuracy,
      bytes: f.data.length,
      sha256: hashes[i] as string,
    })),
    checkin: ownCheckin ? { location: [ownCheckin.lng, ownCheckin.lat], checkedInAt: ownCheckin.checkedInAt, accuracy: ownCheckin.accuracy } : null,
    reusedFrameCount,
    submissionsInLastDay,
  });

  const rejections = checks.filter((c) => !c.passed && c.onFail === 'reject');
  if (rejections.length > 0) {
    return persist(deps, submissionId, {
      ...base,
      status: 'rejected',
      rating: null,
      reasons: rejections.map((c) => `check:${c.id}`),
      checks,
      frames: frames.map((f, i) => ({ index: i, heading: f.heading, analysis: null })),
      litter: [],
      usableFrames: 0,
      agreement: null,
    });
  }

  const { frameResults, transientFailures } = await analyzeFrames(
    vision,
    frames.map((f) => ({
      imageBase64: f.data.toString('base64'),
      mimeType: f.mimeType as 'image/jpeg',
      simScenario: profile.id === 'sim' ? ((f.simScenario ?? undefined) as SimScenario | undefined) : undefined,
    })),
    frames.map((f) => f.heading),
  );

  if (transientFailures * 2 > frames.length) {
    db.update(schema.submissions).set({ status: 'queued' }).where(eq(schema.submissions.id, submissionId)).run();
    throw new TransientVisionError(`${transientFailures}/${frames.length} frame analyses failed`);
  }

  const decision = aggregate(frameResults, checks, profile);
  return persist(deps, submissionId, { ...base, ...decision, checks, frames: frameResults });
}

function persist(deps: PipelineDeps, submissionId: string, result: VerificationResult): VerificationResult {
  const { db } = deps;
  const now = new Date().toISOString();
  const total = result.litter.reduce((s, l) => s + l.count, 0);
  db.transaction((tx) => {
    tx.update(schema.submissions)
      .set({
        status: result.status,
        rating: result.rating,
        reasons: JSON.stringify(result.reasons),
        result: JSON.stringify(result),
        litterTotal: total,
        decidedAt: result.status === 'needs_review' ? null : now,
        decidedBy: result.status === 'needs_review' ? null : 'pipeline',
      })
      .where(eq(schema.submissions.id, submissionId))
      .run();
    if (result.status !== 'needs_review') {
      tx.delete(schema.submissionFrames).where(eq(schema.submissionFrames.submissionId, submissionId)).run();
    }
  });
  return result;
}
