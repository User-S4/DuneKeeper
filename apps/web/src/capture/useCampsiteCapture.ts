import { useCallback, useEffect, useRef, useState } from 'react';
import {
  DEFAULT_GUIDED_SCAN,
  SweepEngine,
  headingCoverageDegrees,
  type CaptureMode,
  type GuidedScanSettings,
  type LngLat,
  type RestartReason,
  type ScanMeta,
  type SimScenario,
  type StartAnchor,
  type SubmissionFrame,
  type SweepStatus,
} from '@app/shared';
import type { Fix } from '../location/sources';
import { KEYFRAME_MAX_EDGE, encodeDrawable, openRearCamera, stopStream, cameraErrorCode, type CameraError } from './camera';
import { feedbackCapture, feedbackComplete, feedbackFail, primeFeedback } from './feedback';
import { FrameChecker } from './frameCheck';
import { isPortrait, requestSensorPermissions, watchHeading, watchPitch, watchTurn, type TurnSource } from './orientation';
import { drawSimulatedScene } from './simulatedScene';
import { SIM_SWEEPS, simulatedUser, type SimSweep } from './simulatedUser';

/** How long to wait for motion or compass readings before choosing a fallback. */
const SENSOR_WAIT_MS = 1000;
/** Timed fallback: one frame every few seconds while the camper turns. */
const TIMED_INTERVAL_MS = 2500;
/** Simulated camera canvas: portrait 3:4, like the real guided scan. */
export const SIM_CANVAS = { width: 600, height: 800 } as const;

export { SIM_SWEEPS, type SimSweep };

export interface CapturedFrame extends SubmissionFrame {
  previewUrl: string;
  bytes: number;
}

export type CaptureState = 'idle' | 'starting' | 'capturing' | 'failed' | 'review' | 'error';

interface Options {
  mode: 'device' | 'simulated';
  fixRef: React.RefObject<Fix | null>;
  settings?: GuidedScanSettings;
  /** Timed fallback only: stop after this long. */
  maxDurationSec: number;
  sim?: { scenario: SimScenario; sweep: SimSweep };
}

interface KeptMeta {
  capturedAt: string;
  heading: number | null;
  location: LngLat | null;
  accuracy: number | null;
}

/**
 * Drives the guided 360° scan. Motion sensors feed a `SweepEngine`, which decides when the
 * camera points at each 30° target and whether the image is good enough. The sharpest image in
 * each target window is kept and encoded on the device, so only a few small JPEGs are uploaded.
 *
 * Falls back to compass guidance on phones without a gyroscope, and to timed capture when the
 * phone reports neither (those scans go to staff review on the server).
 */
