import type { Context } from 'hono';
import { createMiddleware } from 'hono/factory';
import { DEV_MODELS, DEV_SETTINGS_HEADER, DEV_TOKEN_HEADER, decodeDevSettings, devAllowed, effectiveProfile, guestDevSettings, type DevLock, type DevSettings, type ModelChoice, type ProfileSettings } from '@app/shared';
import type { AdminStore } from './admin/store';
import type { AppConfig } from './config';
import type { RegionRegistry } from './regions/registry';
import { safeEqual } from './secrets';
import type { PipelineDeps } from './verification/pipeline';
import type { VisionPool } from './vision-setup';

export type AppEnv = {
  Variables: {
    deviceId: string;
    /** Dev-mode settings sent with the request (always null on a production server). */
    dev: DevSettings | null;
    /** The request may use dev mode: it carries the password, or this server needs none. */
    devUnlocked: boolean;
    /** The request carries the guest password: it may look at everything but change nothing for others. */
    guest: boolean;
    /** Whose view of the points to use: a tester in dev mode, or a camper (production preview included). */
    audience: 'campers' | 'testers';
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
  /** Areas, points and settings managed in the dashboard. */
  admin: AdminStore;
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

export function devLock(config: AppConfig): DevLock {
  if (config.profile.id === 'sim') return 'open';
  return config.devToken || config.guestToken ? 'password' : 'unset';
}

/** The AI model guests get: Gemini, which has a free plan, or the mock one on a server without a Gemini key. */
export const guestModel = (config: AppConfig): ModelChoice =>
  config.vision.apiKeys.gemini ? { provider: 'gemini', model: config.vision.models.gemini ?? DEV_MODELS.gemini[0]! } : { provider: 'mock', model: DEV_MODELS.mock[0]! };

/** Whether a password someone sent is the guest one. */
export const isGuest = (config: AppConfig, token: string): boolean => !!config.guestToken && safeEqual(token, config.guestToken);

/**
 * The dev settings a request or scan may use: none on a production server; without the dev mode
 * password, always production preview; with the guest password, nothing that costs money.
 */
export function allowedDev(config: AppConfig, access: { unlocked: boolean; guest: boolean }, s: DevSettings | null): DevSettings | null {
  if (!devAllowed(config.profile)) return null;
  if (!access.unlocked) return { mode: 'preview' };
  return access.guest && s ? guestDevSettings(s, guestModel(config)) : s;
}

/**
 * Loads the dashboard's latest areas and settings, reads the dev-mode settings and password headers
 * (ignored on a production server) and sets the request's profile from both.
 */
export function requestSettings(config: AppConfig, admin: AdminStore) {
  return createMiddleware<AppEnv>(async (c, next) => {
    await admin.refresh();
    const server = admin.profile;
    const token = c.req.header(DEV_TOKEN_HEADER) ?? '';
    const guest = isGuest(config, token);
    const unlocked = guest || devLock(config) === 'open' || (!!config.devToken && safeEqual(token, config.devToken));
    const dev = allowedDev(config, { unlocked, guest }, decodeDevSettings(c.req.header(DEV_SETTINGS_HEADER)));
    c.set('devUnlocked', unlocked);
    c.set('guest', guest);
    c.set('dev', dev);
    c.set('audience', devAllowed(server) && (dev ? dev.mode === 'dev' : unlocked) ? 'testers' : 'campers');
    c.set('profile', effectiveProfile(server, dev, admin.settings));
    await next();
  });
}
