import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { effectiveProfile, pointInArea, type LngLat, type PoiView } from '@app/shared';
import { useDevSettings } from '../dev/settings';
import { api, type RegionResolution, type RuntimeConfig } from '../api/client';
import { DeviceLocationSource, SimulatedLocationSource, type Fix, type LocationError, type LocationSource } from '../location/sources';

interface RuntimeState {
  config: RuntimeConfig | null;
  configError: string | null;
  fix: Fix | null;
  locationError: LocationError | null;
  resolution: RegionResolution | null;
  pois: PoiView[];
  poisLoading: boolean;
  /** Sim profile only: teleport the simulated device. */
  simMoveTo: ((pt: LngLat) => void) | null;
  refreshPois: () => void;
}

const RuntimeCtx = createContext<RuntimeState | null>(null);

export function RuntimeProvider({ children }: { children: ReactNode }) {
  const [serverConfig, setServerConfig] = useState<Omit<RuntimeConfig, 'serverProfile'> | null>(null);
  const dev = useDevSettings();
  // The profile in effect is the server's with this phone's dev mode settings applied.
  const config = useMemo<RuntimeConfig | null>(() => {
    if (!serverConfig) return null;
    const settings = serverConfig.devAllowed ? dev : null;
    return { ...serverConfig, serverProfile: serverConfig.profile, profile: effectiveProfile(serverConfig.profile, settings) };
  }, [serverConfig, dev]);
  const locationKind = config?.profile.location;
  const [configError, setConfigError] = useState<string | null>(null);
  const [fix, setFix] = useState<Fix | null>(null);
  const [locationError, setLocationError] = useState<LocationError | null>(null);
  const [resolution, setResolution] = useState<RegionResolution | null>(null);
  const [pois, setPois] = useState<PoiView[]>([]);
  const [poisLoading, setPoisLoading] = useState(false);
  const sourceRef = useRef<LocationSource | null>(null);
  const resolvingRef = useRef(false);

  useEffect(() => {
    api
      .config()
      .then(setServerConfig)
      .catch((e: unknown) => setConfigError(e instanceof Error ? e.message : String(e)));
  }, []);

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
      api.resolveRegion(null).then((r) => {
        setResolution(r);
        if (r.region) source.moveTo(r.region.center);
      });
    }
    return () => source.stop();
  }, [locationKind]);

  // Re-resolve the region when the device has no region yet or has left the current one.
  useEffect(() => {
    if (!config || !fix || resolvingRef.current) return;
    const current = resolution?.region;
    const inside = current ? pointInArea(fix.position, current.boundary) : false;
    const stickyDemo = resolution?.match === 'fallback-demo';
    if (inside || stickyDemo) return;
    resolvingRef.current = true;
    api
      .resolveRegion(fix.position)
      .then(setResolution)
      .finally(() => {
        resolvingRef.current = false;
      });
  }, [config, fix, resolution]);

  const regionId = resolution?.region?.id ?? null;

  const refreshPois = useCallback(() => {
    if (!regionId) {
      setPois([]);
      return;
    }
    setPoisLoading(true);
    api
      .pois(regionId)
      .then((r) => setPois(r.pois))
      .catch(() => {
        /* keep the last list; the service worker serves cached data offline */
      })
      .finally(() => setPoisLoading(false));
  }, [regionId]);

  useEffect(refreshPois, [refreshPois]);

  const simMoveTo = useMemo(() => {
    if (config?.profile.location !== 'simulated') return null;
    return (pt: LngLat) => (sourceRef.current as SimulatedLocationSource | null)?.moveTo(pt);
  }, [config]);

  const value: RuntimeState = { config, configError, fix, locationError, resolution, pois, poisLoading, simMoveTo, refreshPois };
  return <RuntimeCtx.Provider value={value}>{children}</RuntimeCtx.Provider>;
}

export function useRuntime(): RuntimeState {
  const ctx = useContext(RuntimeCtx);
  if (!ctx) throw new Error('useRuntime must be used inside RuntimeProvider');
  return ctx;
}
