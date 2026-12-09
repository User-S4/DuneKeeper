import { createMiddleware } from 'hono/factory';
import type { VisionProvider } from '@app/vlm';
import type { AppConfig } from './config';
import type { Db } from './db';
import type { RegionRegistry } from './regions/registry';
import type { VerificationRunner } from './verification/runner';

export interface AppDeps {
  config: AppConfig;
  db: Db;
  regions: RegionRegistry;
  vision: VisionProvider;
  runner: VerificationRunner;
}

export type AppEnv = {
  Variables: { deviceId: string };
};

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function isDeviceId(v: string | undefined): v is string {
  return !!v && UUID_RE.test(v);
}

/** Per-route guard: requires a valid device id header and an existing region in the path. */
export function requireDevice(regions: RegionRegistry) {
  return createMiddleware<AppEnv>(async (c, next) => {
    const deviceId = c.req.header('x-device-id');
    if (!isDeviceId(deviceId)) return c.json({ error: 'missing_device_id' }, 400);
    const regionId = c.req.param('regionId');
    if (!regionId || !regions.view(regionId)) return c.json({ error: 'region_not_found' }, 404);
    c.set('deviceId', deviceId);
    await next();
  });
}
