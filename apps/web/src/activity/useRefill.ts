import { useCallback } from 'react';
import { paths } from '../api/client';
import { useRuntime } from '../profile/RuntimeContext';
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
        notify({ tone: 'warn', key: 'status.outsideArea' });
        return false;
      }
      await outbox.enqueue('refill', regionId, paths.refills(regionId), {
        clientId: crypto.randomUUID(),
        qrToken,
        scannedAt: new Date().toISOString(),
        location: fix?.position,
        accuracy: fix?.accuracy,
      });
      if (!navigator.onLine) notify({ tone: 'ok', key: 'refill.queued' });
      return true;
    },
    [regionId, fix, notify],
  );
}
