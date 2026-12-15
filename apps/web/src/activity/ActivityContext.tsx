import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import type { LngLat, MySummary } from '@app/shared';
import { api, paths } from '../api/client';
import { saved } from '../lib/offline';
import { readLocal, writeLocal } from '../lib/storage';
import { useRuntime } from '../profile/RuntimeContext';
import { outbox, type SyncResult } from '../sync/outbox';
import { useOutbox, useSyncResults } from '../sync/useOutbox';

const SUMMARY_POLL_MS = 20_000;

export interface LocalCheckin {
  clientId: string;
  regionId: string;
  location: LngLat;
  checkedInAt: string;
}

export interface Notice {
  id: string;
  tone: 'ok' | 'warn' | 'error';
  /** i18n key plus params. */
  key: string;
  params?: Record<string, string | number>;
}

interface ActivityState {
  summary: MySummary | null;
  refreshSummary: () => void;
  checkin: LocalCheckin | null;
  checkIn: (location: LngLat, accuracy?: number) => Promise<LocalCheckin>;
  clearCheckin: () => void;
  pendingCount: number;
  failedCount: number;
  notices: Notice[];
  notify: (n: Omit<Notice, 'id'>) => void;
  dismiss: (id: string) => void;
}

const Ctx = createContext<ActivityState | null>(null);
const checkinKey = (regionId: string) => `checkin:${regionId}`;

function readCheckin(regionId: string): LocalCheckin | null {
  try {
    const raw = readLocal(checkinKey(regionId));
    return raw ? (JSON.parse(raw) as LocalCheckin) : null;
  } catch {
    return null;
  }
}

/** Server activity for the current region, merged with what is still waiting in the outbox. */
export function ActivityProvider({ children }: { children: ReactNode }) {
  const { resolution } = useRuntime();
  const regionId = resolution?.region?.id ?? null;
  const items = useOutbox();
  const [summary, setSummary] = useState<MySummary | null>(null);
  const [checkin, setCheckin] = useState<LocalCheckin | null>(null);
  const [notices, setNotices] = useState<Notice[]>([]);

  useEffect(() => {
    outbox.start();
  }, []);

  const refreshSummary = useCallback(() => {
    if (!regionId || !navigator.onLine) return;
    api
      .me(regionId)
      .then((s) => {
        setSummary(s);
        saved.saveSummary(regionId, s);
      })
      .catch(() => {
        /* offline or server down: keep the last summary */
      });
  }, [regionId]);

  useEffect(() => {
    setSummary(regionId ? saved.summary(regionId) : null);
    setCheckin(regionId ? readCheckin(regionId) : null);
    refreshSummary();
    const t = window.setInterval(() => {
      if (document.visibilityState === 'visible') refreshSummary();
    }, SUMMARY_POLL_MS);
    return () => window.clearInterval(t);
  }, [regionId, refreshSummary]);

  // Adopt the server's check-in when there is no local one (e.g. after reinstalling the PWA).
  useEffect(() => {
    if (!regionId || checkin || !summary?.checkin) return;
    const adopted: LocalCheckin = { ...summary.checkin, regionId };
    setCheckin(adopted);
    writeLocal(checkinKey(regionId), JSON.stringify(adopted));
  }, [summary, checkin, regionId]);

  const notify = useCallback((n: Omit<Notice, 'id'>) => {
    const id = crypto.randomUUID();
    setNotices((prev) => [...prev.slice(-2), { ...n, id }]);
    window.setTimeout(() => setNotices((prev) => prev.filter((x) => x.id !== id)), 6000);
  }, []);
  const dismiss = useCallback((id: string) => setNotices((prev) => prev.filter((x) => x.id !== id)), []);

  const onResult = useCallback(
    (r: SyncResult) => {
      if (r.item.kind === 'refill' && r.ok) {
        const res = r.response as { accepted: boolean; reason: string | null; duplicate?: boolean };
        if (!res.duplicate) notify(res.accepted ? { tone: 'ok', key: 'refill.accepted' } : { tone: 'warn', key: `refill.reason.${res.reason}` });
      } else if (r.item.kind === 'submission' && r.ok) {
        notify({ tone: 'ok', key: 'clean.uploaded' });
      } else if (!r.ok) {
        notify({ tone: 'error', key: 'sync.failedItem', params: { kind: r.item.kind } });
      }
      refreshSummary();
    },
    [notify, refreshSummary],
  );
  useSyncResults(onResult);

  const checkIn = useCallback(
    async (location: LngLat, accuracy?: number) => {
      if (!regionId) throw new Error('no region');
      const ci: LocalCheckin = { clientId: crypto.randomUUID(), regionId, location, checkedInAt: new Date().toISOString() };
      await outbox.enqueue('checkin', regionId, paths.checkins(regionId), {
        clientId: ci.clientId,
        location,
        accuracy,
        checkedInAt: ci.checkedInAt,
      });
      writeLocal(checkinKey(regionId), JSON.stringify(ci));
      setCheckin(ci);
      return ci;
    },
    [regionId],
  );

  const clearCheckin = useCallback(() => {
    if (!regionId) return;
    writeLocal(checkinKey(regionId), '');
    setCheckin(null);
  }, [regionId]);

  const value = useMemo<ActivityState>(
    () => ({
      summary,
      refreshSummary,
      checkin,
      checkIn,
      clearCheckin,
      pendingCount: items.filter((i) => i.state === 'pending').length,
      failedCount: items.filter((i) => i.state === 'failed').length,
      notices,
      notify,
      dismiss,
    }),
    [summary, refreshSummary, checkin, checkIn, clearCheckin, items, notices, notify, dismiss],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useActivity(): ActivityState {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error('useActivity must be used inside ActivityProvider');
  return ctx;
}
