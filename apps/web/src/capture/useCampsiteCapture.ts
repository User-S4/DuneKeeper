import { useCallback, useEffect, useRef, useState } from 'react';
import type { LngLat, SimScenario, SubmissionFrame } from '@app/shared';
import type { Fix } from '../location/sources';
import { encodeKeyframe, openRearCamera, stopStream, cameraErrorCode, type CameraError } from './camera';
import { requestCompassPermission, watchHeading } from './orientation';
import { drawSimulatedScene } from './simulatedScene';

/** One keyframe per 60° sector of the pan. */
export const SECTOR_DEG = 60;
export const SECTORS = 360 / SECTOR_DEG;
/** Without a compass, capture on a timer instead. */
const TIMED_INTERVAL_MS = 2500;
/** Wait this long for a first compass reading before falling back to timed capture. */
const COMPASS_WAIT_MS = 1500;
const SIM_SWEEP_MS = 12_000;

export type SimSweep = 'full' | 'narrow' | 'none';

export interface CapturedFrame extends SubmissionFrame {
  previewUrl: string;
  bytes: number;
}

export type CaptureState = 'idle' | 'starting' | 'capturing' | 'review' | 'error';

interface Options {
  mode: 'device' | 'simulated';
  fixRef: React.RefObject<Fix | null>;
  maxDurationSec: number;
  sim?: { scenario: SimScenario; sweep: SimSweep };
}

/**
 * Drives the live 360° pan: watches the compass, grabs a downsized JPEG each time the camera
 * points into a new 60° sector, and stamps every frame with time, heading and GPS position.
 * Frames are extracted on the device, so only a few small images are ever uploaded.
 */
export function useCampsiteCapture({ mode, fixRef, maxDurationSec, sim }: Options) {
  const [state, setState] = useState<CaptureState>('idle');
  const [error, setError] = useState<CameraError | null>(null);
  const [frames, setFrames] = useState<CapturedFrame[]>([]);
  const [heading, setHeading] = useState<number | null>(null);
  const [covered, setCovered] = useState<Set<number>>(new Set());
  const [compass, setCompass] = useState<'waiting' | 'yes' | 'no'>('waiting');
  const [startedAt, setStartedAt] = useState<string | null>(null);
  const [finishedAt, setFinishedAt] = useState<string | null>(null);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const cleanupRef = useRef<Array<() => void>>([]);
  const busyRef = useRef(false);
  const coveredRef = useRef<Set<number>>(new Set());
  const framesRef = useRef<CapturedFrame[]>([]);
  const headingRef = useRef<number | null>(null);

  const teardown = useCallback(() => {
    for (const fn of cleanupRef.current.splice(0)) fn();
    stopStream(streamRef.current);
    streamRef.current = null;
  }, []);

  useEffect(() => teardown, [teardown]);

  const finish = useCallback(() => {
    teardown();
    setFinishedAt(new Date().toISOString());
    setState(framesRef.current.length ? 'review' : 'idle');
  }, [teardown]);

  const grab = useCallback(
    async (h: number | null) => {
      if (busyRef.current) return;
      const source = mode === 'device' ? videoRef.current : canvasRef.current;
      if (!source) return;
      busyRef.current = true;
      try {
        if (mode === 'simulated' && sim && canvasRef.current) {
          drawSimulatedScene(canvasRef.current.getContext('2d')!, canvasRef.current.width, canvasRef.current.height, h ?? 0, sim.scenario, framesRef.current.length);
        }
        const { base64, bytes } = await encodeKeyframe(source);
        const fix = fixRef.current;
        const frame: CapturedFrame = {
          imageBase64: base64,
          mimeType: 'image/jpeg',
          capturedAt: new Date().toISOString(),
          heading: h === null ? null : Math.round(h * 10) / 10,
          location: (fix?.position ?? null) as LngLat | null,
          accuracy: fix ? Math.round(fix.accuracy) : null,
          simScenario: mode === 'simulated' ? sim?.scenario : undefined,
          previewUrl: `data:image/jpeg;base64,${base64}`,
          bytes,
        };
        framesRef.current = [...framesRef.current, frame];
        setFrames(framesRef.current);
        navigator.vibrate?.(30);
        if (framesRef.current.length >= SECTORS) finish();
      } finally {
        busyRef.current = false;
      }
    },
    [mode, sim, fixRef, finish],
  );

  const onHeading = useCallback(
    (h: number) => {
      headingRef.current = h;
      setHeading(h);
      setCompass('yes');
      const sector = Math.floor(h / SECTOR_DEG) % SECTORS;
      if (!coveredRef.current.has(sector)) {
        coveredRef.current = new Set(coveredRef.current).add(sector);
        setCovered(coveredRef.current);
        void grab(h);
      }
    },
    [grab],
  );

  const start = useCallback(async () => {
    teardown();
    framesRef.current = [];
    coveredRef.current = new Set();
    setFrames([]);
    setCovered(new Set());
    setHeading(null);
    setError(null);
    setCompass('waiting');
    setFinishedAt(null);
    setState('starting');

    try {
      if (mode === 'device') {
        // Must run inside the button's click handler on iOS.
        const compassAllowed = await requestCompassPermission();
        const stream = await openRearCamera();
        streamRef.current = stream;
        const video = videoRef.current!;
        video.srcObject = stream;
        await video.play().catch(() => {});
        if (compassAllowed) cleanupRef.current.push(watchHeading(onHeading));
      } else {
        const canvas = canvasRef.current!;
        drawSimulatedScene(canvas.getContext('2d')!, canvas.width, canvas.height, 0, sim?.scenario ?? 'clean', 0);
        if (sim?.sweep !== 'none') {
          const span = sim?.sweep === 'narrow' ? 90 : 359;
          const t0 = performance.now();
          const id = window.setInterval(() => {
            const p = Math.min(1, (performance.now() - t0) / SIM_SWEEP_MS);
            onHeading(p * span);
            if (p >= 1) {
              window.clearInterval(id);
              window.setTimeout(finish, 300);
            }
          }, 120);
          cleanupRef.current.push(() => window.clearInterval(id));
        }
      }
    } catch (err) {
      setError(cameraErrorCode(err));
      setState('error');
      teardown();
      return;
    }

    setStartedAt(new Date().toISOString());
    setState('capturing');

    // Fall back to timed capture if no compass reading arrives.
    const waitId = window.setTimeout(() => {
      if (headingRef.current !== null) return;
      setCompass('no');
      const timer = window.setInterval(() => void grab(null), TIMED_INTERVAL_MS);
      cleanupRef.current.push(() => window.clearInterval(timer));
    }, COMPASS_WAIT_MS);
    cleanupRef.current.push(() => window.clearTimeout(waitId));

    const limitId = window.setTimeout(finish, maxDurationSec * 1000);
    cleanupRef.current.push(() => window.clearTimeout(limitId));
  }, [mode, sim, teardown, onHeading, grab, finish, maxDurationSec]);

  const reset = useCallback(() => {
    teardown();
    framesRef.current = [];
    setFrames([]);
    setCovered(new Set());
    setState('idle');
  }, [teardown]);

  return { state, error, frames, heading, covered, compass, startedAt, finishedAt, videoRef, canvasRef, start, finish, reset };
}
