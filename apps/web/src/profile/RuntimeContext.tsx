import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { effectiveProfile, haversineMeters, pointInArea, type CamelSighting, type CamelSightingInput, type CamelSightingResponse, type LngLat, type PoiView } from '@app/shared';
import { devSettings, useDevSettings } from '../dev/settings';
import { ApiError, api, type RegionResolution, type RuntimeConfig, type ServerConfig } from '../api/client';
import { queuedCamel, queuedPoint, resolveOffline, saved, withQueued, withQueuedCamels } from '../lib/offline';
import { DeviceLocationSource, SimulatedLocationSource, type Fix, type LocationError, type LocationSource } from '../location/sources';
import { prepareOffline } from '../map/offlineMap';
import type { SyncResult } from '../sync/outbox';
import { useOutbox, useSyncResults } from '../sync/useOutbox';

interface RuntimeState {
  config: RuntimeConfig | null;
  configError: string | null;
  fix: Fix | null;
  locationError: LocationError | null;
  resolution: RegionResolution | null;
  /** The area's points, including ones added on this phone and not sent yet. */
  pois: PoiView[];
  /** Camels seen in the area, including sightings not sent yet. */
  camels: CamelSighting[];
  /** Everything needed without signal is on the phone. */
  offlineReady: boolean;
  /** Sim profile only: teleport the simulated device. */
  simMoveTo: ((pt: LngLat) => void) | null;
}

const RuntimeCtx = createContext<RuntimeState | null>(null);

/** Ask for the area again after moving this far, or after this long. */
const RECHECK_M = 200;
const RECHECK_MS = 60_000;
/** Refresh everything when the app is used again after this long. */
const STALE_MS = 60_000;

/** How long to wait for GPS before showing the last known position. */
const POSITION_WAIT_MS = 6_000;

/** The message for a place without an area. */
export const areaMessage = (r: RegionResolution | null) => (!r ? 'status.locating' : r.match === 'unknown' ? 'status.notSaved' : 'status.outsideArea');

/** Counts up when there is signal again, or when the app is reopened after a while: time to refresh what is shown. */
function useRefreshTick(): number {
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let last = Date.now();
    const bump = () => {
      last = Date.now();
      setTick((n) => n + 1);
    };
    const onVisible = () => {
      if (document.visibilityState === 'visible' && Date.now() - last > STALE_MS) bump();
    };
    window.addEventListener('online', bump);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.removeEventListener('online', bump);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, []);
  return tick;
}

