import { z } from 'zod';
import type { AdminSettings, PublicSettings } from './admin';
import { PROFILES, type ProfileSettings } from './profiles';
import { VISION_PROVIDER_IDS } from './vision';

/**
 * Dev mode: on a test deployment (any profile but production) the app can run as
 *   - "preview": exactly what campers get in production (production thresholds, no debug tools). The default.
 *   - "dev":     the field profile with every setting adjustable on the phone. Needs the DEV_TOKEN password.
 * The chosen settings travel with each request (header) and with each scan (stored with it), so a
 * scan is always judged by the settings it was taken with. A production server ignores them all.
 */
export const APP_MODES = ['dev', 'preview'] as const;
export type AppMode = (typeof APP_MODES)[number];

/** Which ground counts as a site the AI may judge. */
export const SCENE_MODES = ['desert', 'outdoor', 'any'] as const;
export type SceneMode = (typeof SCENE_MODES)[number];

/** Models offered in dev mode, per provider (the server lists only providers that have a key). */
export const DEV_MODELS: Record<(typeof VISION_PROVIDER_IDS)[number], string[]> = {
  gemini: ['gemini-3.5-flash-lite', 'gemini-3.5-flash'],
  anthropic: ['claude-haiku-5-5', 'claude-sonnet-5-5', 'claude-opus-5-5'],
  openai: [],
  mock: ['mock-v1'],
};

export const ModelChoiceSchema = z.object({ provider: z.enum(VISION_PROVIDER_IDS), model: z.string().min(1).max(80) });
export type ModelChoice = z.infer<typeof ModelChoiceSchema>;

const num = (min: number, max: number) => z.number().min(min).max(max);

export const DevSettingsSchema = z.object({
  mode: z.enum(APP_MODES),
  /** Main AI model; missing = the server's default. */
  primary: ModelChoiceSchema.optional(),
  /** Backup AI model; null = none, missing = the server's default. */
  backup: ModelChoiceSchema.nullable().optional(),
  scene: z.enum(SCENE_MODES).optional(),
  /** Added to the end of the AI instructions. */
  extraInstructions: z.string().max(1000).optional(),
  location: z.enum(['device', 'simulated']).optional(),
  camera: z.enum(['device', 'simulated']).optional(),
  /** Off: the campsite-distance and region-boundary checks are skipped (e.g. testing at a desk). */
  locationChecks: z.boolean().optional(),
  /** Refills and status reports work from anywhere, at any station (on unless turned off). */
  anywhere: z.boolean().optional(),
  /** The wait between refills and the daily cap apply (off unless turned on). */
  refillLimits: z.boolean().optional(),
  /** Blur people on the phone before upload (on unless turned off). */
  blurPeople: z.boolean().optional(),
  verification: z
    .object({
      minCheckinAgeMinutes: num(0, 24 * 60),
      maxSubmissionsPerDay: num(1, 1000),
      minFrameAgreement: num(0.5, 1),
      minFrames: num(1, 36),
      minHeadingCoverageDeg: num(0, 360),
    })
    .partial()
    .optional(),
  guidedScan: z
    .object({
      stepDeg: num(15, 90),
      targetPitchDeg: num(-60, 0),
      rateGreenMax: num(10, 120),
      rateAmberMax: num(15, 180),
      maxDurationSec: num(20, 300),
      minFrames: num(1, 24),
    })
    .partial()
    .optional(),
});
export type DevSettings = z.infer<typeof DevSettingsSchema>;

// Available in browsers, Node and Workers; declared here because this package is built without DOM types.
declare const btoa: (s: string) => string;
declare const atob: (s: string) => string;
declare const TextEncoder: { new (): { encode(s: string): Uint8Array } };
declare const TextDecoder: { new (): { decode(b: Uint8Array): string } };

/** Header carrying the dev settings on every request (base64 of the JSON, so any text is safe in a header). */
export const DEV_SETTINGS_HEADER = 'x-dev-settings';
/** Header carrying the dev mode password (DEV_TOKEN). */
export const DEV_TOKEN_HEADER = 'x-dev-token';

/** How dev mode is protected: by a password, not at all (simulator), or switched off until a password is set. */
export type DevLock = 'password' | 'open' | 'unset';

export function encodeDevSettings(s: DevSettings): string {
  const bytes = new TextEncoder().encode(JSON.stringify(s));
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin);
}

