import {
  GOOD_FIX_ACCURACY_M,
  haversineMeters,
  headingCoverageDegrees,
  pointInArea,
  type LngLat,
  type ProfileSettings,
  type RegionView,
  type ScanMeta,
  type VerificationCheck,
} from '@app/shared';

/** Frames smaller than this are almost certainly blank or synthetic; larger ones were not downsized by the client. */
export const MIN_FRAME_BYTES = 3_000;
export const MAX_FRAME_BYTES = 1_200_000;
const CLOCK_SKEW_MS = 5 * 60_000;
const FRAME_WINDOW_SLACK_MS = 5_000;
const MAX_ACCURACY_CREDIT_M = 50;

export interface RuleFrame {
  capturedAt: string;
  heading: number | null;
  /** Guided scan only: turn from the start of the sweep, and camera tilt. */
  turnDeg?: number | null;
  pitchDeg?: number | null;
  location: LngLat | null;
  accuracy: number | null;
  bytes: number;
  sha256: string;
}

export interface RuleInput {
  profile: ProfileSettings;
  /** Dev mode can switch off the location checks (testing away from the site). Default on. */
  locationChecks?: boolean;
  region: RegionView;
  submission: { startedAt: string; finishedAt: string; receivedAt: string; cameraSource: 'device' | 'simulated'; scan?: ScanMeta | null };
  frames: RuleFrame[];
  checkin: { location: LngLat; checkedInAt: string; accuracy: number | null } | null;
  /** Frames whose hash already appears in an earlier submission. */
  reusedFrameCount: number;
  /** Other submissions from this device in the 24 h before this one. */
  submissionsInLastDay: number;
}

const ms = (iso: string) => new Date(iso).getTime();

/**
 * Deterministic checks run before any model call. Anything marked `reject` stops the
 * submission without spending a vision request; `review` sends it to staff instead of
 * auto-approving.
 */
