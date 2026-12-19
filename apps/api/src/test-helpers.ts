import { randomBytes } from 'node:crypto';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DEV_TOKEN_HEADER, PROFILES, type ProfileId, type ProfileSettings, type SimScenario } from '@app/shared';
import { MockVisionProvider, type VisionProvider } from '@app/vlm';
import { AdminStore } from './admin/store';
import { createApp } from './app';
import { VisionPool } from './vision-setup';
import type { AppConfig } from './config';
import type { Db } from './db';
import { openDb } from './db/node';
import { REPO_ROOT } from './node-env';
import { loadRegionDirs } from './regions/load-dirs';
import { RegionRegistry } from './regions/registry';
import { sweep } from './verification/pipeline';

export const DEVICE = '3f2b8c1e-4d5a-4b6c-8d7e-9f0a1b2c3d4e';
export const DEVICE_2 = '9a8b7c6d-5e4f-4a3b-9c2d-1e0f9a8b7c6d';
/** Requests from the helpers below carry this, so they may use dev mode. Pass `{ [DEV_TOKEN_HEADER]: '' }` for a camper's phone. */
export const DEV_TOKEN = 'test-dev-password';
export const DEMO_CENTER: [number, number] = [53.7, 23.47];
export const REFILL_A: [number, number] = [53.69159, 23.483];
/** A point this many metres east of the demo area's centre. */
export const eastOfCenter = (metres: number): [number, number] => [DEMO_CENTER[0] + metres / (111_195 * Math.cos((DEMO_CENTER[1] * Math.PI) / 180)), DEMO_CENTER[1]];

/** A throwaway private "live" pack for profile filtering tests. */
export function makePrivatePackDir(): string {
  const tmp = mkdtempSync(join(tmpdir(), 'regions-'));
  const privDir = join(tmp, 'regions.private');
  mkdirSync(join(privDir, 'test-live'), { recursive: true });
  writeFileSync(
    join(privDir, 'test-live', 'region.json'),
    JSON.stringify({
      id: 'test-live',
      kind: 'live',
      name: { en: 'Test live' },
      center: [10, 10],
      boundary: { type: 'Polygon', coordinates: [[[9.9, 9.9], [10.1, 9.9], [10.1, 10.1], [9.9, 10.1], [9.9, 9.9]]] },
      pois: [{ id: 'r1', type: 'refill_station', name: { en: 'R1' }, location: [10, 10], qrToken: 'secret' }],
      rewards: [{ id: 'v1', kind: 'voucher', title: { en: 'Voucher' }, cost: { bottlesSaved: 1, cleanCampsites: 0 } }],
    }),
  );
  return privDir;
}

export function makeTestApp(
  profileId: ProfileId,
  opts: { privDir?: string; vision?: VisionProvider; staffToken?: string; devToken?: string; guestToken?: string; geminiKey?: string; profileOverride?: Partial<ProfileSettings>; db?: Db } = {},
) {
  const profile = { ...PROFILES[profileId], ...opts.profileOverride };
  const config: AppConfig = {
    profile,
    port: 0,
    dbPath: ':memory:',
    regionDirs: [join(REPO_ROOT, 'regions'), ...(opts.privDir ? [opts.privDir] : [])],
    vision: { provider: 'mock', apiKeys: opts.geminiKey ? { gemini: opts.geminiKey } : {}, models: {} },
    corsOrigins: '*',
    staffToken: opts.staffToken,
    devToken: 'devToken' in opts ? opts.devToken : DEV_TOKEN,
    guestToken: opts.guestToken,
  };
  const regions = new RegionRegistry(profile, () => {});
  loadRegionDirs(regions, config.regionDirs, REPO_ROOT);
  const db = opts.db ?? openDb(':memory:');
  const vision = opts.vision ?? new MockVisionProvider({ latencyMs: 0, honourHints: profileId === 'sim' });
  const pool = new VisionPool(config, vision);
  const admin = new AdminStore(db, regions, profile);
  const deps = { config, db, regions, vision, admin, visionFor: (s: Parameters<VisionPool['forSettings']>[0]) => pool.forSettings(s, admin.settings) };
  // Background work (photo analysis) is tracked so tests can wait for it.
  const pending = new Set<Promise<unknown>>();
  const app = createApp({
    ...deps,
    pool,
    defer: (_c, task) => {
      const p = task.catch(() => {}).finally(() => pending.delete(p));
      pending.add(p);
    },
  });
  /** Resolves when no background work is left. */
  const idle = async () => {
    while (pending.size) await Promise.all([...pending]);
  };
  /** One run of the every-minute housekeeping, as if `minutesLater` had passed. */
  const runSweep = (minutesLater = 0) => sweep(deps, Date.now() + minutesLater * 60_000);
  return { app, db, regions, config, idle, runSweep };
}

export type TestApp = ReturnType<typeof makeTestApp>;

export const json = async (res: Response) => (await res.json()) as any;

export function post(t: TestApp, path: string, body: unknown, device = DEVICE, headers: Record<string, string> = {}) {
  return t.app.request(path, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-device-id': device, [DEV_TOKEN_HEADER]: DEV_TOKEN, ...headers },
    body: JSON.stringify(body),
  });
}

export function get(t: TestApp, path: string, device = DEVICE, headers: Record<string, string> = {}) {
  return t.app.request(path, { headers: { 'x-device-id': device, [DEV_TOKEN_HEADER]: DEV_TOKEN, ...headers } });
}

/** Random bytes standing in for a JPEG; size passes the frame-size rule and every frame hashes differently. */
export function fakeFrameBase64(bytes = 6000): string {
  return randomBytes(bytes).toString('base64');
}

export function makeSubmission(
  checkinClientId: string,
  opts: { frames?: number; scenario?: SimScenario; location?: [number, number] | null; headings?: Array<number | null>; startOffsetMs?: number } = {},
) {
  const n = opts.frames ?? 5;
  const start = Date.now() - 60_000 + (opts.startOffsetMs ?? 0);
  const headings = opts.headings ?? Array.from({ length: n }, (_, i) => (i * 360) / n);
  return {
    clientId: crypto.randomUUID(),
    checkinClientId,
    startedAt: new Date(start).toISOString(),
    finishedAt: new Date(start + n * 4000).toISOString(),
    cameraSource: 'simulated' as const,
    frames: Array.from({ length: n }, (_, i) => ({
      imageBase64: fakeFrameBase64(),
      mimeType: 'image/jpeg' as const,
      capturedAt: new Date(start + i * 4000 + 1000).toISOString(),
      heading: headings[i] ?? null,
      location: opts.location === undefined ? DEMO_CENTER : opts.location,
      accuracy: 5,
      simScenario: opts.scenario,
    })),
  };
}

export async function checkIn(t: TestApp, region = 'demo-dunes', location: [number, number] = DEMO_CENTER, at = new Date(Date.now() - 2 * 3_600_000), device = DEVICE) {
  const clientId = crypto.randomUUID();
  const res = await post(t, `/api/regions/${region}/checkins`, { clientId, location, accuracy: 5, checkedInAt: at.toISOString() }, device);
  if (res.status >= 300) throw new Error(`check-in failed: ${res.status} ${await res.text()}`);
  return clientId;
}
