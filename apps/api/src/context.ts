import type { Context } from 'hono';
import { createMiddleware } from 'hono/factory';
import { DEV_SETTINGS_HEADER, decodeDevSettings, devAllowed, effectiveProfile, type DevSettings, type ProfileSettings } from '@app/shared';
import type { RegionRegistry } from './regions/registry';
import type { PipelineDeps } from './verification/pipeline';
import type { VisionPool } from './vision-setup';

export type AppEnv = {
  Variables: {
    deviceId: string;
    /** Dev-mode settings sent with the request (always null on a production server). */
    dev: DevSettings | null;
    /** The profile this request is judged by: the server's, adjusted by dev mode. */
    profile: ProfileSettings;
  };
};

/**
 * Keep work running after the response is sent (e.g. analysing an uploaded photo).
 * On Cloudflare this is `waitUntil`; locally the promise simply runs on (and is tracked for tests).
 */
export type Defer = (c: Context<AppEnv>, task: Promise<unknown>) => void;

export interface AppDeps extends PipelineDeps {
  defer: Defer;
  /** Dev mode's model choices (absent in tests that don't need them). */
  pool?: VisionPool;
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

/** Reads the dev-mode settings header (ignored on a production server) and sets the request's profile. */
export function devSettings(serverProfile: ProfileSettings) {
  return createMiddleware<AppEnv>(async (c, next) => {
    const dev = devAllowed(serverProfile) ? decodeDevSettings(c.req.header(DEV_SETTINGS_HEADER)) : null;
    c.set('dev', dev);
    c.set('profile', effectiveProfile(serverProfile, dev));
    await next();
  });
}
