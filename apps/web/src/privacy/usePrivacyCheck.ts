import { useEffect, useState } from 'react';
import type { CapturedFrame } from '../capture/useCampsiteCapture';
import { blurPeople } from './blur';

export type PrivacyState =
  | { status: 'off' } //                       dev mode: blur switched off
  | { status: 'checking'; done: number } //    running on the phone
  | { status: 'done'; frames: CapturedFrame[]; peopleFrames: number }
  | { status: 'unavailable' }; //              the blur could not load (e.g. first scan, offline)

/**
 * Blur the people in a finished scan on the phone, before the camper decides to send it.
 * Photos are replaced by their blurred versions, so unblurred photos are never queued or stored.
 * When the blur can't load, the photos are blurred later, just before upload (see sync/outbox.ts).
 */
export function usePrivacyCheck(frames: CapturedFrame[], active: boolean, enabled: boolean): PrivacyState {
  const [state, setState] = useState<PrivacyState>({ status: 'checking', done: 0 });

  useEffect(() => {
    if (!active) return;
    if (!enabled) {
      setState({ status: 'off' });
      return;
    }
    let cancelled = false;
    setState({ status: 'checking', done: 0 });
    (async () => {
      const out: CapturedFrame[] = [];
      let peopleFrames = 0;
      for (const [i, f] of frames.entries()) {
        const r = await blurPeople(f.imageBase64, f.mimeType);
        if (cancelled) return;
        if (r.regions === null) return setState({ status: 'unavailable' });
        if (r.regions > 0) peopleFrames++;
        out.push(
          r.regions > 0
            ? { ...f, imageBase64: r.base64, mimeType: 'image/jpeg', blurredRegions: r.regions, previewUrl: `data:image/jpeg;base64,${r.base64}` }
            : { ...f, blurredRegions: 0 },
        );
        setState({ status: 'checking', done: i + 1 });
      }
      setState({ status: 'done', frames: out, peopleFrames });
    })();
    return () => {
      cancelled = true;
    };
  }, [frames, active, enabled]);

  return state;
}
