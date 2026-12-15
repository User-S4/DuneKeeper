export type CameraError = 'denied' | 'unavailable' | 'insecure';

/**
 * Open the rear camera as a live stream. Camper scans never accept files or gallery photos:
 * their frames only come from this stream (or the simulated camera). The staff-only photo
 * test reads files, but it never creates a submission or earns rewards.
 */
export async function openRearCamera(opts: { aspect?: '16:9' | '4:3' } = {}): Promise<MediaStream> {
  // The guided scan uses 4:3: held upright, that keeps the sensor's full height and more width than a cropped 16:9 stream.
  const size = opts.aspect === '4:3' ? { width: { ideal: 1920 }, height: { ideal: 1440 }, aspectRatio: { ideal: 4 / 3 } } : { width: { ideal: 1280 }, height: { ideal: 720 } };
  if (!window.isSecureContext) throw Object.assign(new Error('insecure'), { code: 'insecure' as CameraError });
  if (!navigator.mediaDevices?.getUserMedia) throw Object.assign(new Error('unavailable'), { code: 'unavailable' as CameraError });
  try {
    return await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: { facingMode: { ideal: 'environment' }, ...size },
    });
  } catch (err) {
    const name = err instanceof DOMException ? err.name : '';
    const code: CameraError = name === 'NotAllowedError' || name === 'SecurityError' ? 'denied' : 'unavailable';
    throw Object.assign(new Error(code), { code });
  }
}

export function cameraErrorCode(err: unknown): CameraError {
  return ((err as { code?: CameraError })?.code ?? 'unavailable') as CameraError;
}

export function stopStream(stream: MediaStream | null): void {
  stream?.getTracks().forEach((t) => t.stop());
}

/**
 * Longest edge of an encoded keyframe. At 1600 px a bottle cap two metres away is about 14 px wide,
 * enough for the AI to see; at 1024 px it was 9 and often missed. Larger still finds little more and
 * makes uploads heavy on weak desert signal.
 */
export const KEYFRAME_MAX_EDGE = 1600;
export const KEYFRAME_QUALITY = 0.72;
/** Very detailed ground (gravel, dry grass) makes large files: those are compressed harder. */
const KEYFRAME_MAX_BYTES = 600_000;
const KEYFRAME_LOW_QUALITY = 0.5;

/** Draw a video/canvas source into a downsized JPEG and return base64 (no data-URL prefix). */
export async function encodeKeyframe(source: HTMLVideoElement | HTMLCanvasElement): Promise<{ base64: string; bytes: number }> {
  const w = source instanceof HTMLVideoElement ? source.videoWidth : source.width;
  const h = source instanceof HTMLVideoElement ? source.videoHeight : source.height;
  return encodeDrawable(source, w, h);
}

/** Downsize any drawable to the keyframe size and encode it as JPEG, exactly as live scans are. */
export async function encodeDrawable(source: CanvasImageSource, w: number, h: number): Promise<{ base64: string; bytes: number }> {
  if (!w || !h) throw new Error('source not ready');
  const scale = Math.min(1, KEYFRAME_MAX_EDGE / Math.max(w, h));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(w * scale);
  canvas.height = Math.round(h * scale);
  canvas.getContext('2d')!.drawImage(source, 0, 0, canvas.width, canvas.height);
  const encode = (quality: number) =>
    new Promise<Blob>((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('encode failed'))), 'image/jpeg', quality));
  let blob = await encode(KEYFRAME_QUALITY);
  if (blob.size > KEYFRAME_MAX_BYTES) blob = await encode(KEYFRAME_LOW_QUALITY);
  const buf = new Uint8Array(await blob.arrayBuffer());
  let bin = '';
  for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode(...buf.subarray(i, i + 0x8000));
  return { base64: btoa(bin), bytes: buf.length };
}
