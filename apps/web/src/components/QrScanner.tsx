import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { cameraErrorCode, openRearCamera, stopStream, type CameraError } from '../capture/camera';
import { createQrDecoder } from '../capture/qrDecoder';
import { parseStationToken } from '../lib/qr';

const PAUSE_MS = 150;

/** Scans a QR code inside the app, on any phone with a camera. */
export function QrScanner({ onToken, onClose }: { onToken: (token: string) => void; onClose: () => void }) {
  const { t } = useTranslation();
  const videoRef = useRef<HTMLVideoElement>(null);
  const [error, setError] = useState<CameraError | 'no_reader' | null>(null);
  const onTokenRef = useRef(onToken);
  onTokenRef.current = onToken;

  useEffect(() => {
    let stream: MediaStream | null = null;
    let timer: number | undefined;
    let stopped = false;

    void (async () => {
      // Both at once: asking for the camera right away keeps it tied to the tap that opened the scanner.
      const reader = createQrDecoder().catch(() => null);
      try {
        stream = await openRearCamera();
      } catch (err) {
        if (!stopped) setError(cameraErrorCode(err));
        return;
      }
      if (stopped) return stopStream(stream);
      const video = videoRef.current!;
      video.srcObject = stream;
      await video.play().catch(() => {});
      const decode = await reader;
      if (stopped) return;
      if (!decode) {
        stopStream(stream);
        setError('no_reader');
        return;
      }
      // Look again only after the last look has finished, so a slow phone is never swamped.
      const look = async () => {
        const text = video.readyState >= 2 ? await decode(video).catch(() => null) : null;
        if (stopped) return;
        const token = text ? parseStationToken(text) : null;
        if (token) {
          stopped = true;
          navigator.vibrate?.(60);
          onTokenRef.current(token);
          return;
        }
        timer = window.setTimeout(look, PAUSE_MS);
      };
      void look();
    })();

    return () => {
      stopped = true;
      window.clearTimeout(timer);
      stopStream(stream);
    };
  }, []);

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
      <button type="button" className="btn ghost" onClick={onClose}>
        {t('common.close')}
      </button>
    </div>
  );
}
