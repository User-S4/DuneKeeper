import { createHash, randomInt, randomUUID } from 'node:crypto';
import { and, desc, eq, gte, lte, sql } from 'drizzle-orm';
import { Hono } from 'hono';
import {
  CheckinInputSchema,
  ClaimInputSchema,
  RefillInputSchema,
  haversineMeters,
  pointInArea,
  type MySummary,
  type RefillRejectReason,
  type RewardClaim,
  type SubmissionSummary,
  anywhereOn,
  refillLimitsOn,
} from '@app/shared';
import { changes, schema, type Db } from '../db';
import { requireDevice, type AppDeps, type AppEnv } from '../context';

const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
/** Location accuracy is credited up to this many metres when checking a geofence. */
const MAX_ACCURACY_CREDIT_M = 50;
const CHECKIN_VALID_DAYS = 7;

export function claimCode(): string {
  let out = '';
  for (let i = 0; i < 8; i++) out += CODE_ALPHABET[randomInt(CODE_ALPHABET.length)];
  return out;
}

export async function ledger(db: Db, regionId: string, deviceId: string) {
  const bottlesSaved =
    (
      await db
        .select({ n: sql<number>`count(*)` })
      .from(schema.refills)
        .where(and(eq(schema.refills.regionId, regionId), eq(schema.refills.deviceId, deviceId), eq(schema.refills.accepted, true)))
        .get()
    )?.n ?? 0;
  const cleanCampsites =
    (
      await db
        .select({ n: sql<number>`count(*)` })
      .from(schema.submissions)
        .where(and(eq(schema.submissions.regionId, regionId), eq(schema.submissions.deviceId, deviceId), eq(schema.submissions.status, 'verified')))
        .get()
    )?.n ?? 0;
  const spent = (await db
    .select({ b: sql<number>`coalesce(sum(cost_bottles), 0)`, c: sql<number>`coalesce(sum(cost_campsites), 0)` })
    .from(schema.claims)
    .where(and(eq(schema.claims.regionId, regionId), eq(schema.claims.deviceId, deviceId)))
    .get()) ?? { b: 0, c: 0 };
  return {
    bottlesSaved,
    cleanCampsites,
    balance: { bottlesSaved: bottlesSaved - spent.b, cleanCampsites: cleanCampsites - spent.c },
  };
}

export async function latestCheckin(db: Db, regionId: string, deviceId: string) {
  const since = new Date(Date.now() - CHECKIN_VALID_DAYS * 86_400_000).toISOString();
  return await db
    .select()
    .from(schema.checkins)
    .where(and(eq(schema.checkins.regionId, regionId), eq(schema.checkins.deviceId, deviceId), gte(schema.checkins.checkedInAt, since)))
    .orderBy(desc(schema.checkins.checkedInAt))
    .get();
}

