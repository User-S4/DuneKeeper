import { z } from 'zod';
import { ModelChoiceSchema, SCENE_MODES, type ModelChoice, type SceneMode } from './dev';
import { bboxOfArea, circlePolygon, type AreaGeometry, type LngLat } from './geo';
import { POI_TYPES, REWARD_KINDS, RegionRulesSchema, type LocalizedText, type RegionRules, type Reward } from './region';
import type { ProfileSettings } from './profiles';

/*
 * Everything the dashboard can change without a new deployment: service areas, their points and
 * refill codes, rewards, and the app settings. Stored in the database; the server reloads it
 * every few seconds (see apps/api/src/admin/store.ts).
 */

const LngLatSchema = z.tuple([z.number().min(-180).max(180), z.number().min(-90).max(90)]);

/** English is required; an empty Arabic text is dropped, so the app falls back to English. */
const NameSchema = (max: number) =>
  z
    .object({ en: z.string().trim().min(1).max(max), ar: z.string().trim().max(max).optional() })
    .transform((v): LocalizedText => (v.ar ? { en: v.en, ar: v.ar } : { en: v.en }));

/* ------------------------------------------------------------------ */
/* Service areas                                                       */
/* ------------------------------------------------------------------ */

export const AREA_MIN_RADIUS_M = 50;
export const AREA_MAX_RADIUS_M = 300_000;

/** How an area was drawn, kept so it can be edited again. The app itself uses the polygon made from it. */
export const AreaShapeSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('circle'), center: LngLatSchema, radiusM: z.number().min(AREA_MIN_RADIUS_M).max(AREA_MAX_RADIUS_M) }),
  z.object({ type: z.literal('polygon'), points: z.array(LngLatSchema).min(3).max(200) }),
]);
export type AreaShape = z.infer<typeof AreaShapeSchema>;

export const AdminRewardSchema = z.object({
  /** Missing for a new reward: the server gives it one. */
  id: z.string().min(1).max(60).optional(),
  kind: z.enum(REWARD_KINDS),
  title: NameSchema(80),
  partner: z.string().trim().max(80).optional(),
  cost: z.object({ bottlesSaved: z.number().int().min(0).max(10_000), cleanCampsites: z.number().int().min(0).max(1_000) }),
  once: z.boolean().optional(),
});
export type AdminRewardInput = z.input<typeof AdminRewardSchema>;

export const AreaInputSchema = z.object({
  name: NameSchema(80),
  /** Off: campers there see "outside any service area". Scans already under way still finish. */
  active: z.boolean(),
  shape: AreaShapeSchema,
  rules: RegionRulesSchema.extend({
    campsiteGeofenceMeters: z.number().min(20).max(5_000),
    refillGeofenceMeters: z.number().min(10).max(5_000),
    refillCooldownMinutes: z.number().min(0).max(24 * 60),
    dailyRefillCap: z.number().int().min(1).max(1_000),
  }),
  rewards: z.array(AdminRewardSchema).max(40),
  /** Move everything recorded in the temporary test areas inside this one into it. Not stored. */
  includeTestAreas: z.boolean().optional(),
});
export type AreaInput = z.input<typeof AreaInputSchema>;

export function areaBoundary(shape: AreaShape): AreaGeometry {
  if (shape.type === 'circle') return circlePolygon(shape.center, shape.radiusM);
  return { type: 'Polygon', coordinates: [[...shape.points, shape.points[0] as LngLat]] };
}

/** Map centre and zoom that show the whole area on a phone. */
export function areaCamera(boundary: AreaGeometry): { center: LngLat; zoom: number } {
  const [w, s, e, n] = bboxOfArea(boundary);
  const center: LngLat = [(w + e) / 2, (s + n) / 2];
  const span = Math.max(e - w, (n - s) / Math.max(0.1, Math.cos((center[1] * Math.PI) / 180)), 0.0005);
  return { center, zoom: Math.round(Math.min(16, Math.max(3, Math.log2(230 / span))) * 10) / 10 };
}

/* ------------------------------------------------------------------ */
/* Points and refill codes                                             */
/* ------------------------------------------------------------------ */

export const MAX_CODE_LENGTH = 300;

/**
 * A code that logs a refill at a station.
 * - `qr`: printed by the dashboard as a link to the app
 * - `number`: the short number printed under it, for typing
 * - `extra`: any other code to accept, e.g. one already printed on a dispenser
 */
export const CODE_KINDS = ['qr', 'number', 'extra'] as const;
export const StationCodeSchema = z
  .object({ kind: z.enum(CODE_KINDS), code: z.string().trim().min(1).max(MAX_CODE_LENGTH), enabled: z.boolean() })
  .superRefine((c, ctx) => {
    if (c.kind === 'number' && !/^\d{3,6}$/.test(c.code)) ctx.addIssue({ code: 'custom', message: 'number_format' });
    if (c.kind === 'qr' && !/^[\w~.-]{4,120}$/.test(c.code)) ctx.addIssue({ code: 'custom', message: 'qr_format' });
  });
export type StationCode = z.infer<typeof StationCodeSchema>;

