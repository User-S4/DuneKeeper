import { z } from 'zod';

/** Text with a required English value and any number of other locales (e.g. `ar`). */
export const LocalizedTextSchema = z.object({ en: z.string().min(1) }).catchall(z.string());
export type LocalizedText = z.infer<typeof LocalizedTextSchema>;

const LngLatSchema = z.tuple([z.number().min(-180).max(180), z.number().min(-90).max(90)]);

const PolygonSchema = z.object({
  type: z.literal('Polygon'),
  coordinates: z.array(z.array(z.array(z.number()).min(2)).min(4)).min(1),
});
const MultiPolygonSchema = z.object({
  type: z.literal('MultiPolygon'),
  coordinates: z.array(z.array(z.array(z.array(z.number()).min(2)).min(4)).min(1)).min(1),
});
export const AreaGeometrySchema = z.discriminatedUnion('type', [PolygonSchema, MultiPolygonSchema]);

export const POI_TYPES = ['refill_station', 'bin', 'recycling_bin', 'dropoff'] as const;
export type PoiType = (typeof POI_TYPES)[number];

export const PoiSchema = z.object({
  id: z.string().regex(/^[a-z0-9][a-z0-9_-]*$/),
  type: z.enum(POI_TYPES),
  name: LocalizedTextSchema,
  location: LngLatSchema,
  /** Who runs it, e.g. a sponsor or municipality. Free text. */
  operator: z.string().optional(),
  notes: LocalizedTextSchema.optional(),
  /** Refill stations: printed QR token used to log refills at this station. */
  qrToken: z.string().optional(),
});
export type Poi = z.infer<typeof PoiSchema>;

export const RegionRulesSchema = z.object({
  /** How far from the arrival check-in a campsite capture may be. */
  campsiteGeofenceMeters: z.number().positive().default(200),
  /** How close to a refill station the device must be to log a refill. */
  refillGeofenceMeters: z.number().positive().default(75),
  refillCooldownMinutes: z.number().nonnegative().default(30),
  dailyRefillCap: z.number().int().positive().default(8),
});
export type RegionRules = z.infer<typeof RegionRulesSchema>;

export const REWARD_KINDS = ['voucher', 'raffle_entry', 'badge', 'merch'] as const;

export const RewardSchema = z.object({
  id: z.string(),
  kind: z.enum(REWARD_KINDS),
  title: LocalizedTextSchema,
  description: LocalizedTextSchema.optional(),
  partner: z.string().optional(),
  cost: z.object({
    bottlesSaved: z.number().int().nonnegative().default(0),
    cleanCampsites: z.number().int().nonnegative().default(0),
  }),
  /** One per person, unlocked when the totals are reached; nothing is used up. Otherwise each claim spends the cost. */
  once: z.boolean().optional(),
});
export type Reward = z.infer<typeof RewardSchema>;

export const RegionPackSchema = z.object({
  id: z.string().regex(/^[a-z0-9][a-z0-9-]*$/),
  version: z.number().int().positive().default(1),
  /** `demo` packs are synthetic test data; `live` packs describe a real deployment area. */
  kind: z.enum(['demo', 'live']),
  /** Private packs hold real deployment data and must only live in a gitignored directory. */
  private: z.boolean().default(false),
  name: LocalizedTextSchema,
  boundary: AreaGeometrySchema,
  center: LngLatSchema,
  defaultZoom: z.number().min(1).max(20).default(12),
  map: z
    .object({
      styleUrl: z.string().url().optional(),
      /** Path to a PMTiles extract, relative to the pack directory. */
      pmtiles: z.string().optional(),
    })
    .default({}),
  rules: RegionRulesSchema.default(RegionRulesSchema.parse({})),
  pois: z.array(PoiSchema).default([]),
  rewards: z.array(RewardSchema).default([]),
  /**
   * Demo packs only: example camel sightings, shown as if seen `daysAgo` days before now, so they never
   * age off the map. Not stored, and not counted as camper reports.
   */
  camels: z
    .array(
      z.object({
        id: z.string().regex(/^demo-[a-z0-9-]+$/),
        herd: z.enum(['1', '2-5', '6-10', '10+']),
        nearLitter: z.enum(['yes', 'no', 'unsure']).optional(),
        location: LngLatSchema,
        daysAgo: z.number().nonnegative(),
      }),
    )
    .default([]),
});
export type RegionPack = z.infer<typeof RegionPackSchema>;

/** What the client receives: never includes QR tokens or the private flag. */
export interface RegionView {
  id: string;
  kind: 'demo' | 'live' | 'adhoc';
  name: LocalizedText;
  boundary: z.infer<typeof AreaGeometrySchema>;
  center: [number, number];
  defaultZoom: number;
  styleUrl?: string;
  rules: RegionRules;
  rewards: Reward[];
}

export interface PoiView {
  id: string;
  type: PoiType;
  name: LocalizedText;
  location: [number, number];
  operator?: string;
  notes?: LocalizedText;
  source: 'pack' | 'community';
  latestReport?: PoiStatusReport | null;
  /** Demo packs only: the station's QR token, so a scan can be simulated. */
  demoQrToken?: string;
}

export const WATER_LEVELS = ['available', 'low', 'empty'] as const;
export const WATER_TEMPS = ['cold', 'warm'] as const;
export const QUEUE_LENGTHS = ['none', 'short', 'long'] as const;
export const BIN_FILL = ['ok', 'full', 'overflowing'] as const;

/** With a real location (and location checks on), a status report must come from near the point it describes. */
export const REPORT_MAX_DISTANCE_M = 1_000;

/** Crowdsourced status report for a point. Fields apply by type (water for refills, fill for bins). */
export const PoiStatusReportSchema = z.object({
  clientId: z.string().uuid(),
  poiId: z.string(),
  water: z.enum(WATER_LEVELS).optional(),
  temperature: z.enum(WATER_TEMPS).optional(),
  queue: z.enum(QUEUE_LENGTHS).optional(),
  binFill: z.enum(BIN_FILL).optional(),
  reportedAt: z.string().datetime(),
  location: LngLatSchema.optional(),
});
export type PoiStatusReport = z.infer<typeof PoiStatusReportSchema>;

export const CommunityPoiInputSchema = z.object({
  clientId: z.string().uuid(),
  type: z.enum(POI_TYPES),
  name: z.string().min(1).max(80),
  location: LngLatSchema,
  createdAt: z.string().datetime(),
});
export type CommunityPoiInput = z.infer<typeof CommunityPoiInputSchema>;
