import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { cameraErrorCode, openRearCamera, stopStream, type CameraError } from '../capture/camera';
import { parseStationToken } from '../lib/qr';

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

export function barcodeDetectorAvailable(): boolean {
  return typeof window !== 'undefined' && !!window.BarcodeDetector;
}

/**
 * In-app QR scanning where the browser has BarcodeDetector (Chrome on Android).
 * Elsewhere (notably iOS Safari) the printed code is a URL, so the phone's own camera app
 * opens the app directly at the refill route.
 */
export function QrScanner({ onToken, onClose }: { onToken: (token: string) => void; onClose: () => void }) {
  const { t } = useTranslation();
  const videoRef = useRef<HTMLVideoElement>(null);
  const [error, setError] = useState<CameraError | 'no_detector' | null>(barcodeDetectorAvailable() ? null : 'no_detector');
  const doneRef = useRef(false);

  useEffect(() => {
    if (!barcodeDetectorAvailable()) return;
    let stream: MediaStream | null = null;
    let timer: number | null = null;
    let cancelled = false;
    const detector = new window.BarcodeDetector!({ formats: ['qr_code'] });

    openRearCamera()
      .then(async (s) => {
        if (cancelled) return stopStream(s);
        stream = s;
        const video = videoRef.current!;
        video.srcObject = s;
        await video.play().catch(() => {});
        timer = window.setInterval(async () => {
          if (doneRef.current || video.readyState < 2) return;
          try {
            const codes = await detector.detect(video);
            for (const c of codes) {
              const token = parseStationToken(c.rawValue);
              if (token && !doneRef.current) {
                doneRef.current = true;
                navigator.vibrate?.(60);
                onToken(token);
              }
            }
          } catch {
            /* transient detect failure; keep scanning */
          }
        }, 300);
      })
      .catch((err) => setError(cameraErrorCode(err)));

    return () => {
      cancelled = true;
      if (timer !== null) window.clearInterval(timer);
      stopStream(stream);
    };
  }, [onToken]);

  return (
    <div className="scanner">
      {error ? (
        <p className="banner">{t(`scanner.${error}`)}</p>
      ) : (
        <div className="viewfinder">
          <video ref={videoRef} playsInline muted />
          <div className="reticle" aria-hidden />
        </div>
      )}
      <button className="btn ghost" onClick={onClose}>
        {t('common.close')}
      </button>
    </div>
  );
}
