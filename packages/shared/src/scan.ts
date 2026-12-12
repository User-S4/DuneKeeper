import { z } from 'zod';

/* ------------------------------------------------------------------ */
/* Guided 360° scan: settings, submitted metadata and the sweep engine  */
/* ------------------------------------------------------------------ */

/**
 * Tunables for the guided scan. Every limit lives here (per profile) so it can be adjusted after
 * field tests without code changes. Angles are degrees, rates degrees per second.
 */
export interface GuidedScanSettings {
  /** Angle between target frames. 360 / stepDeg frames per scan. */
  stepDeg: number;
  /** A frame may be taken within ± this angle of each target. */
  windowDeg: number;
  /** The scan completes once the turn passes this angle (a little over 360°, to close the loop). */
  finishDeg: number;
  /** Camera tilt to aim for. Negative = below the horizon. */
  targetPitchDeg: number;
  /** Tilt within this of the target is green. */
  pitchGreenDeg: number;
  /** Tilt within this is amber (warning only). Beyond it frames are not taken. */
  pitchAmberDeg: number;
  /** Tilt beyond this for `pitchRestartSec` restarts the scan. */
  pitchRestartDeg: number;
  pitchRestartSec: number;
  /** Turning below this is fine, but not shown as "ok" on the gauge. */
  rateMin: number;
  /** Green up to this speed. */
  rateGreenMax: number;
  /** Amber (warning) up to this speed. Faster is red and frames are not taken. */
  rateAmberMax: number;
  /** Red speed for longer than this restarts the scan. */
  rateRestartSec: number;
  /** How far the turn may go back behind its furthest point (to recover a missed frame). */
  maxBackDeg: number;
  /** No forward progress for this long restarts the scan. */
  stallSec: number;
  /** The whole sweep must finish within this time. */
  maxDurationSec: number;
  /** A dark or covered camera for this long restarts the scan. */
  darkRestartSec: number;
  /** Frames facing the sun that may be accepted with a "bright" flag. */
  maxBrightFrames: number;
  /** Server: minimum frames in a guided scan (room for a couple of failed analyses). */
  minFrames: number;
  /** Server: minimum total turn in a guided scan. */
  minSweepDeg: number;
}

export const DEFAULT_GUIDED_SCAN: GuidedScanSettings = {
  stepDeg: 30,
  windowDeg: 8,
  finishDeg: 370,
  targetPitchDeg: -25,
  pitchGreenDeg: 5,
  pitchAmberDeg: 10,
  pitchRestartDeg: 20,
  pitchRestartSec: 2,
  rateMin: 10,
  rateGreenMax: 35,
  rateAmberMax: 50,
  rateRestartSec: 1,
  maxBackDeg: 60,
  stallSec: 10,
  maxDurationSec: 60,
  darkRestartSec: 2,
  maxBrightFrames: 2,
  minFrames: 10,
  minSweepDeg: 350,
};

export const slotCount = (s: GuidedScanSettings) => Math.round(360 / s.stepDeg);

/** What the camper faced when the turn started, so arrival and departure scans can be lined up later. */
export const START_ANCHORS = ['tent', 'vehicle', 'none'] as const;
export type StartAnchor = (typeof START_ANCHORS)[number];

/** How a scan was guided. `compass` and `timed` are fallbacks for phones without a gyroscope. */
export const CAPTURE_MODES = ['guided', 'compass', 'timed'] as const;
export type CaptureMode = (typeof CAPTURE_MODES)[number];

/** Summary of how the scan went, sent with the submission. */
export const ScanMetaSchema = z.object({
  mode: z.enum(CAPTURE_MODES),
  /** Total turn, degrees, from the start of the sweep. */
  sweepDeg: z.number().min(0).max(1080),
  durationSec: z.number().min(0).max(3600),
  warnings: z.number().int().min(0).max(1000),
  recoveries: z.number().int().min(0).max(100),
  restartsBeforeSuccess: z.number().int().min(0).max(1000),
  startAnchor: z.enum(START_ANCHORS),
  /** Share of turning time in which the picture barely changed (a hint of a covered or static camera). */
  stillWhileTurning: z.number().min(0).max(1).nullable(),
});
export type ScanMeta = z.infer<typeof ScanMetaSchema>;

