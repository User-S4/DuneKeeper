import { useCallback } from 'react';
import { paths } from '../api/client';
import { areaMessage, useRuntime } from '../profile/RuntimeContext';
import { outbox } from '../sync/outbox';
import { useActivity } from './ActivityContext';

/** Queue a refill for the scanned station token, tagged with the device's current location. */
export function useLogRefill() {
  const { resolution, fix } = useRuntime();
  const { notify } = useActivity();
  const regionId = resolution?.region?.id ?? null;

  return useCallback(
    async (qrToken: string) => {
      if (!regionId) {
        notify({ tone: 'warn', key: areaMessage(resolution) });
        return false;
      }
      // A refill only counts next to the station, so one without a position would be refused later.
      if (!fix) {
        notify({ tone: 'warn', key: 'refill.noFix' });
        return false;
      }
      await outbox.enqueue('refill', regionId, paths.refills(regionId), {
        clientId: crypto.randomUUID(),
        qrToken,
        scannedAt: new Date().toISOString(),
        location: fix.position,
        accuracy: fix.accuracy,
      });
      if (!navigator.onLine) notify({ tone: 'ok', key: 'refill.queued' });
      return true;
    },
    [regionId, resolution, fix, notify],
  );
}