export const AdminPointInputSchema = z.object({
  type: z.enum(POI_TYPES),
  name: NameSchema(80),
  /** Anywhere: an admin does not have to be there, and the point may even lie outside the area. */
  location: LngLatSchema,
  operator: z.string().trim().max(80).optional(),
  active: z.boolean(),
  /** Refill stations only. A missing QR code or number is generated. */
  codes: z.array(StationCodeSchema).max(20).optional(),
});
export type AdminPointInput = z.input<typeof AdminPointInputSchema>;

export interface AdminPoint {
  id: string;
  regionId: string;
  type: (typeof POI_TYPES)[number];
  name: LocalizedText;
  location: LngLat;
  operator?: string;
  active: boolean;
  /** Added in dev mode: campers don't see it until it is made official. */
  tester?: boolean;
  codes: StationCode[];
}

export const PointImportSchema = z.object({ points: z.array(AdminPointInputSchema).min(1).max(100) });

/* ------------------------------------------------------------------ */
/* App settings                                                        */
/* ------------------------------------------------------------------ */

const num = (min: number, max: number) => z.number().min(min).max(max);

/** Every setting is optional: a missing one uses the server's built-in default. */
export const AdminSettingsSchema = z.object({
  /** Main AI model. */
  primary: ModelChoiceSchema.optional(),
  /** Backup AI model; null = none. */
  backup: ModelChoiceSchema.nullable().optional(),
  /** Which ground counts as a campsite. */
  scene: z.enum(SCENE_MODES).optional(),
  /** Added to the end of the AI instructions. */
  extraInstructions: z.string().trim().max(1000).optional(),
  verification: z
    .object({
      minCheckinAgeMinutes: num(0, 24 * 60),
      maxSubmissionsPerDay: num(1, 1000).int(),
      minFrameAgreement: num(0.5, 1),
      maxSyncDelayHours: num(1, 24 * 14),
      /** Photos waiting for staff review are deleted after this long: 7 days at most. */
      reviewFrameRetentionHours: num(1, 7 * 24),
    })
    .partial()
    .optional(),
  guidedScan: z
    .object({
      stepDeg: z.union([z.literal(45), z.literal(30), z.literal(20), z.literal(15)]),
      minFrames: num(4, 24).int(),
      targetPitchDeg: num(-60, -5),
      rateAmberMax: num(36, 120),
      maxDurationSec: num(20, 180),
    })
    .partial()
    .optional(),
  /** Campers may add points themselves. Their refill points never log refills on a live server. */
  visitorsAddPoints: z.boolean().optional(),
  /** Rewards can be redeemed for real (otherwise they are marked as tests). */
  rewardsAreReal: z.boolean().optional(),
  /** Test servers only: outside every service area, production preview works in a temporary test area too (dev mode always does). */
  testAreas: z.boolean().optional(),
  /** How many days a camel sighting stays on the map. */
  camelDays: num(1, 90).int().optional(),
  /** Minutes before one phone may report camels at the same place again. */
  camelWaitMinutes: num(0, 24 * 60).int().optional(),
  /** A message shown at the top of the app. */
  announcement: NameSchema(200).optional(),
});
export type AdminSettings = z.infer<typeof AdminSettingsSchema>;
export type AdminSettingsInput = z.input<typeof AdminSettingsSchema>;

/** The part of the settings every phone receives (no AI configuration). */
export type PublicSettings = Pick<AdminSettings, 'verification' | 'guidedScan' | 'visitorsAddPoints' | 'rewardsAreReal' | 'camelDays' | 'camelWaitMinutes' | 'announcement'>;

export function publicSettings(s: AdminSettings): PublicSettings {
  const { verification, guidedScan, visitorsAddPoints, rewardsAreReal, camelDays, camelWaitMinutes, announcement } = s;
  return { verification, guidedScan, visitorsAddPoints, rewardsAreReal, camelDays, camelWaitMinutes, announcement };
}

/* ------------------------------------------------------------------ */
/* Dashboard replies                                                   */
/* ------------------------------------------------------------------ */

export interface AdminArea {
  id: string;
  /** `admin`: editable. `built_in`: shipped with the app. `test`: temporary area of a test server that has data. */
  source: 'admin' | 'built_in' | 'test';
  name: LocalizedText;
  active: boolean;
  boundary: AreaGeometry;
  center: LngLat;
  zoom: number;
  rules: RegionRules;
  rewards: Reward[];
  shape?: AreaShape;
  /** Scans waiting for staff. */
  toReview: number;
}

export interface AdminState {
  areas: AdminArea[];
  settings: AdminSettings;
  /** What campers get where a setting is not changed (on a test server: production preview). */
  defaults: { profile: ProfileSettings; primary: ModelChoice; backup: ModelChoice | null; scene: SceneMode };
  models: Array<{ provider: ModelChoice['provider']; models: string[] }>;
  /** This server can offer temporary test areas (never in production). */
  testAreasAvailable: boolean;
  testAreasOn: boolean;
  /** False when no staff token is set, or for a guest: the dashboard is then read-only. */
  canEdit: boolean;
  /** Signed in with the guest password. */
  viewOnly?: boolean;
}
