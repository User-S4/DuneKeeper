import type { Context } from 'hono';
import { createMiddleware } from 'hono/factory';
import type { RegionRegistry } from './regions/registry';
import type { PipelineDeps } from './verification/pipeline';

export type AppEnv = {
  Variables: { deviceId: string };
};

/**
 * Keep work running after the response is sent (e.g. analysing an uploaded photo).
 * On Cloudflare this is `waitUntil`; locally the promise simply runs on (and is tracked for tests).
 */
export type Defer = (c: Context<AppEnv>, task: Promise<unknown>) => void;

export interface AppDeps extends PipelineDeps {
  defer: Defer;
}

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
