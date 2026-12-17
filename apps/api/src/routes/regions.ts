import { Hono } from 'hono';
import {
  CommunityPoiInputSchema,
  PoiStatusReportSchema,
  haversineMeters,
  pointInArea,
  type LngLat,
  anywhereOn,
  camelDays,
  camelsSince,
} from '@app/shared';
import { changes, schema } from '../db';
import { publicCamels } from '../regions/camels';
import { listPois as listPoisFor } from '../regions/pois';
import type { Audience } from '../regions/registry';
import { isDeviceId, type AppDeps, type AppEnv } from '../context';

/** With a real location (and location checks on), a status report must come from near the point it describes. */
const REPORT_MAX_DISTANCE_M = 1_000;

function parseLngLat(lat: string | undefined, lng: string | undefined): LngLat | null {
  if (lat === undefined || lng === undefined) return null;
  const la = Number(lat);
  const ln = Number(lng);
  if (!Number.isFinite(la) || !Number.isFinite(ln) || Math.abs(la) > 90 || Math.abs(ln) > 180) return null;
  return [ln, la];
}

export function regionRoutes({ db, regions, admin }: AppDeps) {
  const app = new Hono<AppEnv>();

  const listPois = (regionId: string, audience: Audience) => listPoisFor(db, regions, regionId, audience);

  app.get('/resolve', (c) => {
    const pt = parseLngLat(c.req.query('lat'), c.req.query('lng'));
    return c.json(regions.resolve(pt, c.get('dev')?.mode === 'dev'));
  });

  /** Every area with its points and camel sightings, saved on the phone so the app works where there is no signal. */
  app.get('/offline', async (c) => {
    const audience = c.get('audience');
    const since = camelsSince(camelDays(admin.settings));
    const areas = await Promise.all(regions.offlineAreas().map(async (region) => ({ region, pois: await listPois(region.id, audience), camels: await publicCamels(db, region, audience, since) })));
    return c.json({ areas });
  });

  app.get('/:regionId', (c) => {
    const region = regions.view(c.req.param('regionId'));
    return region ? c.json(region) : c.json({ error: 'region_not_found' }, 404);
  });

  app.get('/:regionId/pois', async (c) => {
    const regionId = c.req.param('regionId');
    if (!regions.view(regionId)) return c.json({ error: 'region_not_found' }, 404);
    return c.json({ pois: await listPois(regionId, c.get('audience')) });
  });

  app.post('/:regionId/pois', async (c) => {
    if (!c.get('profile').allowCommunityPoiCreation) return c.json({ error: 'not_allowed_in_profile' }, 403);
    const regionId = c.req.param('regionId');
    const region = regions.view(regionId);
    if (!region) return c.json({ error: 'region_not_found' }, 404);
    const deviceId = c.req.header('x-device-id');
    if (!isDeviceId(deviceId)) return c.json({ error: 'missing_device_id' }, 400);

    const input = CommunityPoiInputSchema.safeParse(await c.req.json().catch(() => null));
    if (!input.success) return c.json({ error: 'invalid_body', issues: input.error.issues }, 400);
    // Dev mode may place points anywhere; campers only inside the area they are in.
    if (c.get('dev')?.mode !== 'dev' && !pointInArea(input.data.location, region.boundary)) return c.json({ error: 'outside_region' }, 422);

    const id = `c-${input.data.clientId}`;
    await db
      .insert(schema.communityPois)
      .values({
        id,
        regionId,
        type: input.data.type,
        name: input.data.name,
        lng: input.data.location[0],
        lat: input.data.location[1],
        deviceId,
        createdAt: input.data.createdAt,
        tester: c.get('audience') === 'testers',
      })
      .onConflictDoNothing()
      .run();
    return c.json({ id }, 201);
  });

  app.post('/:regionId/reports', async (c) => {
    const regionId = c.req.param('regionId');
    if (!regions.view(regionId)) return c.json({ error: 'region_not_found' }, 404);
    const deviceId = c.req.header('x-device-id');
    if (!isDeviceId(deviceId)) return c.json({ error: 'missing_device_id' }, 400);

    const input = PoiStatusReportSchema.safeParse(await c.req.json().catch(() => null));
    if (!input.success) return c.json({ error: 'invalid_body', issues: input.error.issues }, 400);
    const r = input.data;

    const poi = (await listPois(regionId, c.get('audience'))).find((p) => p.id === r.poiId);
    if (!poi) return c.json({ error: 'poi_not_found' }, 404);
    if (new Date(r.reportedAt).getTime() > Date.now() + 5 * 60_000) return c.json({ error: 'reported_in_future' }, 422);
    if (c.get('profile').location !== 'simulated' && !anywhereOn(c.get('dev'))) {
      if (!r.location) return c.json({ error: 'location_required' }, 422);
      if (haversineMeters(r.location, poi.location) > REPORT_MAX_DISTANCE_M) return c.json({ error: 'too_far_from_point' }, 422);
    }

    const result = await db
      .insert(schema.poiReports)
      .values({
        clientId: r.clientId,
        regionId,
        poiId: r.poiId,
        water: r.water,
        temperature: r.temperature,
        queue: r.queue,
        binFill: r.binFill,
        lng: r.location?.[0],
        lat: r.location?.[1],
        deviceId,
        reportedAt: r.reportedAt,
        receivedAt: new Date().toISOString(),
        tester: c.get('audience') === 'testers',
      })
      .onConflictDoNothing()
      .run();
    const stored = changes(result) > 0;
    return c.json({ stored, duplicate: !stored }, stored ? 201 : 200);
  });

  return app;
}

