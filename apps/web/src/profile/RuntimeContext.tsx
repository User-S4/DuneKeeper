import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { effectiveProfile, haversineMeters, pointInArea, type LngLat, type PoiView } from '@app/shared';
import { devSettings, useDevSettings } from '../dev/settings';
import { ApiError, api, type RegionResolution, type RuntimeConfig, type ServerConfig } from '../api/client';
import { queuedPoint, resolveOffline, saved, withQueued } from '../lib/offline';
import { DeviceLocationSource, SimulatedLocationSource, type Fix, type LocationError, type LocationSource } from '../location/sources';
import { saveMapAround } from '../map/offlineMap';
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
  /** Sim profile only: teleport the simulated device. */
  simMoveTo: ((pt: LngLat) => void) | null;
}

const RuntimeCtx = createContext<RuntimeState | null>(null);

/** Ask for the area again after moving this far, or after this long. */
const RECHECK_M = 200;
const RECHECK_MS = 60_000;
/** Refresh everything when the app is used again after this long. */
const STALE_MS = 60_000;

/** The message for a place without an area. */
export const areaMessage = (r: RegionResolution | null) => (r?.match === 'unknown' ? 'status.notSaved' : 'status.outsideArea');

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
  const [locationError, setLocationError] = useState<LocationError | null>(null);
  const [resolution, setResolution] = useState<RegionResolution | null>(() => {
    const last = saved.last();
    return last?.match === 'adhoc' && !testAreas ? null : last;
  });
  const [serverPois, setServerPois] = useState<PoiView[]>([]);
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
      .then((r) => saved.saveAreas(r.areas))
      .catch(() => {
        /* the copy from last time stays */
      });
  }, [tick]);

  // The password may have been changed on the server since it was entered here.
  useEffect(() => {
    if (!devMode) return;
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
        setFix(f);
        setLocationError(null);
      },
      setLocationError,
    );

    if (source instanceof SimulatedLocationSource) {
      // Sim: the server always falls back to the demo region; drop the device at its centre.
      api
        .resolveRegion(null)
        .catch(() => saved.last())
        .then((r) => {
          if (!r?.region) return;
          show(r);
          source.moveTo(r.region.center);
        });
    }
    return () => source.stop();
  }, [locationKind, show]);

  // Find the area the phone is in: at once from what is saved, then from the server when there is signal.
  const asked = useRef<{ key: string; at: LngLat; time: number; answered: boolean } | null>(null);
  const latest = useRef({ resolution, fix });
  latest.current = { resolution, fix };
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
    if (local.match === 'contains') apply(local);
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
        saved.savePoints(regionId, r.pois);
        if (latest.current.resolution?.region?.id === regionId) setServerPois(r.pois);
      })
      .catch(() => {
        /* no signal: the saved points stay */
      });
  }, [regionId]);

  useEffect(() => setServerPois((regionId && saved.points(regionId)) || []), [regionId]);
  useEffect(refreshPois, [refreshPois, tick]);

  // New points and reports change what the map shows once they reach the server.
  const onResult = useCallback(
    (r: SyncResult) => {
      if (!r.ok || (r.item.kind !== 'poi_report' && r.item.kind !== 'community_poi')) return;
      // Keep showing a point between leaving the queue and the refreshed list.
      if (r.item.kind === 'community_poi') setServerPois((prev) => [...prev, queuedPoint(r.item.body as Parameters<typeof queuedPoint>[0])]);
      refreshPois();
    },
    [refreshPois],
  );
  useSyncResults(onResult);
  const pois = useMemo(() => withQueued(serverPois, queue), [serverPois, queue]);

  // Save the map of this area while there is signal.
  const region = resolution?.region ?? null;
  // A new spot every 3 km or so.
  const spot = fix && fix.position.map((v) => Math.round(v / 0.03)).join();
  useEffect(() => {
    const at = latest.current.fix;
    if (region) void saveMapAround(region, at && pointInArea(at.position, region.boundary) ? at.position : region.center);
    // Once per area, spot and refresh, not on every step.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [regionId, spot, tick]);

  const simMoveTo = useMemo(() => {
    if (config?.profile.location !== 'simulated') return null;
    return (pt: LngLat) => (sourceRef.current as SimulatedLocationSource | null)?.moveTo(pt);
  }, [config]);

  const value: RuntimeState = { config, configError, fix, locationError, resolution, pois, simMoveTo };
  return <RuntimeCtx.Provider value={value}>{children}</RuntimeCtx.Provider>;
}

export function useRuntime(): RuntimeState {
  const ctx = useContext(RuntimeCtx);
  if (!ctx) throw new Error('useRuntime must be used inside RuntimeProvider');
  return ctx;
}
