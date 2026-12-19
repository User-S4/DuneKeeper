import { and, asc, eq, gte, inArray, sql } from 'drizzle-orm';
import { Hono } from 'hono';
import { createMiddleware } from 'hono/factory';
import { CAMEL_LITTER_M, LabAnalyzeInputSchema, RedeemInputSchema, ReviewDecisionSchema, camelDays, camelsSince, haversineMeters, type ScanMeta, type VerificationResult } from '@app/shared';
import { bodyLimit } from 'hono/body-limit';
import { instructionsFor } from '../verification/pipeline';
import { LabProviders, runLab } from '../verification/lab';
import { atomic, changes, schema } from '../db';
import { isGuest, type AppDeps, type AppEnv } from '../context';
import { listCamels } from '../regions/camels';
import { listPois } from '../regions/pois';
import { safeEqual } from '../secrets';

const DAILY_WINDOW_DAYS = 14;

export function staffRoutes(deps: AppDeps) {
  const { config, db, regions, vision, admin } = deps;
  const app = new Hono<AppEnv>();
  const labProviders = new LabProviders(config, vision);

  const auth = createMiddleware<AppEnv>(async (c, next) => {
    const header = c.req.header('authorization') ?? '';
    const token = header.startsWith('Bearer ') ? header.slice(7) : '';
    // Here only the dashboard's own password counts, not the dev mode one the request may also carry.
    const guest = isGuest(config, token);
    c.set('guest', guest);
    if (!config.staffToken) {
      if (config.profile.id === 'production') return c.json({ error: 'staff_disabled' }, 503);
      if (guest && c.req.method !== 'GET') return c.json({ error: 'view_only' }, 403);
      return next();
    }
    // Guests may look at everything, but every change, and the photo test that costs money, is refused here.
    if (guest) return c.req.method === 'GET' ? next() : c.json({ error: 'view_only' }, 403);
    if (!token || !safeEqual(token, config.staffToken)) return c.json({ error: 'unauthorized' }, 401);
    return next();
  });
  app.use('*', auth);

  app.get('/auth-check', (c) => c.json({ ok: true, open: !config.staffToken, viewOnly: c.get('guest') }));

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
      return c.json(await runLab(provider, input.data.frames, admin.profile, instructionsFor(deps, null)));
    },
  );

  /* ----------------------------- stats ----------------------------- */

  app.get('/:regionId/stats', async (c) => {
    const regionId = c.req.param('regionId');
    const region = regions.view(regionId);
    if (!region) return c.json({ error: 'region_not_found' }, 404);

    const count = async (q: { get: () => unknown }) => ((await q.get()) as { n: number } | undefined)?.n ?? 0;
    const n = sql<number>`count(*)`;

    const refillsAccepted = await count(
      db.select({ n }).from(schema.refills).where(and(eq(schema.refills.regionId, regionId), eq(schema.refills.accepted, true))),
    );
    const refillsRejected = await count(
      db.select({ n }).from(schema.refills).where(and(eq(schema.refills.regionId, regionId), eq(schema.refills.accepted, false))),
    );
    const checkins = await count(db.select({ n }).from(schema.checkins).where(eq(schema.checkins.regionId, regionId)));
    const reports = await count(db.select({ n }).from(schema.poiReports).where(eq(schema.poiReports.regionId, regionId)));
    const byStatus = Object.fromEntries(
      (
        await db
          .select({ status: schema.submissions.status, n })
          .from(schema.submissions)
          .where(eq(schema.submissions.regionId, regionId))
          .groupBy(schema.submissions.status)
          .all()
      ).map((r) => [r.status, r.n]),
    ) as Record<string, number>;
    const litterFound =
      (
        await db
          .select({ s: sql<number>`coalesce(sum(litter_total), 0)` })
          .from(schema.submissions)
          .where(eq(schema.submissions.regionId, regionId))
          .get()
      )?.s ?? 0;
    const claimsTotal = await count(db.select({ n }).from(schema.claims).where(eq(schema.claims.regionId, regionId)));
    const claimsRedeemed = await count(
      db.select({ n }).from(schema.claims).where(and(eq(schema.claims.regionId, regionId), sql`${schema.claims.redeemedAt} IS NOT NULL`)),
    );

    const since = new Date(Date.now() - DAILY_WINDOW_DAYS * 86_400_000).toISOString();
    const dailyRefills = await db
      .select({ day: sql<string>`substr(scanned_at, 1, 10)`, n })
      .from(schema.refills)
      .where(and(eq(schema.refills.regionId, regionId), eq(schema.refills.accepted, true), gte(schema.refills.scannedAt, since)))
      .groupBy(sql`substr(scanned_at, 1, 10)`)
      .all();
    const dailySubs = await db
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
    const litterSites = await db
      .select({ lng: schema.submissions.lng, lat: schema.submissions.lat, w: schema.submissions.litterTotal })
      .from(schema.submissions)
      .where(and(eq(schema.submissions.regionId, regionId), sql`litter_total > 0`, sql`lng IS NOT NULL`))
      .all();
    const pois = await listPois(db, regions, regionId, 'staff');
    const fullBins = pois.filter((p) => p.latestReport?.binFill === 'full' || p.latestReport?.binFill === 'overflowing');
    const hotspots = [
      ...litterSites.map((s) => ({ location: [s.lng!, s.lat!] as [number, number], weight: s.w ?? 1, kind: 'campsite_litter' as const })),
      ...fullBins.map((p) => ({ location: p.location, weight: p.latestReport?.binFill === 'overflowing' ? 4 : 2, kind: 'bin_full' as const })),
    ];

    // Camels campers see on the map now, at their exact positions. Testers' ones would only blur the picture.
    const shownDays = camelDays(admin.settings);
    const camels = (await listCamels(db, region, 'campers', camelsSince(shownDays))).map(({ location, seenAt, nearLitter }) => ({ location, seenAt, nearLitter }));
    const nearLitter = (s: (typeof camels)[number]) => s.nearLitter === 'yes' || hotspots.some((h) => haversineMeters(h.location, s.location) <= CAMEL_LITTER_M);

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
      camels: { days: shownDays, nearLitter: camels.filter(nearLitter).length, sightings: camels },
      stations: pois.filter((p) => p.type === 'refill_station' || p.type === 'bin' || p.type === 'recycling_bin'),
    });
  });

  /* -------------------------- review queue ------------------------- */

  app.get('/:regionId/review', async (c) => {
    const regionId = c.req.param('regionId');
    // Each case carries its photos inline, so keep the page small (Worker CPU and response size).
    const rows = await db
      .select()
      .from(schema.submissions)
      .where(and(eq(schema.submissions.regionId, regionId), eq(schema.submissions.status, 'needs_review')))
      .orderBy(asc(schema.submissions.receivedAt))
      .limit(10)
      .all();
    const ids = rows.map((r) => r.id);
    const frames = ids.length
      ? await db.select().from(schema.submissionFrames).where(inArray(schema.submissionFrames.submissionId, ids)).orderBy(asc(schema.submissionFrames.idx)).all()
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
    const row = await db.select().from(schema.submissions).where(eq(schema.submissions.id, id)).get();
    if (!row) return c.json({ error: 'not_found' }, 404);
    if (row.status !== 'needs_review') return c.json({ error: 'not_in_review', status: row.status }, 409);

    const { decision, note } = input.data;
    const status = decision === 'approve' ? 'verified' : decision === 'needs_cleanup' ? 'needs_cleanup' : 'rejected';
    const rating = decision === 'approve' ? 'camel_safe' : decision === 'needs_cleanup' ? (row.rating ?? 'almost') : null;
    const reasons = [`staff:${decision}`];
    await atomic(db, [
      db
        .update(schema.submissions)
        .set({ status, rating, reasons: JSON.stringify(reasons), decidedAt: new Date().toISOString(), decidedBy: 'staff', reviewerNote: note ?? null })
        .where(eq(schema.submissions.id, id)),
      db.delete(schema.submissionFrames).where(eq(schema.submissionFrames.submissionId, id)),
    ]);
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
    const claim = await db
      .select()
      .from(schema.claims)
      .where(and(eq(schema.claims.regionId, regionId), eq(schema.claims.code, code)))
      .get();
    if (!claim) return c.json({ error: 'code_not_found' }, 404);
    const reward = regions.rewardOf(regionId, claim.rewardId);
    const view = { code: claim.code, rewardId: claim.rewardId, title: reward?.title ?? { en: claim.rewardId }, test: claim.test, claimedAt: claim.claimedAt };
    if (claim.redeemedAt) return c.json({ error: 'already_redeemed', redeemedAt: claim.redeemedAt, claim: view }, 409);
    const redeemedAt = new Date().toISOString();
    await db.update(schema.claims).set({ redeemedAt }).where(eq(schema.claims.id, claim.id)).run();
    return c.json({ ...view, redeemedAt });
  });

  /* --------------------------- station codes ----------------------- */

  /** Tokens to print as QR codes on refill stations. Staff only: tokens are never sent to campers for live regions. */
  app.get('/:regionId/station-codes', async (c) => {
    const regionId = c.req.param('regionId');
    if (!regions.view(regionId)) return c.json({ error: 'region_not_found' }, 404);
    const items = (await regions.refillStations(regionId, db)).map((st) => ({ poiId: st.id, name: st.name, token: st.token, shortCode: st.shortCode }));
    return c.json({ items });
  });

  /* --------------------------- moderation -------------------------- */

  app.post('/community-pois/:id/hidden', async (c) => {
    const body = (await c.req.json().catch(() => null)) as { hidden?: unknown } | null;
    if (typeof body?.hidden !== 'boolean') return c.json({ error: 'invalid_body' }, 400);
    const res = await db.update(schema.communityPois).set({ hidden: body.hidden }).where(eq(schema.communityPois.id, c.req.param('id'))).run();
    return changes(res) ? c.json({ ok: true }) : c.json({ error: 'not_found' }, 404);
  });

  return app;
}
