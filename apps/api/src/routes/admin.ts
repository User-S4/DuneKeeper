import { randomBytes } from 'node:crypto';
import { and, eq, like, sql } from 'drizzle-orm';
import { Hono, type Context } from 'hono';
import { createMiddleware } from 'hono/factory';
import {
  ADHOC_PREFIX,
  AdminPointInputSchema,
  AdminSettingsSchema,
  AreaInputSchema,
  PointImportSchema,
  StaffCamelInputSchema,
  devAllowed,
  effectiveProfile,
  pointInArea,
  type AdminArea,
  type AdminPoint,
  type AdminState,
  type ModelChoice,
  type RegionView,
  type Reward,
  type StationCode,
} from '@app/shared';
import type { z } from 'zod';
import type { AppDeps, AppEnv } from '../context';
import { atomic, changes, schema } from '../db';
import { MAX_CAMELS, listCamels } from '../regions/camels';
import { freeNumber } from '../regions/registry';
import { retire } from '../admin/store';

type PointInput = z.output<typeof AdminPointInputSchema>;

const ID_ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789';
/** A short random id without look-alike characters, e.g. for a printed code. */
function randomId(length: number): string {
  let out = '';
  while (out.length < length) for (const b of randomBytes(length)) if (b < 248 && out.length < length) out += ID_ALPHABET[b % ID_ALPHABET.length];
  return out;
}

class InputError extends Error {
  constructor(
    readonly code: string,
    readonly detail?: string,
  ) {
    super(code);
  }
}