export function RuntimeProvider({ children }: { children: ReactNode }) {
  // Everything starts from what was saved last time, so the app opens the same with or without signal.
  const [serverConfig, setServerConfig] = useState<ServerConfig | null>(saved.config);
  const dev = useDevSettings();
  const tick = useRefreshTick();
  // The profile in effect is the server's (dashboard settings included) with this phone's mode applied.
  const config = useMemo<RuntimeConfig | null>(() => {
    if (!serverConfig) return null;
    const settings = serverConfig.devAllowed ? dev : null;
    return { ...serverConfig, serverProfile: serverConfig.profile, profile: effectiveProfile(serverConfig.profile, settings, serverConfig.settings) };
  }, [serverConfig, dev]);
  const locationKind = config?.profile.location;
  const devMode = !!serverConfig?.devAllowed && dev.mode === 'dev';
  // Dev mode works anywhere on a test server, like the server's own answer.
  const testAreas = serverConfig?.profile.regionFallback === 'adhoc' && (devMode || !!serverConfig.testAreas);

  const [configError, setConfigError] = useState<string | null>(null);
  const [fix, setFix] = useState<Fix | null>(null);
  const [areasSaved, setAreasSaved] = useState(false);
  const [offlineReady, setOfflineReady] = useState(false);
  const [locationError, setLocationError] = useState<LocationError | null>(null);
  const [resolution, setResolution] = useState<RegionResolution | null>(() => {
    const last = saved.last();
    return last?.match === 'adhoc' && !testAreas ? null : last;
  });
  const [serverPois, setServerPois] = useState<PoiView[]>([]);
  const [serverCamels, setServerCamels] = useState<CamelSighting[]>([]);
  const queue = useOutbox();
  const sourceRef = useRef<LocationSource | null>(null);

  const show = useCallback((r: RegionResolution) => {
    setResolution(r);
    if (r.region) saved.saveLast(r);
  }, []);

  useEffect(() => {
    api
      .config()
      .then((c) => {
        setServerConfig(c);
        saved.saveConfig(c);
        setConfigError(null);
      })
      .catch((e: unknown) => setConfigError(e instanceof Error ? e.message : String(e)));
    // Keep every service area on the phone, for campers who open the app before driving out of signal.
    api
      .offlineAreas()
      .then((r) => {
        saved.saveAreas(dev.mode, r.areas);
        setAreasSaved(true);
      })
      .catch(() => {
        /* the copy from last time stays */
      });
  }, [tick, dev.mode]);

  // The password may have been changed on the server since it was entered here.
  useEffect(() => {
    if (!devMode || devSettings.needsPassword()) return; // run out: dev/settings.ts handles it
    api.devOptions().catch((e: unknown) => {
      if (e instanceof ApiError && e.status === 401) devSettings.lock();
    });
  }, [devMode, tick]);

  // Start the location source the profile asks for.
  useEffect(() => {
    if (!locationKind) return;
    const source: LocationSource = locationKind === 'simulated' ? new SimulatedLocationSource() : new DeviceLocationSource();
    sourceRef.current = source;
    source.start(
      (f) => {
        setFix((prev) => (f.old && prev && !prev.old ? prev : f));
        if (f.old) return;
        setLocationError(null);
        // Once a minute is plenty for a position that is only a fallback.
        if (!f.simulated && f.timestamp - (saved.position()?.timestamp ?? 0) > 60_000) saved.savePosition(f);
      },
      setLocationError,
    );
    // Without GPS yet (indoors, or just after losing signal), carry on from where the phone last was.
    const waiting = window.setTimeout(() => {
      const last = locationKind === 'device' ? saved.position() : null;
      if (last) setFix((prev) => prev ?? { ...last, old: true });
    }, POSITION_WAIT_MS);

    if (source instanceof SimulatedLocationSource) {
      // The sim server always falls back to the demo region; drop the device at its centre.
      api
        .resolveRegion(null)
        .catch(() => saved.last())
        .then((r) => {
          if (r?.region) {
            show(r);
            return source.moveTo(r.region.center);
          }
          // Other servers have no area without a position: start in the demo area, like the sim.
          const known = saved.areas().find((a) => a.kind === 'demo')?.center;
          if (known) return source.moveTo(known);
          return api.offlineAreas().then(
            (o) => {
              const at = o.areas.find((a) => a.region.kind === 'demo')?.region.center;
              if (at && sourceRef.current === source) source.moveTo(at);
            },
            () => {},
          );
        });
    }
    return () => {
      window.clearTimeout(waiting);
      source.stop();
    };
  }, [locationKind, show]);

  // Find the area the phone is in: at once from what is saved, then from the server when there is signal.
  const asked = useRef<{ key: string; at: LngLat; time: number; answered: boolean } | null>(null);
  const latest = useRef({ resolution, fix, mode: dev.mode });
  latest.current = { resolution, fix, mode: dev.mode };
  const key = `${dev.mode}:${tick}`;
  const ready = !!config;
  useEffect(() => {
    if (!ready || !fix) return;
    const pt = fix.position;
    const current = resolution?.region ?? null;
    const here = (!!current && pointInArea(pt, current.boundary)) || resolution?.match === 'fallback-demo';
    const prev = asked.current?.key === key ? asked.current : null;
    if (prev && here && prev.answered) return;
    if (prev && haversineMeters(prev.at, pt) < RECHECK_M && Date.now() - prev.time < RECHECK_MS) return;
    const mine = { key, at: pt, time: Date.now(), answered: false };
    asked.current = mine;

    /** Test areas follow the first position; stay in the current one while inside it, so check-ins and points don't move away. */
    const apply = (r: RegionResolution) => {
      const cur = latest.current.resolution;
      if (r.match === 'adhoc' && cur?.match === 'adhoc' && cur.region && pointInArea(pt, cur.region.boundary)) return;
      show(r);
    };
    const local = resolveOffline(pt, testAreas);
    if (!navigator.onLine) return apply(local);
    // Don't keep someone waiting on a weak connection; the server's answer corrects this if needed.
    if (local.match === 'contains' || (local.region && !current)) apply(local);
    api
      .resolveRegion(pt)
      .then((r) => {
        mine.answered = true;
        if (asked.current !== mine) return;
        saved.saveAnswer(pt, r);
        apply(r);
      })
      .catch(() => asked.current === mine && apply(local));
  }, [ready, fix, resolution, key, testAreas, show]);

  const regionId = resolution?.region?.id ?? null;

  const refreshPois = useCallback(() => {
    if (!regionId) return;
    api
      .pois(regionId)
      .then((r) => {
        saved.savePoints(dev.mode, regionId, r.pois);
        if (latest.current.resolution?.region?.id === regionId && latest.current.mode === dev.mode) setServerPois(r.pois);
      })
      .catch(() => {
        /* no signal: the saved points stay */
      });
  }, [regionId, dev.mode]);

  useEffect(() => setServerPois((regionId && saved.points(dev.mode, regionId)) || []), [regionId, dev.mode]);
  useEffect(refreshPois, [refreshPois, tick]);

  const refreshCamels = useCallback(() => {
    if (!regionId) return;
    api
      .camels(regionId)
      .then((r) => {
        saved.saveCamels(dev.mode, regionId, r.camels);
        if (latest.current.resolution?.region?.id === regionId && latest.current.mode === dev.mode) setServerCamels(r.camels);
      })
      .catch(() => {
        /* no signal: the saved sightings stay */
      });
  }, [regionId, dev.mode]);
  useEffect(() => setServerCamels((regionId && saved.camels(dev.mode, regionId)) || []), [regionId, dev.mode]);
  useEffect(refreshCamels, [refreshCamels, tick]);

  // New points and reports change what the map shows once they reach the server.
  const onResult = useCallback(
    (r: SyncResult) => {
      if (r.ok && r.item.kind === 'camel_sighting') {
        const mine = latest.current.mode === 'dev' || r.item.dev?.mode !== 'dev';
        if (mine && (r.response as CamelSightingResponse).stored) setServerCamels((prev) => [...prev, queuedCamel(r.item.body as CamelSightingInput)]);
        return refreshCamels();
      }
      if (!r.ok || (r.item.kind !== 'poi_report' && r.item.kind !== 'community_poi')) return;
      // Keep showing a point between leaving the queue and the refreshed list.
      if (r.item.kind === 'community_poi' && (latest.current.mode === 'dev' || r.item.dev?.mode !== 'dev')) setServerPois((prev) => [...prev, queuedPoint(r.item.body as Parameters<typeof queuedPoint>[0])]);
      refreshPois();
    },
    [refreshPois, refreshCamels],
  );
  useSyncResults(onResult);
  const pois = useMemo(() => withQueued(serverPois, queue, dev.mode), [serverPois, queue, dev.mode]);
  const camels = useMemo(() => withQueuedCamels(serverCamels, queue, dev.mode), [serverCamels, queue, dev.mode]);

  // Save the maps and the rest of what a scan needs while there is signal.
  const region = resolution?.region ?? null;
  const resolved = resolution !== null;
  // A new spot every 3 km or so.
  const spot = fix && fix.position.map((v) => Math.round(v / 0.03)).join();
  useEffect(() => {
    // Before the area is known there is nothing to call ready.
    if (!areasSaved || !resolved) return;
    let current = true;
    void prepareOffline(region, latest.current.fix?.position ?? null, saved.areas()).then((ok) => {
      if (current && ok !== null) setOfflineReady(ok);
    });
    return () => {
      current = false;
    };
    // Once per area, spot and refresh, not on every step.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [regionId, resolved, spot, tick, areasSaved]);

  const simMoveTo = useMemo(() => {
    if (config?.profile.location !== 'simulated') return null;
    return (pt: LngLat) => (sourceRef.current as SimulatedLocationSource | null)?.moveTo(pt);
  }, [config]);

  const value: RuntimeState = { config, configError, fix, locationError, resolution, pois, camels, offlineReady, simMoveTo };
  return <RuntimeCtx.Provider value={value}>{children}</RuntimeCtx.Provider>;
}

export function useRuntime(): RuntimeState {
  const ctx = useContext(RuntimeCtx);
  if (!ctx) throw new Error('useRuntime must be used inside RuntimeProvider');
  return ctx;
}
