import { useEffect, useSyncExternalStore } from 'react';
import { outbox, type OutboxItem, type SyncResult } from './outbox';

export function useOutbox(): OutboxItem[] {
  return useSyncExternalStore(
    (cb) => outbox.subscribe(cb),
    () => outbox.snapshot(),
  );
}

/** Subscribe to per-item sync results (e.g. to show whether a queued refill was accepted). */
export function useSyncResults(fn: (r: SyncResult) => void): void {
  useEffect(() => outbox.onResult(fn), [fn]);
}
