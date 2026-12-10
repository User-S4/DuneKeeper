import { DEFAULT_GUIDED_SCAN, type GuidedScanSettings } from './scan';

/**
 * Runtime profiles decide *how* the app behaves (sensors, strictness, debug tools).
 * Region packs decide *where* and *what* (boundary, points, rewards). The two are independent:
 * any profile can run against any region the profile is allowed to see.
 */
export const PROFILE_IDS = ['sim', 'field', 'production'] as const;
export type ProfileId = (typeof PROFILE_IDS)[number];

export type SensorSource = 'simulated' | 'device';

/** What to do when the user's location is not inside any loaded region pack. */
export type RegionFallback =
  | 'demo' //       use the first demo pack regardless of location
  | 'adhoc' //      build a temporary region around the user (community points only)
  | 'none'; //      no region, show an "outside service area" state

export interface VerificationThresholds {
  /** Minimum keyframes in a campsite submission. */
  minFrames: number;
  /** Minimum compass sweep (degrees) the pan must cover. */
  minHeadingCoverageDeg: number;
  /** Max time between first and last frame of a capture. */
  maxCaptureDurationSec: number;
  /** Max delay between capture and server receipt (offline sync window). */
  maxSyncDelayHours: number;
  /** Fraction of usable frames that must agree on a verdict. */
  minFrameAgreement: number;
  /** Minimum time between arrival check-in and the departure capture. */
  minCheckinAgeMinutes: number;
  /** Campsite submissions allowed per device per day. */
  maxSubmissionsPerDay: number;
  /** How long frames of ambiguous submissions are kept for staff review before deletion. */
  reviewFrameRetentionHours: number;
}

export interface ProfileSettings {
  id: ProfileId;
  location: SensorSource;
  camera: SensorSource;
  /** Which region pack kinds this profile may resolve to. */
  regionKinds: Array<'demo' | 'live'>;
  regionFallback: RegionFallback;
  /** Whether the mock vision provider may be used. */
  allowMockVision: boolean;
  /** Testers may add bins / refill points on the spot (needed in deserts with no seeded data). */
  allowCommunityPoiCreation: boolean;
  /** Rewards are real (redeemable) rather than test-only. */
  rewardsAreReal: boolean;
  debugPanel: boolean;
  verification: VerificationThresholds;
  /** Speed, tilt and timing limits of the guided 360° scan. */
  guidedScan: GuidedScanSettings;
}

export const PROFILES: Record<ProfileId, ProfileSettings> = {
  sim: {
    id: 'sim',
    location: 'simulated',
    camera: 'simulated',
    regionKinds: ['demo'],
    regionFallback: 'demo',
    allowMockVision: true,
    allowCommunityPoiCreation: true,
    rewardsAreReal: false,
    debugPanel: true,
    verification: {
      minFrames: 4,
      minHeadingCoverageDeg: 270,
      maxCaptureDurationSec: 120,
      maxSyncDelayHours: 24 * 30,
      minFrameAgreement: 0.6,
      minCheckinAgeMinutes: 0,
      maxSubmissionsPerDay: 20,
      reviewFrameRetentionHours: 72,
    },
    guidedScan: DEFAULT_GUIDED_SCAN,
  },
  field: {
    id: 'field',
    location: 'device',
    camera: 'device',
    regionKinds: ['demo', 'live'],
    regionFallback: 'adhoc',
    allowMockVision: true,
    allowCommunityPoiCreation: true,
    rewardsAreReal: false,
    debugPanel: true,
    verification: {
      minFrames: 4,
      minHeadingCoverageDeg: 240,
      maxCaptureDurationSec: 120,
      maxSyncDelayHours: 72,
      minFrameAgreement: 0.6,
      minCheckinAgeMinutes: 5,
      maxSubmissionsPerDay: 10,
      reviewFrameRetentionHours: 72,
    },
    guidedScan: DEFAULT_GUIDED_SCAN,
  },
  production: {
    id: 'production',
    location: 'device',
    camera: 'device',
    regionKinds: ['live'],
    regionFallback: 'none',
    allowMockVision: false,
    allowCommunityPoiCreation: false,
    rewardsAreReal: true,
    debugPanel: false,
    verification: {
      minFrames: 4,
      minHeadingCoverageDeg: 270,
      maxCaptureDurationSec: 90,
      maxSyncDelayHours: 48,
      minFrameAgreement: 0.75,
      minCheckinAgeMinutes: 60,
      maxSubmissionsPerDay: 3,
      reviewFrameRetentionHours: 168,
    },
    guidedScan: DEFAULT_GUIDED_SCAN,
  },
};

export function isProfileId(v: unknown): v is ProfileId {
  return typeof v === 'string' && (PROFILE_IDS as readonly string[]).includes(v);
}