export function useCampsiteCapture({ mode, fixRef, settings = DEFAULT_GUIDED_SCAN, maxDurationSec, sim }: Options) {
  const [state, setState] = useState<CaptureState>('idle');
  const [error, setError] = useState<CameraError | null>(null);
  const [frames, setFrames] = useState<CapturedFrame[]>([]);
  const [status, setStatus] = useState<SweepStatus | null>(null);
  const [captureMode, setCaptureMode] = useState<CaptureMode | null>(null);
  const [failReason, setFailReason] = useState<RestartReason | null>(null);
  const [restarts, setRestarts] = useState(0);
  const [startedAt, setStartedAt] = useState<string | null>(null);
  const [finishedAt, setFinishedAt] = useState<string | null>(null);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const cleanupRef = useRef<Array<() => void>>([]);
  const framesRef = useRef<CapturedFrame[]>([]);
  const statusRef = useRef<SweepStatus | null>(null);
  const startMsRef = useRef(0);
  const maxSweepRef = useRef(0);
  const headingRef = useRef<number | null>(null);
  const headingsRef = useRef<number[]>([]);
  const turnSourceRef = useRef<TurnSource | null>(null);
  // A run id, so callbacks from an abandoned attempt never touch a newer one.
  const runRef = useRef(0);

  const teardown = useCallback(() => {
    runRef.current++;
    for (const fn of cleanupRef.current.splice(0)) fn();
    stopStream(streamRef.current);
    streamRef.current = null;
  }, []);

  useEffect(() => teardown, [teardown]);

  const stampMeta = useCallback((): KeptMeta => {
    const fix = fixRef.current;
    const h = headingRef.current;
    return {
      capturedAt: new Date().toISOString(),
      heading: h === null ? null : Math.round(h * 10) / 10,
      location: (fix?.position ?? null) as LngLat | null,
      accuracy: fix ? Math.round(fix.accuracy) : null,
    };
  }, [fixRef]);

  const pushFrame = useCallback(
    (encoded: { base64: string; bytes: number }, meta: KeptMeta, extra: Partial<SubmissionFrame> = {}) => {
      const frame: CapturedFrame = {
        imageBase64: encoded.base64,
        mimeType: 'image/jpeg',
        ...meta,
        simScenario: mode === 'simulated' ? sim?.scenario : undefined,
        ...extra,
        previewUrl: `data:image/jpeg;base64,${encoded.base64}`,
        bytes: encoded.bytes,
      };
      framesRef.current = [...framesRef.current, frame];
      setFrames(framesRef.current);
      if (meta.heading !== null) headingsRef.current.push(meta.heading);
    },
    [mode, sim],
  );

  const finish = useCallback(() => {
    teardown();
    setFinishedAt(new Date().toISOString());
    setState(framesRef.current.length ? 'review' : 'idle');
  }, [teardown]);

  const start = useCallback(async () => {
    // Synchronous, before any await: browsers only allow sound straight after a tap.
    primeFeedback();
    teardown();
    const run = runRef.current;
    const alive = () => runRef.current === run;
    framesRef.current = [];
    headingsRef.current = [];
    headingRef.current = null;
    turnSourceRef.current = null;
    statusRef.current = null;
    maxSweepRef.current = 0;
    setFrames([]);
    setStatus(null);
    setCaptureMode(null);
    setFailReason(null);
    setError(null);
    setStartedAt(null);
    setFinishedAt(null);
    setState('starting');

    const source = (): { el: CanvasImageSource; w: number; h: number } | null => {
      if (mode === 'device') {
        const v = videoRef.current;
        return v && v.videoWidth ? { el: v, w: v.videoWidth, h: v.videoHeight } : null;
      }
      const c = canvasRef.current;
      return c ? { el: c, w: c.width, h: c.height } : null;
    };

    // Sensor readings, written by listeners (or the simulator) and read by the loop.
    const turn = { deg: 0, at: 0, seen: false };
    const pitch = { deg: null as number | null };
    let compassTurn: { last: number; total: number } | null = null;

    // ---- open camera and sensors ----
    let simUser: ((now: number, st: SweepStatus | null) => void) | null = null;
    try {
      if (mode === 'device') {
        // Must be the first await, inside the button's click handler, for iOS.
        const perms = await requestSensorPermissions();
        const stream = await openRearCamera({ aspect: '4:3' });
        if (!alive()) return stopStream(stream);
        streamRef.current = stream;
        const video = videoRef.current!;
        video.srcObject = stream;
        await video.play().catch(() => {});
        if (perms.motion || perms.orientation) {
          cleanupRef.current.push(
            watchTurn((deg, at, src) => {
              turn.deg = deg;
              turn.at = at;
              turn.seen = true;
              turnSourceRef.current = src;
            }),
          );
        }
        if (perms.orientation) {
          cleanupRef.current.push(watchPitch((p) => (pitch.deg = p)));
          cleanupRef.current.push(
            watchHeading((h) => {
              headingRef.current = h;
              if (compassTurn) {
                compassTurn.total += ((h - compassTurn.last + 540) % 360) - 180;
                compassTurn.last = h;
              }
            }),
          );
        }
      } else {
        simUser = simulatedUser(sim?.sweep ?? 'steady', settings, turn, pitch, performance.now());
      }
    } catch (err) {
      if (!alive()) return;
      setError(cameraErrorCode(err));
      setState('error');
      teardown();
      return;
    }
    if (!alive()) return;
    setState('capturing');

    const t0 = performance.now();
    const checker = new FrameChecker();
    let engine: SweepEngine | null = null;
    let chosen: CaptureMode | null = null;
    // The best image so far for the slot being filled, at keyframe size.
    const best = document.createElement('canvas');
    let bestMeta: KeptMeta | null = null;
    let encodeChain: Promise<void> = Promise.resolve();
    let raf = 0;

    const choose = (m: CaptureMode) => {
      chosen = m;
      setCaptureMode(m);
      if (m === 'timed') {
        setStartedAt(new Date().toISOString());
        startMsRef.current = performance.now();
        const timer = window.setInterval(() => {
          const src = source();
          if (!src || !alive()) return;
          const meta = stampMeta();
          void encodeDrawable(src.el, src.w, src.h).then((enc) => {
            if (!alive()) return;
            pushFrame(enc, meta);
            if (framesRef.current.length >= Math.round(360 / settings.stepDeg)) finish();
          });
        }, TIMED_INTERVAL_MS);
        const limit = window.setTimeout(finish, maxDurationSec * 1000);
        cleanupRef.current.push(() => window.clearInterval(timer), () => window.clearTimeout(limit));
        return;
      }
      if (m === 'compass') compassTurn = { last: headingRef.current ?? 0, total: 0 };
      engine = new SweepEngine(settings, { compassOnly: m === 'compass' });
    };

    const loop = () => {
      if (!alive()) return;
      raf = requestAnimationFrame(loop);
      const now = performance.now();

      if (simUser) {
        simUser(now, statusRef.current);
        const c = canvasRef.current;
        if (c && sim) {
          const view = ((statusRef.current?.progressDeg ?? 0) % 360 + 360) % 360;
          headingRef.current = view;
          drawSimulatedScene(c.getContext('2d')!, c.width, c.height, view, sim.scenario, 0);
        }
      }

      if (!chosen) {
        if (mode === 'simulated') choose(sim?.sweep === 'no_sensors' ? 'timed' : 'guided');
        else if (now - t0 >= SENSOR_WAIT_MS) choose(turn.seen ? 'guided' : headingRef.current !== null ? 'compass' : 'timed');
        else return;
      }
      if (!engine) return;

      if (chosen === 'compass' && compassTurn) {
        turn.deg = compassTurn.total;
        turn.at = now;
      }

      const src = source();
      const quality = src ? checker.measure(src.el, src.w, src.h) : null;
      const res = engine.tick({ t: now, turnDeg: turn.deg, turnAt: turn.at, pitchDeg: pitch.deg, portrait: mode === 'simulated' || isPortrait(), quality });

      for (const ev of res.events) {
        if (ev.type === 'started') {
          setStartedAt(new Date().toISOString());
          startMsRef.current = now;
        } else if (ev.type === 'commit' && bestMeta) {
          const meta = bestMeta;
          const f = ev.frame;
          // encodeDrawable copies the canvas synchronously, so `best` may be reused straight away.
          const encoded = encodeDrawable(best, best.width, best.height);
          encodeChain = encodeChain.then(() =>
            encoded.then((enc) => {
              if (!alive()) return;
              pushFrame(enc, meta, {
                turnDeg: Math.round(f.turnDeg * 10) / 10,
                pitchDeg: f.pitchDeg === null ? null : Math.round(f.pitchDeg * 10) / 10,
                sharpness: Math.round(f.sharpness),
                bright: f.bright,
                slot: f.slot,
              });
            }),
          );
          feedbackCapture();
        } else if (ev.type === 'restart') {
          setFailReason(ev.reason);
          setRestarts((n) => n + 1);
          feedbackFail();
          teardown();
          setState('failed');
        } else if (ev.type === 'complete') {
          cancelAnimationFrame(raf);
          feedbackComplete();
          maxSweepRef.current = res.status.progressDeg;
          const doneAt = new Date().toISOString();
          void encodeChain.then(() => {
            if (!alive()) return;
            teardown();
            setFinishedAt(doneAt);
            setState('review');
          });
        }
      }

      if (res.keep && src) {
        const scale = Math.min(1, KEYFRAME_MAX_EDGE / Math.max(src.w, src.h));
        const w = Math.round(src.w * scale);
        const h = Math.round(src.h * scale);
        if (best.width !== w || best.height !== h) {
          best.width = w;
          best.height = h;
        }
        best.getContext('2d')!.drawImage(src.el, 0, 0, w, h);
        bestMeta = stampMeta();
      }

      maxSweepRef.current = Math.max(maxSweepRef.current, res.status.progressDeg);
      statusRef.current = res.status;
      setStatus(res.status);
    };
    raf = requestAnimationFrame(loop);
    cleanupRef.current.push(() => cancelAnimationFrame(raf));
  }, [mode, sim, settings, maxDurationSec, teardown, stampMeta, pushFrame, finish]);

  const reset = useCallback(() => {
    teardown();
    framesRef.current = [];
    setFrames([]);
    setStatus(null);
    setFailReason(null);
    setRestarts(0);
    setState('idle');
  }, [teardown]);

  /** Summary sent with the submission. */
  const scanMeta = useCallback(
    (startAnchor: StartAnchor): ScanMeta => {
      const m = captureMode ?? 'timed';
      const end = finishedAt ? new Date(finishedAt).getTime() : Date.now();
      const begin = startedAt ? new Date(startedAt).getTime() : end;
      const st = statusRef.current;
      const still = st?.stats.stillWhileTurning ?? null;
      return {
        mode: m,
        sweepDeg: Math.round(Math.min(1080, Math.max(0, m === 'timed' ? headingCoverageDegrees(headingsRef.current) : maxSweepRef.current))),
        durationSec: Math.round(Math.max(0, (end - begin) / 1000)),
        warnings: st?.stats.warnings ?? 0,
        recoveries: st?.stats.recoveries ?? 0,
        restartsBeforeSuccess: restarts,
        startAnchor,
        stillWhileTurning: still === null ? null : Math.round(still * 100) / 100,
      };
    },
    [captureMode, startedAt, finishedAt, restarts],
  );

  // Read on every render; the capture loop re-renders each frame while scanning.
  const turnSource = turnSourceRef.current;
  return { state, error, frames, status, captureMode, turnSource, failReason, restarts, startedAt, finishedAt, videoRef, canvasRef, start, finish, reset, scanMeta };
}
