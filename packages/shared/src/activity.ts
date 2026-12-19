import { z } from 'zod';
import { SIM_SCENARIOS, type FrameAnalysis, type LitterCategory } from './vision';
import { ScanMetaSchema } from './scan';
import { DevSettingsSchema } from './dev';
import type { LocalizedText, Reward } from './region';

const LngLatSchema = z.tuple([z.number().min(-180).max(180), z.number().min(-90).max(90)]);

/* ------------------------------------------------------------------ */
/* Refills                                                             */
/* ------------------------------------------------------------------ */

export const RefillInputSchema = z.object({
  clientId: z.string().uuid(),
  /** What the scanned QR code carries (the station's token, or any other code the station accepts), or a typed number. */
  qrToken: z.string().min(1).max(300),
  scannedAt: z.string().datetime(),
  location: LngLatSchema.optional(),
  accuracy: z.number().nonnegative().optional(),
});
export type RefillInput = z.infer<typeof RefillInputSchema>;

export const REFILL_REJECT_REASONS = [
  'unknown_station',
  'code_off',
  'outside_station_geofence',
  'location_required',
  'cooldown',
  'daily_cap',
  'too_old',
  'in_future',
] as const;
export type RefillRejectReason = (typeof REFILL_REJECT_REASONS)[number];

/* ------------------------------------------------------------------ */
/* Campsite check-in                                                   */
/* ------------------------------------------------------------------ */

export const CheckinInputSchema = z.object({
  clientId: z.string().uuid(),
  location: LngLatSchema,
  accuracy: z.number().nonnegative().optional(),
  checkedInAt: z.string().datetime(),
});
export type CheckinInput = z.infer<typeof CheckinInputSchema>;

/* ------------------------------------------------------------------ */
/* Campsite submission (Leave It Clean)                                */
/* ------------------------------------------------------------------ */

/** Hard cap on one encoded frame. The client downsizes to ~1600 px JPEG, typically 150–600 KB. */
export const MAX_FRAME_BASE64_CHARS = 1_600_000;
/** A guided scan takes one frame every 30° (12); the settings allow up to one every 15°. */
export const MAX_FRAMES = 24;

export const SubmissionFrameSchema = z.object({
  imageBase64: z.string().min(100).max(MAX_FRAME_BASE64_CHARS),
  mimeType: z.enum(['image/jpeg', 'image/webp', 'image/png']),
  capturedAt: z.string().datetime(),
  /** Compass heading, degrees from north. Null when the device has no compass or denied access. */
  heading: z.number().min(0).max(360).nullable(),
  location: LngLatSchema.nullable(),
  accuracy: z.number().nonnegative().nullable(),
  /** Simulated camera only; ignored outside the sim profile. */
  simScenario: z.enum(SIM_SCENARIOS).optional(),
  /** Guided scan: turn from the start of the sweep (gyroscope), degrees. */
  turnDeg: z.number().min(-180).max(1080).nullable().optional(),
  /** Guided scan: camera tilt, degrees. Negative = below the horizon. */
  pitchDeg: z.number().min(-90).max(90).nullable().optional(),
  /** Guided scan: relative sharpness score of the kept image. */
  sharpness: z.number().min(0).nullable().optional(),
  /** Guided scan: taken facing the sun (many blown-out pixels). */
  bright: z.boolean().optional(),
  /** Guided scan: which 30° target this frame fills (0 = where the turn started). */
  slot: z.number().int().min(0).max(35).nullable().optional(),
  /** People blurred on the phone before upload; null when the blur could not run. */
  blurredRegions: z.number().int().min(0).max(100).nullable().optional(),
});
export type SubmissionFrame = z.infer<typeof SubmissionFrameSchema>;

export const CampsiteSubmissionInputSchema = z.object({
  clientId: z.string().uuid(),
  checkinClientId: z.string().uuid(),
  startedAt: z.string().datetime(),
  finishedAt: z.string().datetime(),
  cameraSource: z.enum(['device', 'simulated']),
  frames: z.array(SubmissionFrameSchema).min(1).max(MAX_FRAMES),
  /** How the scan was guided and how it went. Missing on scans queued by older app versions. */
  scan: ScanMetaSchema.optional(),
  /** Test servers only: the dev-mode settings the scan was taken with. */
  dev: DevSettingsSchema.optional(),
});
export type CampsiteSubmissionInput = z.infer<typeof CampsiteSubmissionInputSchema>;