/* ------------------------------------------------------------------ */
/* Sweep engine                                                        */
/* ------------------------------------------------------------------ */

/** Per-tick image measurements from a small greyscale copy of the camera frame. */
export interface FrameQuality {
  /** Variance of the Laplacian: higher is sharper. Only meaningful relative to other frames of the same scan. */
  sharpness: number;
  /** Mean brightness, 0–255. */
  meanLuma: number;
  /** Share of pixels that are blown out (≥ 250). */
  clipped: number;
  /** Mean absolute difference from the previous measurement, 0–255. Null on the first one. */
  motion: number | null;
}

export interface SweepTick {
  /** Milliseconds, monotonic. */
  t: number;
  /** Total turn so far, degrees, unwrapped. Positive = turning right (clockwise seen from above). */
  turnDeg: number;
  /** When `turnDeg` was last updated by the sensor. Used to notice a sensor that stopped. */
  turnAt: number;
  /** Camera tilt, degrees. Negative = below the horizon. Null when unknown. */
  pitchDeg: number | null;
  portrait: boolean;
  /** Image measurements for this tick, if one was taken. */
  quality: FrameQuality | null;
}

export type RestartReason = 'too_fast' | 'reversed' | 'tilt' | 'dark' | 'stalled' | 'timeout' | 'sensor_lost';

/** Why the camera image was not taken for a photo spot (shown in the field-test readout). */
export type SkipReason = 'no_image' | 'landscape' | 'dark' | 'too_fast' | 'tilt' | 'blurry' | 'sun';
export type SpeedBand = 'slow' | 'ok' | 'fast' | 'too_fast';
export type TiltBand = 'ok' | 'warn' | 'correct' | 'unknown';
export type SweepHint =
  | 'portrait'
  | 'tilt_up'
  | 'tilt_down'
  | 'dark'
  | 'slow_down'
  | 'go_back'
  | 'keep_turning'
  | 'aim'
  | 'turn';

export interface CommittedFrame {
  slot: number;
  /** Turn angle from the start of the sweep when the frame was taken. */
  turnDeg: number;
  pitchDeg: number | null;
  sharpness: number;
  bright: boolean;
  /** Tick time of the kept candidate. */
  t: number;
}

export type SweepEvent =
  | { type: 'started' }
  | { type: 'commit'; frame: CommittedFrame }
  | { type: 'missed'; slot: number }
  | { type: 'complete' }
  | { type: 'restart'; reason: RestartReason };

export interface SweepStatus {
  phase: 'aim' | 'sweep' | 'complete' | 'failed';
  /** Turn since the sweep started. */
  progressDeg: number;
  /** Smoothed turning speed, degrees per second (signed). */
  rate: number;
  speed: SpeedBand;
  tilt: TiltBand;
  pitchDeg: number | null;
  arrow: 'forward' | 'back';
  hint: SweepHint;
  filled: boolean[];
  /** Slots passed without an acceptable frame and not yet recovered. */
  missed: number[];
  brightFrames: number;
  failReason: RestartReason | null;
  stats: { warnings: number; recoveries: number; stillWhileTurning: number | null };
  /** Per slot: the last reason an image was turned down, while the slot is still empty. */
  skips: (SkipReason | null)[];
}

export interface TickResult {
  /** The current camera image is the best so far for the active slot: keep a copy of it. */
  keep: boolean;
  /** Handle `commit` events before acting on `keep`: a commit refers to the copy kept earlier. */
  events: SweepEvent[];
  status: SweepStatus;
}

interface Candidate {
  slot: number;
  score: number;
  turnDeg: number;
  pitchDeg: number | null;
  sharpness: number;
  bright: boolean;
  t: number;
}

/** Below this mean brightness the camera is treated as covered or too dark. */
export const DARK_LUMA = 18;
/** Above this share of blown-out pixels a frame counts as facing the sun. */
export const BRIGHT_CLIPPED = 0.35;
/** A candidate this much less sharp than the scan's typical frame is treated as blurred. */
const BLUR_RATIO = 0.35;
const BLUR_MIN_SAMPLES = 10;
/** Sensor silent for this long ends the scan. */
const SENSOR_TIMEOUT_MS = 1500;
/** Tilt has to be green this long before the sweep starts. */
const AIM_HOLD_MS = 500;
/** Speed smoothing time constant. */
const RATE_TAU_MS = 250;
/** Turning faster than this with a near-identical picture counts towards `stillWhileTurning`. */
const STILL_RATE = 8;
const STILL_MOTION = 0.6;

