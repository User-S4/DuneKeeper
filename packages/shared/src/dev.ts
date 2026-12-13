import { z } from 'zod';
import { PROFILES, type ProfileSettings } from './profiles';
import { VISION_PROVIDER_IDS } from './vision';

/**
 * Dev mode: on a test deployment (any profile but production) the app can run as
 *   - "dev":     the field profile with every setting adjustable on the phone, or
 *   - "preview": exactly what campers get in production (production thresholds, no debug tools).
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

const ModelChoiceSchema = z.object({ provider: z.enum(VISION_PROVIDER_IDS), model: z.string().min(1).max(80) });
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

/**
 * The profile a request or scan is judged by. Preview takes production's rules; dev takes the
 * server's profile with the chosen overrides. Region rules (which packs, the fallback) always stay
 * the server's.
 */
export function effectiveProfile(server: ProfileSettings, s: DevSettings | null | undefined): ProfileSettings {
  if (!s || !devAllowed(server)) return server;
  if (s.mode === 'preview') {
    const prod = PROFILES.production;
    return {
      ...server,
      location: 'device',
      camera: 'device',
      allowMockVision: server.allowMockVision,
      allowCommunityPoiCreation: false,
      debugPanel: false,
      verification: { ...prod.verification },
      guidedScan: { ...prod.guidedScan },
    };
  }
  return {
    ...server,
    location: s.location ?? server.location,
    camera: s.camera ?? server.camera,
    debugPanel: true,
    verification: { ...server.verification, ...s.verification },
    guidedScan: { ...server.guidedScan, ...s.guidedScan },
  };
}

/** Scene setting for a scan (preview always uses the production setting). */
export function sceneOf(s: DevSettings | null | undefined): SceneMode {
  return s?.mode === 'dev' ? (s.scene ?? 'desert') : 'desert';
}

/** Whether the location checks run for a scan. */
export function locationChecksOn(s: DevSettings | null | undefined): boolean {
  return s?.mode === 'dev' ? s.locationChecks !== false : true;
}

/** Options a test server offers dev mode. */
export interface DevOptions {
  providers: Array<{ id: (typeof VISION_PROVIDER_IDS)[number]; models: string[] }>;
  defaults: { primary: ModelChoice; backup: ModelChoice | null };
  /** The full AI instructions for each scene, to show in the app. */
  instructions: Record<SceneMode, string>;
}
