import { timingSafeEqual } from 'node:crypto';
import { and, asc, desc, eq, gte, inArray, sql } from 'drizzle-orm';
import { Hono } from 'hono';
import { createMiddleware } from 'hono/factory';
import { LabAnalyzeInputSchema, RedeemInputSchema, ReviewDecisionSchema, type ScanMeta, type VerificationResult } from '@app/shared';
import { bodyLimit } from 'hono/body-limit';
import { LabProviders, runLab } from '../verification/lab';
import { schema } from '../db';
import type { AppDeps, AppEnv } from '../context';
import { listPois } from '../regions/pois';

const DAILY_WINDOW_DAYS = 14;

function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  return ab.length === bb.length && timingSafeEqual(ab, bb);
}

export function staffRoutes({ config, db, regions, vision }: AppDeps) {
  const app = new Hono<AppEnv>();
  const labProviders = new LabProviders(config, vision);

  const auth = createMiddleware<AppEnv>(async (c, next) => {
    if (!config.staffToken) {
      if (config.profile.id === 'production') return c.json({ error: 'staff_disabled' }, 503);
      return next();
    }
    const header = c.req.header('authorization') ?? '';
    const token = header.startsWith('Bearer ') ? header.slice(7) : '';
    if (!token || !safeEqual(token, config.staffToken)) return c.json({ error: 'unauthorized' }, 401);
    return next();
  });
  app.use('*', auth);

  app.get('/auth-check', (c) => c.json({ ok: true, open: !config.staffToken }));

  /* --------------------------- photo test --------------------------- */
  // Staff-only because every call spends real vision-API credit.

  app.get('/lab/providers', (c) => c.json({ providers: labProviders.options() }));

  app.post(
    '/lab/analyze',
    bodyLimit({ maxSize: 20 * 1024 * 1024, onError: (c) => c.json({ error: 'payload_too_large' }, 413) }),
    async (c) => {
      const input = LabAnalyzeInputSchema.safeParse(await c.req.json().catch(() => null));
      if (!input.success) return c.json({ error: 'invalid_body', issues: input.error.issues.slice(0, 10) }, 400);
      const providerPromise = labProviders.get(input.data.provider);
      if (!providerPromise) return c.json({ error: 'provider_unavailable' }, 400);
      let provider;
      try {
        provider = await providerPromise;
      } catch (err) {
        return c.json({ error: 'provider_setup_failed', message: err instanceof Error ? err.message : String(err) }, 500);
      }
      return c.json(await runLab(provider, input.data.frames, config.profile));
    },
  );

  /* ----------------------------- stats ----------------------------- */

  app.get('/:regionId/stats', (c) => {
    const regionId = c.req.param('regionId');
    const region = regions.view(regionId);
    if (!region) return c.json({ error: 'region_not_found' }, 404);

    const count = (q: { get: () => { n: number } | undefined }) => q.get()?.n ?? 0;
    const n = sql<number>`count(*)`;

    const refillsAccepted = count(
      db.select({ n }).from(schema.refills).where(and(eq(schema.refills.regionId, regionId), eq(schema.refills.accepted, true))),
    );
    const refillsRejected = count(
      db.select({ n }).from(schema.refills).where(and(eq(schema.refills.regionId, regionId), eq(schema.refills.accepted, false))),
    );
    const checkins = count(db.select({ n }).from(schema.checkins).where(eq(schema.checkins.regionId, regionId)));
    const reports = count(db.select({ n }).from(schema.poiReports).where(eq(schema.poiReports.regionId, regionId)));
    const byStatus = Object.fromEntries(
      db
        .select({ status: schema.submissions.status, n })
        .from(schema.submissions)
        .where(eq(schema.submissions.regionId, regionId))
        .groupBy(schema.submissions.status)
        .all()
        .map((r) => [r.status, r.n]),
    ) as Record<string, number>;
    const litterFound =
      db
        .select({ s: sql<number>`coalesce(sum(litter_total), 0)` })
        .from(schema.submissions)
        .where(eq(schema.submissions.regionId, regionId))
        .get()?.s ?? 0;
    const claimsTotal = count(db.select({ n }).from(schema.claims).where(eq(schema.claims.regionId, regionId)));
    const claimsRedeemed = count(
      db.select({ n }).from(schema.claims).where(and(eq(schema.claims.regionId, regionId), sql`${schema.claims.redeemedAt} IS NOT NULL`)),
    );

    const since = new Date(Date.now() - DAILY_WINDOW_DAYS * 86_400_000).toISOString();
    const dailyRefills = db
      .select({ day: sql<string>`substr(scanned_at, 1, 10)`, n })
      .from(schema.refills)
      .where(and(eq(schema.refills.regionId, regionId), eq(schema.refills.accepted, true), gte(schema.refills.scannedAt, since)))
      .groupBy(sql`substr(scanned_at, 1, 10)`)
      .all();
    const dailySubs = db
      .select({ day: sql<string>`substr(received_at, 1, 10)`, status: schema.submissions.status, n })
      .from(schema.submissions)
      .where(and(eq(schema.submissions.regionId, regionId), gte(schema.submissions.receivedAt, since)))
      .groupBy(sql`substr(received_at, 1, 10)`, schema.submissions.status)
      .all();
    const days: Array<{ date: string; bottlesSaved: number; verified: number; needsCleanup: number }> = [];
    for (let i = DAILY_WINDOW_DAYS - 1; i >= 0; i--) {
      const date = new Date(Date.now() - i * 86_400_000).toISOString().slice(0, 10);
      days.push({
        date,
        bottlesSaved: dailyRefills.find((r) => r.day === date)?.n ?? 0,
        verified: dailySubs.find((r) => r.day === date && r.status === 'verified')?.n ?? 0,
        needsCleanup: dailySubs.find((r) => r.day === date && r.status === 'needs_cleanup')?.n ?? 0,
      });
    }

    // Hotspots: campsites where litter was found, weighted by item count, plus bins reported full.
    const litterSites = db
      .select({ lng: schema.submissions.lng, lat: schema.submissions.lat, w: schema.submissions.litterTotal })
      .from(schema.submissions)
      .where(and(eq(schema.submissions.regionId, regionId), sql`litter_total > 0`, sql`lng IS NOT NULL`))
      .all();
    const pois = listPois(db, regions, regionId);
    const fullBins = pois.filter((p) => p.latestReport?.binFill === 'full' || p.latestReport?.binFill === 'overflowing');
    const hotspots = [
      ...litterSites.map((s) => ({ location: [s.lng!, s.lat!] as [number, number], weight: s.w ?? 1, kind: 'campsite_litter' as const })),
      ...fullBins.map((p) => ({ location: p.location, weight: p.latestReport?.binFill === 'overflowing' ? 4 : 2, kind: 'bin_full' as const })),
    ];

    return c.json({
      region: { id: region.id, name: region.name, center: region.center, defaultZoom: region.defaultZoom, boundary: region.boundary },
      totals: {
        bottlesSaved: refillsAccepted,
        refillsRejected,
        checkins,
        reports,
        submissions: byStatus,
        verifiedCampsites: byStatus.verified ?? 0,
        litterItemsFound: litterFound,
        claims: claimsTotal,
        claimsRedeemed,
      },
      daily: days,
      hotspots,
      stations: pois.filter((p) => p.type === 'refill_station' || p.type === 'bin' || p.type === 'recycling_bin'),
    });
  });

  /* -------------------------- review queue ------------------------- */

  app.get('/:regionId/review', (c) => {
    const regionId = c.req.param('regionId');
    const rows = db
      .select()
      .from(schema.submissions)
      .where(and(eq(schema.submissions.regionId, regionId), eq(schema.submissions.status, 'needs_review')))
      .orderBy(asc(schema.submissions.receivedAt))
      .limit(25)
      .all();
    const ids = rows.map((r) => r.id);
    const frames = ids.length
      ? db.select().from(schema.submissionFrames).where(inArray(schema.submissionFrames.submissionId, ids)).orderBy(asc(schema.submissionFrames.idx)).all()
      : [];
    return c.json({
      items: rows.map((r) => ({
        id: r.id,
        receivedAt: r.receivedAt,
        reasons: JSON.parse(r.reasons) as string[],
        location: r.lng !== null && r.lat !== null ? [r.lng, r.lat] : null,
        result: r.result ? (JSON.parse(r.result) as VerificationResult) : null,
        scan: r.scan ? (JSON.parse(r.scan) as ScanMeta) : null,
        frames: frames
          .filter((f) => f.submissionId === r.id)
          .map((f) => ({ idx: f.idx, heading: f.heading, turnDeg: f.turnDeg, bright: f.bright ?? false, src: `data:${f.mimeType};base64,${f.data.toString('base64')}` })),
      })),
    });
  });

  app.post('/submissions/:id/decision', async (c) => {
    const id = c.req.param('id');
    const input = ReviewDecisionSchema.safeParse(await c.req.json().catch(() => null));
    if (!input.success) return c.json({ error: 'invalid_body' }, 400);
    const row = db.select().from(schema.submissions).where(eq(schema.submissions.id, id)).get();
    if (!row) return c.json({ error: 'not_found' }, 404);
    if (row.status !== 'needs_review') return c.json({ error: 'not_in_review', status: row.status }, 409);

    const { decision, note } = input.data;
    const status = decision === 'approve' ? 'verified' : decision === 'needs_cleanup' ? 'needs_cleanup' : 'rejected';
    const rating = decision === 'approve' ? 'camel_safe' : decision === 'needs_cleanup' ? (row.rating ?? 'almost') : null;
    const reasons = [`staff:${decision}`];
    db.transaction((tx) => {
      tx.update(schema.submissions)
        .set({ status, rating, reasons: JSON.stringify(reasons), decidedAt: new Date().toISOString(), decidedBy: 'staff', reviewerNote: note ?? null })
        .where(eq(schema.submissions.id, id))
        .run();
      tx.delete(schema.submissionFrames).where(eq(schema.submissionFrames.submissionId, id)).run();
    });
    return c.json({ id, status, rating });
  });

  /* --------------------------- redemption -------------------------- */

  app.post('/:regionId/redeem', async (c) => {
    const regionId = c.req.param('regionId');
    const region = regions.view(regionId);
    if (!region) return c.json({ error: 'region_not_found' }, 404);
    const input = RedeemInputSchema.safeParse(await c.req.json().catch(() => null));
    if (!input.success) return c.json({ error: 'invalid_body' }, 400);
    const code = input.data.code.trim().toUpperCase();
    const claim = db
      .select()
      .from(schema.claims)
      .where(and(eq(schema.claims.regionId, regionId), eq(schema.claims.code, code)))
      .get();
    if (!claim) return c.json({ error: 'code_not_found' }, 404);
    const reward = region.rewards.find((r) => r.id === claim.rewardId);
    const view = { code: claim.code, rewardId: claim.rewardId, title: reward?.title ?? { en: claim.rewardId }, test: claim.test, claimedAt: claim.claimedAt };
    if (claim.redeemedAt) return c.json({ error: 'already_redeemed', redeemedAt: claim.redeemedAt, claim: view }, 409);
    const redeemedAt = new Date().toISOString();
    db.update(schema.claims).set({ redeemedAt }).where(eq(schema.claims.id, claim.id)).run();
    return c.json({ ...view, redeemedAt });
  });

  /* --------------------------- station codes ----------------------- */

  /** Tokens to print as QR codes on refill stations. Staff only: tokens are never sent to campers for live regions. */
  app.get('/:regionId/station-codes', (c) => {
    const regionId = c.req.param('regionId');
    if (!regions.view(regionId)) return c.json({ error: 'region_not_found' }, 404);
    const pack = regions.getPack(regionId);
    const packCodes = (pack?.pois ?? [])
      .filter((p) => p.type === 'refill_station' && p.qrToken)
      .map((p) => ({ poiId: p.id, name: p.name, token: p.qrToken as string }));
    const communityCodes = config.profile.allowCommunityPoiCreation
      ? db
          .select()
          .from(schema.communityPois)
          .where(and(eq(schema.communityPois.regionId, regionId), eq(schema.communityPois.type, 'refill_station'), eq(schema.communityPois.hidden, false)))
          .all()
          .map((p) => ({ poiId: p.id, name: { en: p.name }, token: p.id }))
      : [];
    return c.json({ items: [...packCodes, ...communityCodes] });
  });

  /* --------------------------- moderation -------------------------- */

  app.get('/:regionId/community-pois', (c) => {
    const rows = db
      .select()
      .from(schema.communityPois)
      .where(eq(schema.communityPois.regionId, c.req.param('regionId')))
      .orderBy(desc(schema.communityPois.createdAt))
      .all();
    return c.json({ items: rows.map(({ deviceId: _deviceId, ...r }) => r) });
  });

  app.post('/community-pois/:id/hidden', async (c) => {
    const body = (await c.req.json().catch(() => null)) as { hidden?: unknown } | null;
    if (typeof body?.hidden !== 'boolean') return c.json({ error: 'invalid_body' }, 400);
    const res = db.update(schema.communityPois).set({ hidden: body.hidden }).where(eq(schema.communityPois.id, c.req.param('id'))).run();
    return res.changes ? c.json({ ok: true }) : c.json({ error: 'not_found' }, 404);
  });

  return app;
}