const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? (s[Math.floor(s.length / 2)] as number) : 0;
};

/**
 * Pure state machine for the guided scan. It knows nothing about cameras or sensors: the caller
 * feeds it one tick per animation frame and acts on the result. This keeps every tier rule unit
 * testable with recorded or synthetic traces.
 *
 * Targets are every `stepDeg` from where the sweep started. Inside each target's window the
 * sharpest acceptable image is kept; leaving the window commits it. A window passed without an
 * acceptable image is "missed" and can be recovered by turning back (up to `maxBackDeg`) or by
 * carrying on round the circle.
 */
export class SweepEngine {
  readonly slots: number;
  private phase: SweepStatus['phase'] = 'aim';
  private origin = 0;
  private startT = 0;
  private aimSince: number | null = null;
  private progress = 0;
  private maxProgress = 0;
  private lastProgressAt = 0;
  private lastTurn: number | null = null;
  private lastT: number | null = null;
  private rate = 0;
  private filled: boolean[];
  private skips: (SkipReason | null)[];
  private missed = new Set<number>();
  private everMissed = new Set<number>();
  private candidate: Candidate | null = null;
  private sharpHistory: number[] = [];
  private brightFrames = 0;
  private redSince: number | null = null;
  private tiltBadSince: number | null = null;
  private darkSince: number | null = null;
  private failReason: RestartReason | null = null;
  private warnings = 0;
  private recoveries = 0;
  private lastWarn: 'fast' | 'tilt' | null = null;
  private turningTicks = 0;
  private stillTicks = 0;
  private lastStatus: SweepStatus | null = null;

  constructor(
    readonly settings: GuidedScanSettings = DEFAULT_GUIDED_SCAN,
    private readonly opts: { compassOnly?: boolean } = {},
  ) {
    this.slots = slotCount(settings);
    this.filled = new Array<boolean>(this.slots).fill(false);
    this.skips = new Array<SkipReason | null>(this.slots).fill(null);
  }

  get status(): SweepStatus {
    return this.lastStatus ?? this.buildStatus(null, 'unknown', 'ok', 'aim');
  }

