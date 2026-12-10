import { encodeDrawable } from './camera';

/** A photo or video frame prepared for the staff photo test, at the same size and quality as live scans. */
export interface PreparedFrame {
  id: string;
  label: string;
  base64: string;
  bytes: number;
  previewUrl: string;
}

export type PrepareError = 'unsupported' | 'video_unreadable';

const prepared = (label: string, enc: { base64: string; bytes: number }): PreparedFrame => ({
  id: crypto.randomUUID(),
  label,
  ...enc,
  previewUrl: `data:image/jpeg;base64,${enc.base64}`,
});

/** Decode a photo (honouring its EXIF rotation) and re-encode it as a keyframe. */
export async function frameFromImage(file: File): Promise<PreparedFrame> {
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
  } catch {
    // HEIC photos from iPhones decode in Safari but not in most other browsers.
    throw Object.assign(new Error('unsupported'), { code: 'unsupported' as PrepareError });
  }
  try {
    return prepared(file.name, await encodeDrawable(bitmap, bitmap.width, bitmap.height));
  } finally {
    bitmap.close();
  }
}

function once(target: EventTarget, ok: string, timeoutMs = 15_000): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = window.setTimeout(() => done(new Error('timeout')), timeoutMs);
    const onOk = () => done();
    const onErr = () => done(new Error('error'));
    function done(err?: Error) {
      window.clearTimeout(timer);
      target.removeEventListener(ok, onOk);
      target.removeEventListener('error', onErr);
      if (err) reject(err);
      else resolve();
    }
    target.addEventListener(ok, onOk);
    target.addEventListener('error', onErr);
  });
}

function formatTime(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${String(s).padStart(2, '0')}`;
}

/**
 * Pull evenly spaced frames out of a video, the way a 360° pan is sampled live.
 * The first and last few percent are skipped, since they are usually the phone being raised or lowered.
 */
export async function framesFromVideo(file: File, count: number, onProgress?: (done: number) => void): Promise<PreparedFrame[]> {
  const url = URL.createObjectURL(file);
  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.preload = 'auto';
  video.src = url;
  try {
    try {
      await once(video, 'loadeddata');
    } catch {
      throw Object.assign(new Error('video_unreadable'), { code: 'video_unreadable' as PrepareError });
    }
    const duration = video.duration;
    if (!Number.isFinite(duration) || duration <= 0) throw Object.assign(new Error('video_unreadable'), { code: 'video_unreadable' as PrepareError });
    const start = duration * 0.05;
    const span = duration * 0.9;
    const out: PreparedFrame[] = [];
    for (let i = 0; i < count; i++) {
      const t = count === 1 ? duration / 2 : start + (span * i) / (count - 1);
      video.currentTime = t;
      await once(video, 'seeked');
      out.push(prepared(`${file.name} @ ${formatTime(t)}`, await encodeDrawable(video, video.videoWidth, video.videoHeight)));
      onProgress?.(i + 1);
    }
    return out;
  } finally {
    video.removeAttribute('src');
    video.load();
    URL.revokeObjectURL(url);
  }
}

export function prepareErrorCode(err: unknown): PrepareError {
  return ((err as { code?: PrepareError })?.code ?? 'unsupported') as PrepareError;
}
