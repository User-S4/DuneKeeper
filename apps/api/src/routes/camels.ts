import { and, between, eq, sql } from 'drizzle-orm';
import { Hono } from 'hono';
import { CAMEL_DAILY_CAP, CamelSightingInputSchema, camelDays, camelWaitMinutes, camelsSince, pointInArea, recentSameCamels, type CamelSightingResponse } from '@app/shared';
import { requireDevice, type AppDeps, type AppEnv } from '../context';
import { schema } from '../db';
import { publicCamels } from '../regions/camels';

const DAY_MS = 86_400_000;

/** Camel sightings from the app. Staff add and delete them in the dashboard (see admin.ts). */
export function camelRoutes({ db, regions, admin }: AppDeps) {
  const app = new Hono<AppEnv>();

  app.get('/:regionId/camels', async (c) => {
    const region = regions.view(c.req.param('regionId'));
    if (!region) return c.json({ error: 'region_not_found' }, 404);
    return c.json({ camels: await publicCamels(db, region, c.get('audience'), camelsSince(camelDays(admin.settings))) });
  });

  app.post('/:regionId/camels', requireDevice(regions), async (c) => {
    const regionId = c.req.param('regionId');
    const input = CamelSightingInputSchema.safeParse(await c.req.json().catch(() => null));
    if (!input.success) return c.json({ error: 'invalid_body', issues: input.error.issues }, 400);
    const s = input.data;
    const tester = c.get('audience') === 'testers';
    if (!tester && !pointInArea(s.location, regions.view(regionId)!.boundary)) return c.json({ error: 'outside_region' }, 422);

    const t = schema.camelSightings;
    const deviceId = c.get('deviceId');
    const now = Date.now();
    // The phone's time counts, however late it arrives. Only a clock that runs ahead is corrected.
    const seen = Math.min(new Date(s.seenAt).getTime(), now);
    const id = `s-${s.clientId}`;
    // The same phone at the same place again is most likely the same camels. Checked by when they were
    // seen, so sightings saved offline are treated alike; for testers too, or they could not try it out.
    const wait = camelWaitMinutes(admin.settings);
    if (wait > 0) {
      const around = between(t.seenAt, new Date(seen - wait * 60_000).toISOString(), new Date(seen + wait * 60_000).toISOString());
      const mine = await db.select({ lng: t.lng, lat: t.lat, seenAt: t.seenAt }).from(t).where(and(eq(t.deviceId, deviceId), around, sql`${t.id} <> ${id}`)).all();
      if (recentSameCamels(mine.map((m) => ({ location: [m.lng, m.lat], seenAt: m.seenAt })), s.location, seen, wait)) return c.json({ stored: false, reason: 'too_soon' } satisfies CamelSightingResponse);
    }
    if (!tester) {
      const day = between(t.seenAt, new Date(seen - DAY_MS).toISOString(), new Date(seen).toISOString());
      const earlier = await db.select({ n: sql<number>`count(*)` }).from(t).where(and(eq(t.deviceId, deviceId), eq(t.tester, false), day, sql`${t.id} <> ${id}`)).get();
      if ((earlier?.n ?? 0) >= CAMEL_DAILY_CAP) return c.json({ stored: false, reason: 'daily_cap' } satisfies CamelSightingResponse);
    }
    // Sent twice (the answer got lost): stored once.
    await db
      .insert(t)
      .values({ id, regionId, herd: s.herd, nearLitter: s.nearLitter, lng: s.location[0], lat: s.location[1], accuracy: s.accuracy, deviceId, seenAt: new Date(seen).toISOString(), receivedAt: new Date(now).toISOString(), tester })
      .onConflictDoNothing()
      .run();
    return c.json({ stored: true } satisfies CamelSightingResponse, 201);
  });

  return app;
}