export function activityRoutes({ db, regions }: AppDeps) {
  const app = new Hono<AppEnv>();

  const device = requireDevice(regions);

  /* ---------------------------- refills ---------------------------- */

  app.post('/:regionId/refills', device, async (c) => {
    const regionId = c.req.param('regionId');
    const deviceId = c.get('deviceId');
    const region = regions.view(regionId)!;
    const input = RefillInputSchema.safeParse(await c.req.json().catch(() => null));
    if (!input.success) return c.json({ error: 'invalid_body', issues: input.error.issues }, 400);
    const r = input.data;

    const existing = await db.select().from(schema.refills).where(eq(schema.refills.clientId, r.clientId)).get();
    if (existing) {
      if (existing.deviceId !== deviceId) return c.json({ error: 'client_id_conflict' }, 409);
      return c.json({ accepted: existing.accepted, reason: existing.reason, poiId: existing.poiId, duplicate: true });
    }

    const station = await regions.findStationByToken(regionId, r.qrToken, db, c.get('audience'), r.location);
    const scannedMs = new Date(r.scannedAt).getTime();
    let reason: RefillRejectReason | null = null;

    if (!station) reason = 'unknown_station';
    else if (!station.on) reason = 'code_off';
    else if (scannedMs > Date.now() + 5 * 60_000) reason = 'in_future';
    else if (Date.now() - scannedMs > c.get('profile').verification.maxSyncDelayHours * 3_600_000) reason = 'too_old';
    else if (c.get('profile').location !== 'simulated' && !anywhereOn(c.get('dev'))) {
      if (!r.location) reason = 'location_required';
      else {
        const allowance = region.rules.refillGeofenceMeters + Math.min(r.accuracy ?? 0, MAX_ACCURACY_CREDIT_M);
        if (haversineMeters(r.location, station.location) > allowance) reason = 'outside_station_geofence';
      }
    }

    const limits = refillLimitsOn(c.get('dev'));
    if (!reason && station && limits && region.rules.refillCooldownMinutes > 0) {
      // Symmetric window: scans synced late from the offline queue can arrive out of order.
      const cooldownMs = region.rules.refillCooldownMinutes * 60_000;
      const cooldownStart = new Date(scannedMs - cooldownMs).toISOString();
      const cooldownEnd = new Date(scannedMs + cooldownMs).toISOString();
      const recentHere =
        (
          await db
            .select({ n: sql<number>`count(*)` })
        .from(schema.refills)
        .where(
          and(
            eq(schema.refills.regionId, regionId),
            eq(schema.refills.deviceId, deviceId),
            eq(schema.refills.poiId, station.id),
            eq(schema.refills.accepted, true),
            gte(schema.refills.scannedAt, cooldownStart),
            lte(schema.refills.scannedAt, cooldownEnd),
          ),
        )
        .get()
        )?.n ?? 0;
      if (recentHere > 0) reason = 'cooldown';
    }
    if (!reason && limits) {
      const dayStart = new Date(scannedMs - 86_400_000).toISOString();
      const today =
        (
          await db
            .select({ n: sql<number>`count(*)` })
        .from(schema.refills)
        .where(
          and(eq(schema.refills.regionId, regionId), eq(schema.refills.deviceId, deviceId), eq(schema.refills.accepted, true), gte(schema.refills.scannedAt, dayStart)),
        )
        .get()
        )?.n ?? 0;
      if (today >= region.rules.dailyRefillCap) reason = 'daily_cap';
    }

    await db
      .insert(schema.refills)
      .values({
        clientId: r.clientId,
        regionId,
        poiId: station?.id ?? null,
        deviceId,
        lng: r.location?.[0],
        lat: r.location?.[1],
        scannedAt: r.scannedAt,
        receivedAt: new Date().toISOString(),
        accepted: reason === null,
        reason,
      })
      .run();
    return c.json({ accepted: reason === null, reason, poiId: station?.id ?? null }, 201);
  });

  /* ---------------------------- check-ins -------------------------- */

  app.post('/:regionId/checkins', device, async (c) => {
    const regionId = c.req.param('regionId');
    const deviceId = c.get('deviceId');
    const region = regions.view(regionId)!;
    const input = CheckinInputSchema.safeParse(await c.req.json().catch(() => null));
    if (!input.success) return c.json({ error: 'invalid_body', issues: input.error.issues }, 400);
    const ci = input.data;
    if (!pointInArea(ci.location, region.boundary)) return c.json({ error: 'outside_region' }, 422);
    if (new Date(ci.checkedInAt).getTime() > Date.now() + 5 * 60_000) return c.json({ error: 'in_future' }, 422);

    const res = await db
      .insert(schema.checkins)
      .values({
        clientId: ci.clientId,
        regionId,
        deviceId,
        lng: ci.location[0],
        lat: ci.location[1],
        accuracy: ci.accuracy,
        checkedInAt: ci.checkedInAt,
        receivedAt: new Date().toISOString(),
      })
      .onConflictDoNothing()
      .run();
    const stored = changes(res) > 0;
    return c.json({ clientId: ci.clientId, duplicate: !stored }, stored ? 201 : 200);
  });

  /* ----------------------------- summary --------------------------- */

  app.get('/:regionId/me', device, async (c) => {
    const regionId = c.req.param('regionId');
    const deviceId = c.get('deviceId');
    const region = regions.view(regionId)!;
    const totals = await ledger(db, regionId, deviceId);

    const claims: RewardClaim[] = (
      await db
        .select()
        .from(schema.claims)
        .where(and(eq(schema.claims.regionId, regionId), eq(schema.claims.deviceId, deviceId)))
        .orderBy(desc(schema.claims.claimedAt))
        .all()
    ).map((cl) => ({
        id: cl.id,
        rewardId: cl.rewardId,
        title: regions.rewardOf(regionId, cl.rewardId)?.title ?? { en: cl.rewardId },
        kind: regions.rewardOf(regionId, cl.rewardId)?.kind ?? 'voucher',
        code: cl.code,
        claimedAt: cl.claimedAt,
        redeemedAt: cl.redeemedAt,
        test: cl.test,
      }));

    const submissions: SubmissionSummary[] = (
      await db
        .select()
        .from(schema.submissions)
        .where(and(eq(schema.submissions.regionId, regionId), eq(schema.submissions.deviceId, deviceId)))
        .orderBy(desc(schema.submissions.receivedAt))
        .limit(20)
        .all()
    ).map((s) => {
        const result = s.result ? (JSON.parse(s.result) as { litter?: SubmissionSummary['litter'] }) : null;
        return {
          id: s.id,
          clientId: s.clientId,
          status: s.status as SubmissionSummary['status'],
          rating: s.rating as SubmissionSummary['rating'],
          reasons: JSON.parse(s.reasons) as string[],
          litter: result?.litter ?? [],
          receivedAt: s.receivedAt,
          decidedAt: s.decidedAt,
        };
      });

    const refillRows = await db
      .select({ clientId: schema.refills.clientId, poiId: schema.refills.poiId, scannedAt: schema.refills.scannedAt })
      .from(schema.refills)
      .where(and(eq(schema.refills.regionId, regionId), eq(schema.refills.deviceId, deviceId), eq(schema.refills.accepted, true)))
      .orderBy(desc(schema.refills.scannedAt))
      .limit(20)
      .all();

    const names = await regions.pointNames(regionId, refillRows.flatMap((r) => r.poiId ?? []), db);
    const ci = await latestCheckin(db, regionId, deviceId);
    const summary: MySummary = {
      regionId,
      ...totals,
      badges: region.rewards
        .filter((r) => r.kind === 'badge' && totals.bottlesSaved >= r.cost.bottlesSaved && totals.cleanCampsites >= r.cost.cleanCampsites)
        .map((r) => ({ rewardId: r.id, title: r.title })),
      claims,
      checkin: ci ? { clientId: ci.clientId, location: [ci.lng, ci.lat], checkedInAt: ci.checkedInAt } : null,
      submissions,
      refills: refillRows.map((r) => ({ clientId: r.clientId, poiId: r.poiId ?? '', name: names.get(r.poiId ?? '') ?? null, scannedAt: r.scannedAt })),
      rewardsAreReal: c.get('profile').rewardsAreReal,
    };
    return c.json(summary);
  });

  /* ------------------------------ claims --------------------------- */

  app.post('/:regionId/claims', device, async (c) => {
    const regionId = c.req.param('regionId');
    const deviceId = c.get('deviceId');
    const region = regions.view(regionId)!;
    const input = ClaimInputSchema.safeParse(await c.req.json().catch(() => null));
    if (!input.success) return c.json({ error: 'invalid_body', issues: input.error.issues }, 400);

    const reward = region.rewards.find((r) => r.id === input.data.rewardId);
    if (!reward) return c.json({ error: 'reward_not_found' }, 404);
    if (reward.kind === 'badge') return c.json({ error: 'badges_are_automatic' }, 422);

    // D1 has no interactive transactions, so this is check-then-insert. The unique client id stops
    // replays; two different claims racing within milliseconds could both pass the balance check.
    const outcome = await (async () => {
      const existing = await db.select().from(schema.claims).where(eq(schema.claims.clientId, input.data.clientId)).get();
      if (existing) return existing.deviceId === deviceId ? { claim: existing, duplicate: true } : { error: 'client_id_conflict' as const };
      const test = !c.get('profile').rewardsAreReal;
      const { balance, ...totals } = await ledger(db, regionId, deviceId);
      const have = reward.once ? totals : balance;
      if (have.bottlesSaved < reward.cost.bottlesSaved || have.cleanCampsites < reward.cost.cleanCampsites) {
        return { error: 'insufficient_balance' as const };
      }
      if (reward.once) {
        const t = schema.claims;
        const had = await db.select({ id: t.id }).from(t).where(and(eq(t.regionId, regionId), eq(t.deviceId, deviceId), eq(t.rewardId, reward.id), eq(t.test, test))).get();
        if (had) return { error: 'already_claimed' as const };
      }
      const claim = {
        // For a once-only reward the id is fixed, so two claims at the same moment can't both be stored.
        id: reward.once ? createHash('sha256').update([regionId, deviceId, reward.id, test].join('|')).digest('hex').slice(0, 32) : randomUUID(),
        clientId: input.data.clientId,
        regionId,
        deviceId,
        rewardId: reward.id,
        code: claimCode(),
        costBottles: reward.once ? 0 : reward.cost.bottlesSaved,
        costCampsites: reward.once ? 0 : reward.cost.cleanCampsites,
        claimedAt: new Date().toISOString(),
        redeemedAt: null,
        test,
      };
      const stored = await db.insert(schema.claims).values(claim).onConflictDoNothing({ target: schema.claims.id }).run();
      if (!changes(stored)) return { error: 'already_claimed' as const };
      return { claim, duplicate: false };
    })();

    if ('error' in outcome) return c.json({ error: outcome.error }, outcome.error === 'insufficient_balance' ? 422 : 409);
    return c.json({ code: outcome.claim.code, id: outcome.claim.id, duplicate: outcome.duplicate }, outcome.duplicate ? 200 : 201);
  });

  return app;
}