export function decodeDevSettings(v: string | null | undefined): DevSettings | null {
  if (!v || v.length > 8000) return null;
  try {
    const bin = atob(v);
    const json = new TextDecoder().decode(Uint8Array.from(bin, (ch: string) => ch.charCodeAt(0)));
    const parsed = DevSettingsSchema.safeParse(JSON.parse(json));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

/** Whether a server running this profile accepts dev settings at all. */
export function devAllowed(serverProfile: ProfileSettings): boolean {
  return serverProfile.id !== 'production';
}

/** Drops keys set to undefined, so a cleared setting falls back to the default instead of erasing it. */
function defined<T extends object>(o: T | undefined): Partial<T> {
  return Object.fromEntries(Object.entries(o ?? {}).filter(([, v]) => v !== undefined)) as Partial<T>;
}

/** Keep settings that depend on each other consistent, whoever changed them. */
function consistent(p: ProfileSettings): ProfileSettings {
  const g = p.guidedScan;
  return {
    ...p,
    // With fewer photos per turn, asking for more than there are would make every scan fail.
    guidedScan: { ...g, minFrames: Math.min(g.minFrames, Math.floor(360 / g.stepDeg)), rateGreenMax: Math.min(g.rateGreenMax, g.rateAmberMax) },
    verification: { ...p.verification, maxCaptureDurationSec: Math.max(p.verification.maxCaptureDurationSec, g.maxDurationSec + 30) },
  };
}

/** A profile with the dashboard's settings on top. */
export function applyAdminSettings(p: ProfileSettings, a: PublicSettings | null | undefined): ProfileSettings {
  if (!a) return p;
  return consistent({
    ...p,
    allowCommunityPoiCreation: a.visitorsAddPoints ?? p.allowCommunityPoiCreation,
    rewardsAreReal: a.rewardsAreReal ?? p.rewardsAreReal,
    verification: { ...p.verification, ...defined(a.verification) },
    guidedScan: { ...p.guidedScan, ...defined(a.guidedScan) },
  });
}

/**
 * The profile a request or scan is judged by. `server` already includes the dashboard's settings.
 * Preview takes production's rules, with those same dashboard settings on top; dev takes the
 * server's profile with the chosen overrides. Region rules (which packs, the fallback) always stay
 * the server's.
 */
export function effectiveProfile(server: ProfileSettings, s: DevSettings | null | undefined, admin?: PublicSettings | null): ProfileSettings {
  if (!s || !devAllowed(server)) return server;
  if (s.mode === 'preview') {
    const prod = applyAdminSettings(PROFILES.production, admin);
    return {
      ...server,
      // Real GPS on every test server; a `sim` server keeps its simulated position, so the demo area works from any desk.
      location: server.location,
      camera: 'device',
      allowMockVision: server.allowMockVision,
      allowCommunityPoiCreation: prod.allowCommunityPoiCreation,
      rewardsAreReal: prod.rewardsAreReal,
      debugPanel: false,
      verification: { ...prod.verification },
      guidedScan: { ...prod.guidedScan },
    };
  }
  return consistent({
    ...server,
    location: s.location ?? server.location,
    camera: s.camera ?? server.camera,
    debugPanel: true,
    // Testers can always add points. Their refills can come from anywhere, so what they earn is never real.
    allowCommunityPoiCreation: true,
    rewardsAreReal: false,
    verification: { ...server.verification, ...defined(s.verification) },
    guidedScan: { ...server.guidedScan, ...defined(s.guidedScan) },
  });
}

/** Scene setting for a scan: dev mode's choice, else the dashboard's, else desert. */
export function sceneOf(s: DevSettings | null | undefined, admin?: AdminSettings | null): SceneMode {
  return (s?.mode === 'dev' ? s.scene : undefined) ?? admin?.scene ?? 'desert';
}

/** Whether the location checks run for a scan. */
export function locationChecksOn(s: DevSettings | null | undefined): boolean {
  return s?.mode === 'dev' ? s.locationChecks !== false : true;
}

/** Dev mode logs refills and sends status reports without being at the point, unless told otherwise. */
export function anywhereOn(s: DevSettings | null | undefined): boolean {
  return s?.mode === 'dev' && (s.anywhere !== false || s.locationChecks === false);
}

/** Whether the wait between refills and the daily cap apply. */
export function refillLimitsOn(s: DevSettings | null | undefined): boolean {
  return s?.mode !== 'dev' || s.refillLimits === true;
}

/** Options a test server offers dev mode. */
export interface DevOptions {
  providers: Array<{ id: (typeof VISION_PROVIDER_IDS)[number]; models: string[] }>;
  defaults: { primary: ModelChoice; backup: ModelChoice | null };
  /** The full AI instructions for each scene, to show in the app. */
  instructions: Record<SceneMode, string>;
}