/**
 * Start of a scan upload: everything but the image bytes. The photos then follow one request each
 * (POST .../submissions/:id/frames/:index), which keeps every request small and lets the server
 * check each photo as soon as it arrives.
 */
export const CampsiteSubmissionStartSchema = CampsiteSubmissionInputSchema.omit({ frames: true }).extend({
  /** Every photo's details (time, heading, location, tilt) without the image, so the hard rules run before any upload. */
  frames: z.array(SubmissionFrameSchema.omit({ imageBase64: true })).min(1).max(MAX_FRAMES),
});
export type CampsiteSubmissionStart = z.infer<typeof CampsiteSubmissionStartSchema>;

/** Server reply to a scan start: which photos it already holds, so an interrupted upload resumes. */
export interface SubmissionStartResponse {
  id: string;
  status: SubmissionStatus;
  duplicate?: boolean;
  received: number[];
}

export const SUBMISSION_STATUSES = ['queued', 'processing', 'verified', 'needs_cleanup', 'needs_review', 'rejected', 'error'] as const;
export type SubmissionStatus = (typeof SUBMISSION_STATUSES)[number];

export const SITE_RATINGS = ['camel_safe', 'almost', 'not_safe'] as const;
export type SiteRating = (typeof SITE_RATINGS)[number];

/** One deterministic rule evaluated before (or instead of) calling the vision model. */
export interface VerificationCheck {
  id: string;
  passed: boolean;
  /** What failing this check does to the submission. */
  onFail: 'reject' | 'review';
  detail: string;
}

export interface FrameResult {
  index: number;
  heading: number | null;
  analysis: FrameAnalysis | null;
  error?: string;
}

export interface LitterEstimate {
  category: LitterCategory;
  /** Conservative estimate: the highest count seen in any single frame. Frames overlap in a pan, so counts are not summed. */
  count: number;
}

export interface VerificationResult {
  status: Exclude<SubmissionStatus, 'queued' | 'processing'>;
  rating: SiteRating | null;
  /** Machine-readable reasons, translated in the client. */
  reasons: string[];
  checks: VerificationCheck[];
  frames: FrameResult[];
  litter: LitterEstimate[];
  usableFrames: number;
  agreement: number | null;
  visionProvider: string;
  visionModel: string;
}


/* ------------------------------------------------------------------ */
/* Rewards ledger                                                      */
/* ------------------------------------------------------------------ */

export const ClaimInputSchema = z.object({
  clientId: z.string().uuid(),
  rewardId: z.string(),
});
export type ClaimInput = z.infer<typeof ClaimInputSchema>;

export interface RewardClaim {
  id: string;
  rewardId: string;
  title: LocalizedText;
  kind: Reward['kind'];
  code: string;
  claimedAt: string;
  redeemedAt: string | null;
  test: boolean;
}

/** A check-in is forgotten after this long, so the next trip starts fresh. Long enough for a two-night stay. */
export const CHECKIN_VALID_HOURS = 48;
export const checkinExpired = (checkedInAt: string, now = Date.now()) => now - new Date(checkedInAt).getTime() > CHECKIN_VALID_HOURS * 3_600_000;

export interface SubmissionSummary {
  id: string;
  clientId: string;
  status: SubmissionStatus;
  rating: SiteRating | null;
  reasons: string[];
  litter: LitterEstimate[];
  receivedAt: string;
  decidedAt: string | null;
}

export interface MySummary {
  regionId: string;
  bottlesSaved: number;
  cleanCampsites: number;
  /** Lifetime totals minus what was spent on claims. */
  balance: { bottlesSaved: number; cleanCampsites: number };
  badges: Array<{ rewardId: string; title: LocalizedText }>;
  claims: RewardClaim[];
  checkin: { clientId: string; location: [number, number]; checkedInAt: string } | null;
  submissions: SubmissionSummary[];
  /** `name` is null once the station has been deleted. */
  refills: Array<{ clientId: string; poiId: string; name?: LocalizedText | null; scannedAt: string }>;
  rewardsAreReal: boolean;
}

/* ------------------------------------------------------------------ */
/* Staff                                                               */
/* ------------------------------------------------------------------ */

export const ReviewDecisionSchema = z.object({
  decision: z.enum(['approve', 'needs_cleanup', 'reject']),
  note: z.string().max(500).optional(),
});
export type ReviewDecision = z.infer<typeof ReviewDecisionSchema>;

export const RedeemInputSchema = z.object({ code: z.string().min(4).max(20) });