  tick(input: SweepTick): TickResult {
    const events: SweepEvent[] = [];
    if (this.phase === 'complete' || this.phase === 'failed') return { keep: false, events, status: this.status };
    const s = this.settings;

    // Smoothed turning speed.
    if (this.lastTurn !== null && this.lastT !== null && input.t > this.lastT) {
      const dt = input.t - this.lastT;
      const inst = ((input.turnDeg - this.lastTurn) / dt) * 1000;
      const a = 1 - Math.exp(-dt / RATE_TAU_MS);
      this.rate += a * (inst - this.rate);
    }
    this.lastTurn = input.turnDeg;
    this.lastT = input.t;

    const tilt = this.tiltBand(input.pitchDeg);
    const speed = this.speedBand();

    if (this.phase === 'aim') {
      const ready = input.portrait && (tilt === 'ok' || tilt === 'unknown');
      if (!ready) this.aimSince = null;
      else if (this.aimSince === null) this.aimSince = input.t;
      if (this.aimSince !== null && input.t - this.aimSince >= AIM_HOLD_MS) {
        this.phase = 'sweep';
        this.origin = input.turnDeg;
        this.startT = input.t;
        this.lastProgressAt = input.t;
        events.push({ type: 'started' });
      } else {
        const hint: SweepHint = !input.portrait ? 'portrait' : tilt === 'ok' || tilt === 'unknown' ? 'aim' : this.tiltHint(input.pitchDeg);
        return { keep: false, events, status: (this.lastStatus = this.buildStatus(input.pitchDeg, tilt, speed, hint)) };
      }
    }

    // ---- sweep phase ----
    this.progress = input.turnDeg - this.origin;
    if (this.progress > this.maxProgress + 1) {
      this.maxProgress = this.progress;
      this.lastProgressAt = input.t;
    }

    const fail = (reason: RestartReason): TickResult => {
      this.phase = 'failed';
      this.failReason = reason;
      events.push({ type: 'restart', reason });
      return { keep: false, events, status: (this.lastStatus = this.buildStatus(input.pitchDeg, tilt, speed, 'turn')) };
    };

    // Tier 3: restart conditions.
    if (input.t - input.turnAt > SENSOR_TIMEOUT_MS) return fail('sensor_lost');
    if (input.t - this.startT > s.maxDurationSec * 1000) return fail('timeout');
    if (input.t - this.lastProgressAt > s.stallSec * 1000) return fail('stalled');
    if (this.maxProgress - this.progress > s.maxBackDeg + s.windowDeg) return fail('reversed');
    if (this.progress < -(s.maxBackDeg + s.windowDeg)) return fail('reversed');

    if (speed === 'too_fast') {
      this.redSince ??= input.t;
      if (input.t - this.redSince > s.rateRestartSec * 1000) return fail('too_fast');
    } else this.redSince = null;

    const pitchDev = input.pitchDeg === null ? 0 : Math.abs(input.pitchDeg - s.targetPitchDeg);
    if (pitchDev > s.pitchRestartDeg) {
      this.tiltBadSince ??= input.t;
      if (input.t - this.tiltBadSince > s.pitchRestartSec * 1000) return fail('tilt');
    } else this.tiltBadSince = null;

    const q = input.quality;
    const dark = q !== null && q.meanLuma < DARK_LUMA;
    if (q) {
      if (dark) {
        this.darkSince ??= input.t;
        if (input.t - this.darkSince > s.darkRestartSec * 1000) return fail('dark');
      } else this.darkSince = null;
      if (Math.abs(this.rate) > STILL_RATE && q.motion !== null) {
        this.turningTicks++;
        if (q.motion < STILL_MOTION) this.stillTicks++;
      }
    }

    // Tier 1: count each new warning once.
    const warn: 'fast' | 'tilt' | null = speed === 'fast' && !this.opts.compassOnly ? 'fast' : tilt === 'warn' ? 'tilt' : null;
    if (warn && warn !== this.lastWarn) this.warnings++;
    this.lastWarn = warn;

    // Windows: which slot (if any) the camera is pointing at now.
    const slot = this.slotAt(this.progress);

    // Leaving a window commits its best candidate, or marks it missed.
    if (this.candidate && this.candidate.slot !== slot) {
      const committed = this.commitCandidate();
      // A recovered frame counts as progress, so turning back to fetch it does not trip the stall limit.
      if (committed.length) this.lastProgressAt = input.t;
      events.push(...committed);
    }
    for (const k of this.passedEmptySlots()) {
      if (!this.missed.has(k)) {
        this.missed.add(k);
        this.everMissed.add(k);
        events.push({ type: 'missed', slot: k });
      }
    }

    // Is the current image acceptable for this slot?
    let keep = false;
    if (slot !== null && !this.filled[slot] && !q) this.skips[slot] = 'no_image';
    if (slot !== null && !this.filled[slot] && q) {
      const sharpOk = this.sharpHistory.length < BLUR_MIN_SAMPLES || q.sharpness >= BLUR_RATIO * median(this.sharpHistory);
      const bright = q.clipped > BRIGHT_CLIPPED;
      const skip: SkipReason | null = !input.portrait
        ? 'landscape'
        : dark
          ? 'dark'
          : speed === 'too_fast'
            ? 'too_fast'
            : tilt === 'correct'
              ? 'tilt'
              : !sharpOk
                ? 'blurry'
                : bright && this.brightFrames >= s.maxBrightFrames
                  ? 'sun'
                  : null;
      const acceptable = skip === null;
      if (skip) this.skips[slot] = skip;
      if (acceptable) {
        // Prefer non-bright frames, then the sharpest.
        const score = q.sharpness * (bright ? 0.25 : 1);
        if (!this.candidate || score > this.candidate.score) {
          this.candidate = { slot, score, turnDeg: this.progress, pitchDeg: input.pitchDeg, sharpness: q.sharpness, bright, t: input.t };
          keep = true;
        }
      }
    }
    if (q && !dark) {
      this.sharpHistory.push(q.sharpness);
      if (this.sharpHistory.length > 60) this.sharpHistory.shift();
    }

    // Done?
    if (this.filled.every(Boolean) && this.progress >= s.finishDeg) {
      this.phase = 'complete';
      events.push({ type: 'complete' });
    }

    const hint = this.pickHint(input, tilt, speed, dark);
    this.lastStatus = this.buildStatus(input.pitchDeg, tilt, speed, hint);
    return { keep, events, status: this.lastStatus };
  }

