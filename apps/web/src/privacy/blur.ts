/**
 * On-device face blurring, applied to each scan photo right before it is uploaded, so faces never
 * leave the phone (and never reach the vision-model providers).
 *
 * Why a person detector rather than a face detector: in a 360° campsite scan people are usually
 * several metres away, where their faces are a few dozen pixels wide. MediaPipe's face detector is
 * built for close-up faces and misses those; its person detector finds people at a distance, and
 * the head is blurred from the person's box. Distant people are blurred whole.
 *
 * The MediaPipe runtime (~15 MB) and model load only when needed and are then cached by the
 * service worker (see vite.config.ts), so the app's first load stays light.
 */
import type { ObjectDetector } from '@mediapipe/tasks-vision';

const WASM_BASE = '/mediapipe/wasm';
const PERSON_MODEL = '/mediapipe/models/efficientdet_lite0.tflite';
const KEYFRAME_QUALITY = 0.72;

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** People shorter than this share of the photo height are blurred whole (far away, little litter hidden). */
const SMALL_PERSON = 0.25;

/**
 * The area to blur for one detected person: the head and shoulders for people close by, the whole
 * person when far away. Padded a little and kept inside the image.
 */
export function blurRegion(person: Box, imgW: number, imgH: number): Box {
  let r: Box;
  if (person.h < SMALL_PERSON * imgH) {
    r = { ...person };
  } else {
    // Head: the top of the box, at least as tall as the box is wide (people bending or sitting).
    const h = Math.min(person.h, Math.max(person.h * 0.4, person.w * 0.9));
    r = { x: person.x, y: person.y, w: person.w, h };
  }
  const padX = r.w * 0.15;
  const padY = r.h * 0.1;
  const x = Math.max(0, Math.floor(r.x - padX));
  const y = Math.max(0, Math.floor(r.y - padY));
  return { x, y, w: Math.min(imgW, Math.ceil(r.x + r.w + padX)) - x, h: Math.min(imgH, Math.ceil(r.y + r.h + padY)) - y };
}

/** Coarse pixelation: works on every browser (Safari has no canvas blur filter on some versions). */
function pixelate(ctx: CanvasRenderingContext2D, r: Box): void {
  if (r.w < 2 || r.h < 2) return;
  const block = Math.max(6, Math.round(Math.min(r.w, r.h) / 6));
  const sw = Math.max(1, Math.round(r.w / block));
  const sh = Math.max(1, Math.round(r.h / block));
  const small = document.createElement('canvas');
  small.width = sw;
  small.height = sh;
  const sctx = small.getContext('2d')!;
  sctx.drawImage(ctx.canvas, r.x, r.y, r.w, r.h, 0, 0, sw, sh);
  ctx.save();
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(small, 0, 0, sw, sh, r.x, r.y, r.w, r.h);
  ctx.restore();
}

let detectorPromise: Promise<ObjectDetector | null> | null = null;

async function loadDetector(): Promise<ObjectDetector | null> {
  try {
    const { FilesetResolver, ObjectDetector } = await import('@mediapipe/tasks-vision');
    const fileset = await FilesetResolver.forVisionTasks(WASM_BASE);
    return await ObjectDetector.createFromOptions(fileset, {
      baseOptions: { modelAssetPath: PERSON_MODEL, delegate: 'CPU' },
      runningMode: 'IMAGE',
      categoryAllowlist: ['person'],
      // Low on purpose: a false blur costs little, a missed face is a privacy leak.
      scoreThreshold: 0.2,
      maxResults: 30,
    });
  } catch (err) {
    console.warn('[privacy] person detector unavailable', err);
    return null;
  }
}

/** Save the detector's files for use without signal, without starting it. Returns whether they are all there. */
export async function saveBlurFiles(): Promise<boolean> {
  const files = [`${WASM_BASE}/vision_wasm_internal.js`, `${WASM_BASE}/vision_wasm_internal.wasm`, PERSON_MODEL];
  for (const f of files) {
    if (await caches.match(f, { ignoreVary: true })) continue;
    // The service worker keeps the answer (see `mediapipe` in vite.config.ts).
    const r = await fetch(f);
    if (!r.ok) return false;
    await r.arrayBuffer();
  }
  return true;
}

/** Start loading the detector (e.g. when the scan page opens), so it is cached before it is needed. */
export function preloadBlur(): Promise<ObjectDetector | null> {
  detectorPromise ??= loadDetector().then((d) => {
    if (!d) detectorPromise = null; // try again next time (e.g. once there is signal)
    return d;
  });
  return detectorPromise;
}

function toBase64(buf: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode(...buf.subarray(i, i + 0x8000));
  return btoa(bin);
}

export interface BlurResult {
  base64: string;
  /** Areas blurred; null when the detector could not load (the photo is sent unchanged). */
  regions: number | null;
}

/**
 * Blur the people in one JPEG (base64, no prefix). Photos with nobody in them are returned
 * byte-for-byte unchanged, so they are not re-compressed.
 */
export async function blurPeople(base64: string, mimeType = 'image/jpeg'): Promise<BlurResult> {
  const detector = await preloadBlur();
  if (!detector) return { base64, regions: null };

  const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
  const bitmap = await createImageBitmap(new Blob([bytes], { type: mimeType }));
  const canvas = document.createElement('canvas');
  canvas.width = bitmap.width;
  canvas.height = bitmap.height;
  const ctx = canvas.getContext('2d')!;
  ctx.drawImage(bitmap, 0, 0);
  bitmap.close();

  const people = detector
    .detect(canvas)
    .detections.map((d) => d.boundingBox)
    .filter((b): b is NonNullable<typeof b> => !!b)
    .map((b) => ({ x: b.originX, y: b.originY, w: b.width, h: b.height }));
  if (people.length === 0) return { base64, regions: 0 };

  for (const p of people) pixelate(ctx, blurRegion(p, canvas.width, canvas.height));
  const blob = await new Promise<Blob>((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('encode failed'))), 'image/jpeg', KEYFRAME_QUALITY));
  return { base64: toBase64(new Uint8Array(await blob.arrayBuffer())), regions: people.length };
}

/** Thrown when a photo must be blurred before upload but the blur can't load yet. The upload waits and retries. */
export class BlurUnavailableError extends Error {
  readonly code = 'blur_unavailable';
  constructor() {
    super('blur_unavailable');
  }
}

/**
 * Whether a queued photo still needs blurring before it leaves the phone. Photos checked on the
 * review screen carry `blurredRegions` (0 when nobody was found) and are sent as they are.
 */
export function needsBlurBeforeUpload(frame: { blurredRegions?: number | null }, blurEnabled: boolean): boolean {
  return blurEnabled && typeof frame.blurredRegions !== 'number';
}
