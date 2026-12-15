interface BarcodeDetectorLike {
  detect(source: CanvasImageSource): Promise<Array<{ rawValue: string }>>;
}
declare global {
  interface Window {
    BarcodeDetector?: {
      new (opts: { formats: string[] }): BarcodeDetectorLike;
      getSupportedFormats?: () => Promise<string[]>;
    };
  }
}

/** Reads a QR code from the current video frame; null when there is none. */
export type QrDecoder = (video: HTMLVideoElement) => Promise<string | null>;

/** Longest edge of the picture the script reader looks at: enough for a code at arm's length, and quick on older phones. */
const MAX_EDGE = 720;

async function nativeDecoder(): Promise<QrDecoder | null> {
  const Detector = window.BarcodeDetector;
  if (!Detector) return null;
  try {
    // Some browsers have the API but no QR support behind it.
    if (!(await Detector.getSupportedFormats?.())?.includes('qr_code')) return null;
    const detector = new Detector({ formats: ['qr_code'] });
    return async (video) => (await detector.detect(video)).find((c) => c.rawValue)?.rawValue ?? null;
  } catch {
    return null;
  }
}

async function scriptDecoder(): Promise<QrDecoder> {
  const { default: jsQR } = await import('jsqr');
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  return async (video) => {
    const scale = Math.min(1, MAX_EDGE / Math.max(video.videoWidth, video.videoHeight));
    const w = Math.round(video.videoWidth * scale);
    const h = Math.round(video.videoHeight * scale);
    if (!w || !h) return null;
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    ctx.drawImage(video, 0, 0, w, h);
    return jsQR(ctx.getImageData(0, 0, w, h).data, w, h, { inversionAttempts: 'dontInvert' })?.data || null;
  };
}

/** The browser's own QR reader where it has one (Chrome on Android), otherwise one in JavaScript (iPhone, Firefox). */
export async function createQrDecoder(): Promise<QrDecoder> {
  return (await nativeDecoder()) ?? (await scriptDecoder());
}