  /** Slot whose window contains this turn angle (angles wrap round the circle). */
  private slotAt(progress: number): number | null {
    const { stepDeg, windowDeg } = this.settings;
    const k = Math.round(progress / stepDeg);
    if (Math.abs(progress - k * stepDeg) > windowDeg) return null;
    return ((k % this.slots) + this.slots) % this.slots;
  }

  private commitCandidate(): SweepEvent[] {
    const c = this.candidate!;
    this.candidate = null;
    if (this.filled[c.slot]) return [];
    this.filled[c.slot] = true;
    this.skips[c.slot] = null;
    if (c.bright) this.brightFrames++;
    if (this.missed.delete(c.slot)) this.recoveries++;
    const { score: _score, ...frame } = c;
    return [{ type: 'commit', frame }];
  }

  /** Unfilled slots whose window lies entirely behind the furthest point reached. */
  private passedEmptySlots(): number[] {
    const { stepDeg, windowDeg } = this.settings;
    const out: number[] = [];
    const lastPassed = Math.floor((this.maxProgress - windowDeg) / stepDeg);
    for (let k = 0; k <= lastPassed && k < this.slots; k++) {
      if (!this.filled[k] && !(this.candidate && this.candidate.slot === k) && k * stepDeg + windowDeg < this.maxProgress) out.push(k);
    }
    return out;
  }

  private tiltBand(pitch: number | null): TiltBand {
    if (pitch === null) return 'unknown';
    const dev = Math.abs(pitch - this.settings.targetPitchDeg);
    if (dev <= this.settings.pitchGreenDeg) return 'ok';
    if (dev <= this.settings.pitchAmberDeg) return 'warn';
    return 'correct';
  }

  private tiltHint(pitch: number | null): SweepHint {
    return pitch !== null && pitch > this.settings.targetPitchDeg ? 'tilt_down' : 'tilt_up';
  }

  private speedBand(): SpeedBand {
    const r = Math.abs(this.rate);
    if (r > this.settings.rateAmberMax) return 'too_fast';
    if (r > this.settings.rateGreenMax) return 'fast';
    if (r < this.settings.rateMin) return 'slow';
    return 'ok';
  }

  /** The one most useful instruction right now. */
  private pickHint(input: SweepTick, tilt: TiltBand, speed: SpeedBand, dark: boolean): SweepHint {
    if (!input.portrait) return 'portrait';
    if (tilt === 'correct') return this.tiltHint(input.pitchDeg);
    if (dark) return 'dark';
    if (speed === 'too_fast' || (speed === 'fast' && !this.opts.compassOnly)) return 'slow_down';
    if (this.arrow() === 'back') return 'go_back';
    if (this.missed.size > 0) return 'keep_turning';
    if (tilt === 'warn') return this.tiltHint(input.pitchDeg);
    return 'turn';
  }

  /** Point back when a missed slot is close enough behind to recover by turning back. */
  private arrow(): 'forward' | 'back' {
    const { stepDeg, windowDeg, maxBackDeg } = this.settings;
    for (const k of this.missed) {
      // The missed target nearest behind the current position (it may be one lap back).
      let center = k * stepDeg;
      while (center + 360 <= this.progress + windowDeg) center += 360;
      const behind = this.progress - center;
      if (behind > windowDeg && behind <= maxBackDeg) return 'back';
    }
    return 'forward';
  }

  private buildStatus(pitch: number | null, tilt: TiltBand, speed: SpeedBand, hint: SweepHint): SweepStatus {
    return {
      phase: this.phase,
      progressDeg: this.progress,
      rate: this.rate,
      speed,
      tilt,
      pitchDeg: pitch,
      arrow: this.phase === 'sweep' ? this.arrow() : 'forward',
      hint,
      filled: [...this.filled],
      missed: [...this.missed].sort((a, b) => a - b),
      brightFrames: this.brightFrames,
      failReason: this.failReason,
      stats: {
        warnings: this.warnings,
        recoveries: this.recoveries,
        stillWhileTurning: this.turningTicks ? this.stillTicks / this.turningTicks : null,
      },
      skips: [...this.skips],
    };
  }
}