export function evaluateRules(input: RuleInput): VerificationCheck[] {
  const { profile, region, submission, frames, checkin } = input;
  const v = profile.verification;
  const g = profile.guidedScan;
  const checks: VerificationCheck[] = [];
  const add = (id: string, passed: boolean, onFail: 'reject' | 'review', detail: string) => checks.push({ id, passed, onFail, detail });
  // A guided scan carries gyroscope turn angles for every frame; otherwise fall back to the compass rules.
  const guided = submission.scan?.mode === 'guided' && frames.every((f) => typeof f.turnDeg === 'number');

  const minFrames = guided ? g.minFrames : v.minFrames;
  add('frame_count', frames.length >= minFrames, 'reject', `${frames.length} frame(s), need ${minFrames}`);

  add(
    'camera_source',
    profile.camera === 'simulated' || submission.cameraSource === 'device',
    'reject',
    `camera=${submission.cameraSource}, profile expects ${profile.camera}`,
  );

  const start = ms(submission.startedAt);
  const end = ms(submission.finishedAt);
  const received = ms(submission.receivedAt);
  const times = frames.map((f) => ms(f.capturedAt));
  const ordered = times.every((t, i) => i === 0 || t >= (times[i - 1] as number));
  const inWindow = times.every((t) => t >= start - FRAME_WINDOW_SLACK_MS && t <= end + FRAME_WINDOW_SLACK_MS);
  add('timestamps_consistent', ordered && inWindow, 'reject', ordered ? (inWindow ? 'ok' : 'frame outside capture window') : 'frames out of order');

  const durationSec = (end - start) / 1000;
  add('capture_duration', durationSec >= 0 && durationSec <= v.maxCaptureDurationSec, 'reject', `${Math.round(durationSec)} s, max ${v.maxCaptureDurationSec} s`);

  add('not_in_future', end <= received + CLOCK_SKEW_MS, 'reject', 'capture time vs server time');

  const delayH = (received - end) / 3_600_000;
  add('sync_delay', delayH <= v.maxSyncDelayHours, 'reject', `${delayH.toFixed(1)} h after capture, max ${v.maxSyncDelayHours} h`);

  add('checkin_present', checkin !== null, 'reject', checkin ? 'ok' : 'no arrival check-in for this device');

  if (checkin) {
    const ageMin = (start - ms(checkin.checkedInAt)) / 60_000;
    add('checkin_age', ageMin >= v.minCheckinAgeMinutes, 'reject', `${Math.round(ageMin)} min since check-in, need ${v.minCheckinAgeMinutes}`);
  }

  const located = frames.filter((f): f is RuleFrame & { location: LngLat } => f.location !== null);
  if (input.locationChecks === false) {
    add('inside_region', true, 'reject', 'skipped (dev mode: location checks off)');
    if (checkin) add('campsite_geofence', true, 'review', 'skipped (dev mode: location checks off)');
  } else {
    add('inside_region', located.every((f) => pointInArea(f.location, region.boundary)), 'reject', 'frame locations vs region boundary');

    if (checkin) {
      if (located.length === 0) {
        add('campsite_geofence', false, 'review', 'no frame carried a location');
      } else {
        // Both positions can be off: credit the check-in's accuracy as well as each frame's.
        const checkinCredit = Math.min(checkin.accuracy ?? 0, MAX_ACCURACY_CREDIT_M);
        const outside = located.filter((f) => {
          const allowance = region.rules.campsiteGeofenceMeters + Math.min(f.accuracy ?? 0, MAX_ACCURACY_CREDIT_M) + checkinCredit;
          return haversineMeters(f.location, checkin.location) > allowance;
        }).length;
        // With an imprecise fix (typically indoors) a distance can't be trusted: a person decides, rather than a rejection.
        const accuracies = located.map((f) => f.accuracy ?? 0).sort((x, y) => x - y);
        const medianFrameAccuracy = accuracies[Math.floor(accuracies.length / 2)] ?? 0;
        const imprecise = (checkin.accuracy ?? 0) > GOOD_FIX_ACCURACY_M || medianFrameAccuracy > GOOD_FIX_ACCURACY_M;
        const detail =
          `${outside}/${located.length} frame(s) beyond ${region.rules.campsiteGeofenceMeters} m of check-in` +
          (imprecise ? ` (imprecise GPS: check-in ±${Math.round(checkin.accuracy ?? 0)} m, frames ±${Math.round(medianFrameAccuracy)} m)` : '');
        if (outside * 2 > located.length && !imprecise) add('campsite_geofence', false, 'reject', detail);
        else add('campsite_geofence', outside === 0, 'review', detail);
      }
    }
  }

  const headings = frames.map((f) => f.heading).filter((h): h is number => h !== null);
  if (guided) {
    // Gyroscope turn: the total turn, and no gap between frames bigger than one missing target.
    const turns = frames.map((f) => f.turnDeg as number);
    const sweep = submission.scan?.sweepDeg ?? 0;
    const gap = 360 - headingCoverageDegrees(turns);
    const maxGap = 2 * g.stepDeg + 2 * g.windowDeg;
    add(
      'turn_coverage',
      sweep >= g.minSweepDeg && gap <= maxGap,
      'reject',
      `${Math.round(sweep)}° turned (need ${g.minSweepDeg}°), largest gap ${Math.round(gap)}° (max ${maxGap}°)`,
    );
    // The compass is only a cross-check here: it is easily thrown off near vehicles.
    if (headings.length >= 2) {
      const coverage = headingCoverageDegrees(headings);
      add('heading_coverage', coverage >= v.minHeadingCoverageDeg, 'review', `compass ${Math.round(coverage)}° swept, expected ${v.minHeadingCoverageDeg}°`);
    }
    // Tilted down enough to see the ground.
    const pitches = frames.map((f) => f.pitchDeg).filter((p): p is number => typeof p === 'number');
    if (pitches.length === 0) {
      add('tilt', false, 'review', 'no tilt data');
    } else {
      const limit = g.pitchAmberDeg + 2;
      const ok = pitches.filter((p) => Math.abs(p - g.targetPitchDeg) <= limit).length;
      add('tilt', ok >= 0.75 * pitches.length, 'review', `${ok}/${pitches.length} frame(s) within ${limit}° of ${g.targetPitchDeg}°`);
    }
  } else if (headings.length < 2) {
    add('heading_coverage', false, 'review', 'device did not report compass headings');
  } else {
    const coverage = headingCoverageDegrees(headings);
    add('heading_coverage', coverage >= v.minHeadingCoverageDeg, 'reject', `${Math.round(coverage)}° swept, need ${v.minHeadingCoverageDeg}°`);
  }

  const badSize = frames.filter((f) => f.bytes < MIN_FRAME_BYTES || f.bytes > MAX_FRAME_BYTES).length;
  add('frame_size', badSize === 0, 'reject', `${badSize} frame(s) outside ${MIN_FRAME_BYTES}-${MAX_FRAME_BYTES} bytes`);

  const uniqueHashes = new Set(frames.map((f) => f.sha256)).size;
  add('unique_frames', uniqueHashes === frames.length, 'reject', `${frames.length - uniqueHashes} duplicate frame(s)`);

  add('not_reused', input.reusedFrameCount === 0, 'reject', `${input.reusedFrameCount} frame(s) seen in an earlier submission`);

  add('daily_limit', input.submissionsInLastDay < v.maxSubmissionsPerDay, 'reject', `${input.submissionsInLastDay} earlier today, max ${v.maxSubmissionsPerDay}`);

  return checks;
}
