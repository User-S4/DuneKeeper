import { and, inArray, isNotNull, lt, notInArray, eq, sql } from 'drizzle-orm';
import { schema } from '../db';
import { TransientVisionError, verifySubmission, type PipelineDeps } from './pipeline';

const MAX_TRANSIENT_ATTEMPTS = 3;
const RETRY_DELAYS_MS = [15_000, 60_000, 300_000];

/**
 * In-process job runner for campsite verification. Submissions are persisted before they
 * are enqueued, so anything unfinished is picked up again on restart.
 */
export class VerificationRunner {
  private readonly queue: string[] = [];
  private readonly attempts = new Map<string, number>();
  private readonly timers = new Set<NodeJS.Timeout>();
  private active = 0;
  private idleWaiters: Array<() => void> = [];

  constructor(
    private readonly deps: PipelineDeps,
    private readonly opts: { concurrency?: number; log?: (msg: string) => void } = {},
  ) {}

  private log(msg: string) {
    (this.opts.log ?? console.log)(`[verify] ${msg}`);
  }

  enqueue(id: string): void {
    if (this.queue.includes(id)) return;
    this.queue.push(id);
    this.pump();
  }

  /** Re-enqueue submissions left unfinished by a previous process. */
  resumePending(): number {
    const rows = this.deps.db
      .select({ id: schema.submissions.id })
      .from(schema.submissions)
      .where(inArray(schema.submissions.status, ['queued', 'processing']))
      .all();
    for (const r of rows) this.enqueue(r.id);
    return rows.length;
  }

  /**
   * Delete image bytes that are no longer needed: frames of decided submissions, and frames of
   * review cases older than the profile's retention window.
   */
  purgeFrames(now = Date.now()): number {
    const { db, config } = this.deps;
    const cutoff = new Date(now - config.profile.verification.reviewFrameRetentionHours * 3_600_000).toISOString();
    const decided = db
      .select({ id: schema.submissions.id })
      .from(schema.submissions)
      .where(notInArray(schema.submissions.status, ['queued', 'processing', 'needs_review']));
    const expiredReview = db
      .select({ id: schema.submissions.id })
      .from(schema.submissions)
      .where(and(eq(schema.submissions.status, 'needs_review'), lt(schema.submissions.receivedAt, cutoff)));
    const res = db
      .delete(schema.submissionFrames)
      .where(sql`${schema.submissionFrames.submissionId} IN (${decided}) OR ${schema.submissionFrames.submissionId} IN (${expiredReview})`)
      .run();
    return res.changes;
  }

  /** Resolves when the queue is empty and nothing is running (used by tests). */
  idle(): Promise<void> {
    if (this.active === 0 && this.queue.length === 0) return Promise.resolve();
    return new Promise((resolve) => this.idleWaiters.push(resolve));
  }

  stop(): void {
    for (const t of this.timers) clearTimeout(t);
    this.timers.clear();
  }

  private pump(): void {
    const limit = this.opts.concurrency ?? 2;
    while (this.active < limit && this.queue.length > 0) {
      const id = this.queue.shift()!;
      this.active++;
      void this.run(id).finally(() => {
        this.active--;
        this.pump();
        if (this.active === 0 && this.queue.length === 0) {
          const waiters = this.idleWaiters.splice(0);
          for (const w of waiters) w();
        }
      });
    }
  }

  private async run(id: string): Promise<void> {
    try {
      const result = await verifySubmission(this.deps, id);
      if (result) this.log(`${id} → ${result.status}${result.rating ? ` (${result.rating})` : ''}`);
      this.attempts.delete(id);
    } catch (err) {
      const attempt = (this.attempts.get(id) ?? 0) + 1;
      this.attempts.set(id, attempt);
      if (err instanceof TransientVisionError && attempt < MAX_TRANSIENT_ATTEMPTS) {
        const delay = RETRY_DELAYS_MS[attempt - 1] ?? 300_000;
        this.log(`${id} vision unavailable (${err.message}); retry ${attempt} in ${delay / 1000}s`);
        const t = setTimeout(() => {
          this.timers.delete(t);
          this.enqueue(id);
        }, delay);
        this.timers.add(t);
        return;
      }
      this.log(`${id} failed: ${err instanceof Error ? err.message : String(err)} → needs_review`);
      this.deps.db
        .update(schema.submissions)
        .set({ status: 'needs_review', reasons: JSON.stringify(['vision_unavailable']) })
        .where(and(eq(schema.submissions.id, id), isNotNull(schema.submissions.id)))
        .run();
      this.attempts.delete(id);
    }
  }
}
