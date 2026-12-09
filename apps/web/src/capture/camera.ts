export type CameraError = 'denied' | 'unavailable' | 'insecure';

/**
 * Open the rear camera as a live stream. There is deliberately no file or gallery input
 * anywhere in the app: frames only ever come from this stream (or the simulated camera).
 */
export async function openRearCamera(): Promise<MediaStream> {
  if (!window.isSecureContext) throw Object.assign(new Error('insecure'), { code: 'insecure' as CameraError });
  if (!navigator.mediaDevices?.getUserMedia) throw Object.assign(new Error('unavailable'), { code: 'unavailable' as CameraError });
  try {
    return await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } },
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

/** Longest edge of an encoded keyframe. Keeps uploads small on weak desert signal. */
export const KEYFRAME_MAX_EDGE = 1024;
export const KEYFRAME_QUALITY = 0.72;

/** Draw a video/canvas source into a downsized JPEG and return base64 (no data-URL prefix). */
export async function encodeKeyframe(source: HTMLVideoElement | HTMLCanvasElement): Promise<{ base64: string; bytes: number }> {
  const w = source instanceof HTMLVideoElement ? source.videoWidth : source.width;
  const h = source instanceof HTMLVideoElement ? source.videoHeight : source.height;
  if (!w || !h) throw new Error('source not ready');
  const scale = Math.min(1, KEYFRAME_MAX_EDGE / Math.max(w, h));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(w * scale);
  canvas.height = Math.round(h * scale);
  canvas.getContext('2d')!.drawImage(source, 0, 0, canvas.width, canvas.height);
  const blob = await new Promise<Blob>((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('encode failed'))), 'image/jpeg', KEYFRAME_QUALITY),
  );
  const buf = new Uint8Array(await blob.arrayBuffer());
  let bin = '';
  for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode(...buf.subarray(i, i + 0x8000));
  return { base64: btoa(bin), bytes: buf.length };
}
