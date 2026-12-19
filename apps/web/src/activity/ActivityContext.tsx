import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import type { AppMode, CamelSightingResponse, LngLat, MySummary } from '@app/shared';
import { checkinExpired } from '@app/shared';
import { api, paths } from '../api/client';
import { devSettings, useDevSettings } from '../dev/settings';
import { saved } from '../lib/offline';
import { readLocal, writeLocal } from '../lib/storage';
import { useRuntime } from '../profile/RuntimeContext';
import { outbox, type OutboxItem, type SyncResult } from '../sync/outbox';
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
  /** Says whether a queued item was really sent or is waiting for signal. A refusal has its own message. */
  notifyOutcome: (item: OutboxItem, sentKey: string, waitingKey: string) => Promise<void>;
  dismiss: (id: string) => void;
}

const Ctx = createContext<ActivityState | null>(null);
/** Dev mode's check-ins are its own, like its refills and scans. */
const checkinKey = (mode: AppMode, regionId: string) => `checkin:${mode === 'dev' ? 'dev:' : ''}${regionId}`;
const READY_KEY = 'saved:ready';

function readCheckin(mode: AppMode, regionId: string): LocalCheckin | null {
  try {
    const raw = readLocal(checkinKey(mode, regionId));
    const ci = raw ? (JSON.parse(raw) as LocalCheckin) : null;
    return ci && !checkinExpired(ci.checkedInAt) ? ci : null;
  } catch {
    return null;
  }
}

/** Server activity for the current region, merged with what is still waiting in the outbox. */
export function ActivityProvider({ children }: { children: ReactNode }) {
  const { resolution, offlineReady } = useRuntime();
  const { mode } = useDevSettings();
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
        saved.saveSummary(mode, regionId, s);
        if (devSettings.get().mode === mode) setSummary(s);
      })
      .catch(() => {
        /* offline or server down: keep the last summary */
      });
  }, [regionId, mode]);

  useEffect(() => {
    setSummary(regionId ? saved.summary(mode, regionId) : null);
    setCheckin(regionId ? readCheckin(mode, regionId) : null);
    refreshSummary();
    const t = window.setInterval(() => {
      if (document.visibilityState === 'visible') refreshSummary();
    }, SUMMARY_POLL_MS);
    return () => window.clearInterval(t);
  }, [regionId, mode, refreshSummary]);

  // Adopt the server's check-in when there is no local one (e.g. after reinstalling the PWA).
  useEffect(() => {
    if (!regionId || checkin || !summary?.checkin || checkinExpired(summary.checkin.checkedInAt)) return;
    const adopted: LocalCheckin = { ...summary.checkin, regionId };
    setCheckin(adopted);
    writeLocal(checkinKey(mode, regionId), JSON.stringify(adopted));
  }, [summary, checkin, regionId, mode]);

  const notify = useCallback((n: Omit<Notice, 'id'>) => {
    const id = crypto.randomUUID();
    setNotices((prev) => [...prev.slice(-2), { ...n, id }]);
    window.setTimeout(() => setNotices((prev) => prev.filter((x) => x.id !== id)), 6000);
  }, []);
  const notifyOutcome = useCallback(
    async (item: OutboxItem, sentKey: string, waitingKey: string) => {
      const outcome = await outbox.outcome(item.id);
      if (outcome !== 'refused') notify({ tone: 'ok', key: outcome === 'sent' ? sentKey : waitingKey });
    },
    [notify],
  );
  const dismiss = useCallback((id: string) => setNotices((prev) => prev.filter((x) => x.id !== id)), []);

  // Tell people once that they can now lose signal.
  useEffect(() => {
    if (!offlineReady || readLocal(READY_KEY)) return;
    writeLocal(READY_KEY, '1');
    notify({ tone: 'ok', key: 'status.offlineReady' });
  }, [offlineReady, notify]);

  const onResult = useCallback(
    (r: SyncResult) => {
      if (r.item.kind === 'refill' && r.ok) {
        const res = r.response as { accepted: boolean; reason: string | null; duplicate?: boolean };
        if (!res.duplicate) notify(res.accepted ? { tone: 'ok', key: 'refill.accepted' } : { tone: 'warn', key: `refill.reason.${res.reason}` });
      } else if (r.item.kind === 'submission' && r.ok) {
        notify({ tone: 'ok', key: 'clean.uploaded' });
      } else if (r.item.kind === 'camel_sighting' && r.ok) {
        const { stored, reason } = r.response as CamelSightingResponse;
        if (!stored) notify({ tone: 'warn', key: `camel.reason.${reason}` });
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
      writeLocal(checkinKey(mode, regionId), JSON.stringify(ci));
      setCheckin(ci);
      return ci;
    },
    [regionId, mode],
  );

  const clearCheckin = useCallback(() => {
    if (!regionId) return;
    writeLocal(checkinKey(mode, regionId), '');
    setCheckin(null);
  }, [regionId, mode]);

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
      notifyOutcome,
      dismiss,
    }),
    [summary, refreshSummary, checkin, checkIn, clearCheckin, items, notices, notify, notifyOutcome, dismiss],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useActivity(): ActivityState {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error('useActivity must be used inside ActivityProvider');
  return ctx;
}