/** Dashboard management: service areas, their points and codes, and the app settings. Mounted under /api/staff/admin, behind the staff sign-in. */
export function adminRoutes({ config, db, regions, admin, pool }: AppDeps) {
  const app = new Hono<AppEnv>();

  // Without a staff token a test server's dashboard is open to anyone, so it must not change anything
  // (the simulation profile is for a developer's own computer).
  const canEdit = !!config.staffToken || config.profile.id === 'sim';
  app.use(
    '*',
    createMiddleware<AppEnv>(async (c, next) => {
      if (c.req.method !== 'GET' && !canEdit) return c.json({ error: 'admin_needs_token' }, 403);
      await next();
    }),
  );
  app.onError((err, c) => {
    if (err instanceof InputError) return c.json({ error: err.code, detail: err.detail }, 422);
    console.error(err);
    return c.json({ error: 'internal_error' }, 500);
  });

  async function body<T extends z.ZodType>(c: Context<AppEnv>, s: T): Promise<z.output<T>> {
    const parsed = s.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      throw new InputError('invalid_body', issue ? `${issue.path.join('.')}: ${issue.message}` : undefined);
    }
    return parsed.data;
  }

  /** Tables whose rows belong to an area. */
  const AREA_TABLES = [schema.submissions, schema.refills, schema.checkins, schema.communityPois, schema.areaPoints, schema.poiReports, schema.claims, schema.camelSightings] as const;

  /** Temporary test areas exist only as ids on the data collected there. */
  async function testAreas(): Promise<RegionView[]> {
    const ids = new Set<string>();
    for (const t of AREA_TABLES) {
      for (const r of await db.selectDistinct({ id: t.regionId }).from(t).where(like(t.regionId, `${ADHOC_PREFIX}%`)).all()) ids.add(r.id);
    }
    return [...ids].sort().flatMap((id) => regions.view(id) ?? []);
  }

  /* ---------------------------- overview --------------------------- */

  app.get('/state', async (c) => {
    const waiting = new Map(
      (
        await db
          .select({ id: schema.submissions.regionId, n: sql<number>`count(*)` })
          .from(schema.submissions)
          .where(eq(schema.submissions.status, 'needs_review'))
          .groupBy(schema.submissions.regionId)
          .all()
      ).map((r) => [r.id, r.n]),
    );
    const view = (r: RegionView, source: AdminArea['source'], active: boolean): AdminArea => ({
      id: r.id,
      source,
      name: r.name,
      active,
      boundary: r.boundary,
      center: r.center,
      zoom: r.defaultZoom,
      rules: r.rules,
      rewards: r.rewards,
      shape: admin.shapeOf(r.id),
      toReview: waiting.get(r.id) ?? 0,
    });

    const areas: AdminArea[] = regions.managedAreas().map((a) => view(regions.view(a.pack.id)!, 'admin', a.active));
    for (const p of regions.builtInPacks()) areas.push(view(regions.view(p.id)!, 'built_in', true));
    for (const r of await testAreas()) areas.push(view(r, 'test', regions.testAreasOn()));

    const state: AdminState = {
      areas,
      settings: admin.settings,
      defaults: { profile: devAllowed(admin.base) ? effectiveProfile(admin.base, { mode: 'preview' }) : admin.base, ...(pool?.defaults() ?? { primary: { provider: 'mock', model: 'mock-v1' }, backup: null }), scene: 'desert' },
      models: (pool?.options() ?? []).map((o) => ({ provider: o.id, models: o.models })),
      testAreasAvailable: admin.base.regionFallback === 'adhoc',
      testAreasOn: regions.testAreasOn(),
      canEdit: canEdit && !c.get('guest'),
      ...(c.get('guest') ? { viewOnly: true } : {}),
    };
    return c.json(state);
  });

  /* ---------------------------- settings --------------------------- */

  app.put('/settings', async (c) => {
    const s = await body(c, AdminSettingsSchema);
    const known = (m: ModelChoice | null | undefined) => !m || (pool?.options() ?? []).some((o) => o.id === m.provider && o.models.includes(m.model));
    if (!known(s.primary) || !known(s.backup)) throw new InputError('model_unavailable');
    await admin.saveSettings(s);
    return c.json({ settings: admin.settings });
  });

  /* ----------------------------- areas ----------------------------- */

  async function saveArea(c: Context<AppEnv>, id: string) {
    const { active, rewards, includeTestAreas, ...rest } = await body(c, AreaInputSchema);
    const withIds: Reward[] = rewards.map((r) => ({ ...r, id: r.id ?? `r-${randomId(8)}` }));
    if (new Set(withIds.map((r) => r.id)).size !== withIds.length) throw new InputError('invalid_body', 'rewards: duplicate id');
    const before = regions.managedAreas().find((a) => a.pack.id === id);
    await admin.saveArea(id, active, { ...rest, rewards: withIds, retiredRewards: retire(before, withIds) });
    if (includeTestAreas) {
      // Bottles, campsites and claims are counted per area, so without this everyone there would start again at zero.
      const boundary = regions.view(id)!.boundary;
      const inside = (await testAreas()).filter((r) => pointInArea(r.center, boundary));
      await atomic(db, inside.flatMap((r) => AREA_TABLES.map((t) => db.update(t).set({ regionId: id }).where(eq(t.regionId, r.id)))));
      await admin.reload();
    }
    return id;
  }

  app.post('/areas', async (c) => c.json({ id: await saveArea(c, `area-${randomId(8)}`) }, 201));

  app.put('/areas/:id', async (c) => {
    const id = c.req.param('id');
    if (!regions.managedAreas().some((a) => a.pack.id === id)) return c.json({ error: 'not_found' }, 404);
    return c.json({ id: await saveArea(c, id) });
  });

  /** Removes the area and its points. Scans, refills and claims made there stay in the database. */
  app.delete('/areas/:id', async (c) => {
    const id = c.req.param('id');
    if (!regions.managedAreas().some((a) => a.pack.id === id)) return c.json({ error: 'not_found' }, 404);
    await atomic(db, [db.delete(schema.areas).where(eq(schema.areas.id, id)), db.delete(schema.areaPoints).where(eq(schema.areaPoints.regionId, id))]);
    await admin.reload();
    return c.json({ ok: true });
  });

  /* ----------------------------- points ---------------------------- */

  /** Codes already used in an area by points other than `exceptId`, switched-off ones included. */
  async function usedCodes(regionId: string, exceptId?: string): Promise<Set<string>> {
    const used = new Set<string>();
    for (const st of await regions.refillStations(regionId, db)) if (st.id !== exceptId) for (const code of [...st.accepts, ...st.off]) used.add(code);
    return used;
  }

  /** Check a station's codes and fill in a QR code and a number where missing. Adds them to `used`. */
  function stationCodes(input: PointInput, id: string, used: Set<string>): StationCode[] {
    if (input.type !== 'refill_station') return [];
    const codes = [...(input.codes ?? [])];
    for (const kind of ['qr', 'number'] as const) {
      const n = codes.filter((x) => x.kind === kind).length;
      if (n > 1) throw new InputError('invalid_body', `codes: more than one ${kind}`);
    }
    for (const { code } of codes) {
      if (used.has(code)) throw new InputError('code_in_use', code);
      used.add(code);
    }
    if (!codes.some((x) => x.kind === 'qr')) codes.unshift({ kind: 'qr', code: `dk-${randomId(10)}`, enabled: true });
    if (!codes.some((x) => x.kind === 'number')) {
      const code = freeNumber(id, used);
      used.add(code);
      codes.splice(1, 0, { kind: 'number', code, enabled: true });
    }
    return codes;
  }

  const row = (id: string, regionId: string, p: PointInput, codes: StationCode[]) => ({
    id,
    regionId,
    type: p.type,
    name: JSON.stringify(p.name),
    lng: p.location[0],
    lat: p.location[1],
    operator: p.operator || null,
    active: p.active,
    codes: JSON.stringify(codes),
  });
  const newPointId = () => `p-${randomId(10)}`;

  app.get('/areas/:id/points', async (c) => {
    const id = c.req.param('id');
    const region = regions.view(id);
    if (!region) return c.json({ error: 'region_not_found' }, 404);
    // Stations from a built-in area, or added by visitors, are listed with their codes too (read-only).
    const mine = regions.pointsFor(id, 'staff');
    const own = new Set(mine.map((p) => p.id));
    const others = (await regions.refillStations(id, db)).filter((st) => !own.has(st.id));
    const visitors = await regions.communityPoints(id, db, 'staff');
    const builtIn: AdminPoint[] = (regions.getPack(id)?.pois ?? []).map((p) => ({ id: p.id, regionId: id, type: p.type, name: p.name, location: p.location, operator: p.operator, active: true, codes: codesOf(p.id) }));
    function codesOf(pointId: string): StationCode[] {
      const st = others.find((o) => o.id === pointId);
      return st ? [{ kind: 'qr', code: st.token, enabled: true }, { kind: 'number', code: st.shortCode, enabled: true }] : [];
    }
    return c.json({
      points: mine,
      builtIn,
      visitors: visitors.map((v): AdminPoint => ({ id: v.id, regionId: id, type: v.type as AdminPoint['type'], name: { en: v.name }, location: [v.lng, v.lat], active: !v.hidden, tester: v.tester, codes: codesOf(v.id) })),
    });
  });

  app.post('/areas/:id/points', async (c) => {
    const regionId = c.req.param('id');
    if (!regions.view(regionId)) return c.json({ error: 'region_not_found' }, 404);
    const input = await body(c, AdminPointInputSchema);
    const id = newPointId();
    const now = new Date().toISOString();
    const codes = stationCodes(input, id, await usedCodes(regionId));
    await db.insert(schema.areaPoints).values({ ...row(id, regionId, input, codes), createdAt: now, updatedAt: now }).run();
    await admin.reload();
    return c.json({ id }, 201);
  });

  /** Add many points at once, all or none. */
  app.post('/areas/:id/points/import', async (c) => {
    const regionId = c.req.param('id');
    if (!regions.view(regionId)) return c.json({ error: 'region_not_found' }, 404);
    const { points } = await body(c, PointImportSchema);
    const used = await usedCodes(regionId);
    const now = Date.now();
    const rows = points.map((p, i) => {
      const id = newPointId();
      // One millisecond apart, so they keep the order they were entered in.
      const at = new Date(now + i).toISOString();
      return { ...row(id, regionId, p, stationCodes(p, id, used)), createdAt: at, updatedAt: at };
    });
    // One insert each: D1 limits the number of values in a single statement.
    await atomic(db, rows.map((r) => db.insert(schema.areaPoints).values(r)));
    await admin.reload();
    return c.json({ added: rows.length }, 201);
  });

  app.put('/areas/:id/points/:pid', async (c) => {
    const { id: regionId, pid } = c.req.param();
    if (!regions.pointsOf(regionId).some((p) => p.id === pid)) return c.json({ error: 'not_found' }, 404);
    const input = await body(c, AdminPointInputSchema);
    const codes = stationCodes(input, pid, await usedCodes(regionId, pid));
    const { id: _id, regionId: _r, ...set } = row(pid, regionId, input, codes);
    await db.update(schema.areaPoints).set({ ...set, updatedAt: new Date().toISOString() }).where(eq(schema.areaPoints.id, pid)).run();
    await admin.reload();
    return c.json({ id: pid });
  });

  app.delete('/areas/:id/points/:pid', async (c) => {
    const { id: regionId, pid } = c.req.param();
    const res = await db.delete(schema.areaPoints).where(and(eq(schema.areaPoints.id, pid), eq(schema.areaPoints.regionId, regionId))).run();
    if (!changes(res)) return c.json({ error: 'not_found' }, 404);
    await admin.reload();
    return c.json({ ok: true });
  });

  /** Delete a point added in the app, e.g. a wrong or abandoned one. Codes printed for it stop working. */
  app.delete('/areas/:id/visitor-points/:pid', async (c) => {
    const pid = c.req.param('pid');
    const res = await db.delete(schema.communityPois).where(eq(schema.communityPois.id, pid)).run();
    if (!changes(res)) return c.json({ error: 'not_found' }, 404);
    await db.delete(schema.poiReports).where(eq(schema.poiReports.poiId, pid)).run();
    return c.json({ ok: true });
  });

  /** Turn a point a visitor added into an official one. Codes already printed for it keep working. */
  app.post('/areas/:id/visitor-points/:pid/adopt', async (c) => {
    const { id: regionId, pid } = c.req.param();
    const v = (await regions.communityPoints(regionId, db, 'staff')).find((p) => p.id === pid);
    if (!v) return c.json({ error: 'not_found' }, 404);
    const id = newPointId();
    const now = new Date().toISOString();
    const input: PointInput = { type: v.type as PointInput['type'], name: { en: v.name }, location: [v.lng, v.lat], active: true, codes: [{ kind: 'qr', code: v.id, enabled: true }] };
    const codes = stationCodes(input, id, await usedCodes(regionId, pid));
    await atomic(db, [
      db.insert(schema.areaPoints).values({ ...row(id, regionId, input, codes), createdAt: now, updatedAt: now }),
      db.delete(schema.communityPois).where(eq(schema.communityPois.id, pid)),
      // Earlier refills and status reports follow the point to its new id.
      db.update(schema.refills).set({ poiId: id }).where(eq(schema.refills.poiId, pid)),
      db.update(schema.poiReports).set({ poiId: id }).where(eq(schema.poiReports.poiId, pid)),
    ]);
    await admin.reload();
    return c.json({ id }, 201);
  });

  /* ------------------------- camel sightings ------------------------ */

  /** Everything reported in the area, including sightings too old for the app's map. */
  app.get('/areas/:id/camels', async (c) => {
    const region = regions.view(c.req.param('id'));
    if (!region) return c.json({ error: 'region_not_found' }, 404);
    const camels = await listCamels(db, region, 'staff');
    return c.json({ camels, more: camels.length >= MAX_CAMELS });
  });

  app.post('/areas/:id/camels', async (c) => {
    const region = regions.view(c.req.param('id'));
    if (!region) return c.json({ error: 'region_not_found' }, 404);
    const s = await body(c, StaffCamelInputSchema);
    if (!pointInArea(s.location, region.boundary)) throw new InputError('outside_region');
    const now = new Date().toISOString();
    const seenAt = new Date(s.seenAt).toISOString();
    if (seenAt > now) throw new InputError('in_future');
    const id = `s-${randomId(12)}`;
    await db.insert(schema.camelSightings).values({ id, regionId: region.id, herd: s.herd, nearLitter: s.nearLitter, lng: s.location[0], lat: s.location[1], deviceId: null, seenAt, receivedAt: now, tester: false }).run();
    return c.json({ id }, 201);
  });

  app.delete('/areas/:id/camels/:sid', async (c) => {
    const res = await db.delete(schema.camelSightings).where(eq(schema.camelSightings.id, c.req.param('sid'))).run();
    return changes(res) ? c.json({ ok: true }) : c.json({ error: 'not_found' }, 404);
  });

  return app;
}
