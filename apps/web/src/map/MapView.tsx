import { useEffect, useRef } from 'react';
import * as maplibregl from 'maplibre-gl';
import type { GeoJSONSource, MapMouseEvent } from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import './maplibreWorker';
import type { LngLat, PoiType, PoiView, RegionView } from '@app/shared';
import type { Fix } from '../location/sources';
import { DEFAULT_STYLE_URL, POI_COLORS, POI_ORDER } from './poiStyle';

interface Props {
  region: RegionView | null;
  pois: PoiView[];
  fix: Fix | null;
  visibleTypes: Set<PoiType>;
  onSelectPoi: (id: string | null) => void;
  /** When set (sim profile), tapping empty map moves the simulated device. */
  onMapTap?: (pt: LngLat) => void;
}

const EMPTY: GeoJSON.FeatureCollection = { type: 'FeatureCollection', features: [] };
const POI_LAYERS = POI_ORDER.map((t) => `poi-${t}`);

export function MapView({ region, pois, fix, visibleTypes, onSelectPoi, onMapTap }: Props) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const readyRef = useRef(false);
  const pendingRef = useRef<Array<(map: maplibregl.Map) => void>>([]);
  const handlersRef = useRef({ onSelectPoi, onMapTap });
  handlersRef.current = { onSelectPoi, onMapTap };
  const centeredOnRegion = useRef<string | null>(null);

  // Create the map once.
  useEffect(() => {
    if (!containerRef.current) return;
    const map = new maplibregl.Map({
      container: containerRef.current,
      style: region?.styleUrl ?? DEFAULT_STYLE_URL,
      center: region?.center ?? [0, 20],
      zoom: region?.defaultZoom ?? 2,
      attributionControl: { compact: true },
    });
    mapRef.current = map;
    map.addControl(new maplibregl.NavigationControl({ showCompass: true }), 'top-right');

    map.on('load', () => {
      map.addSource('region', { type: 'geojson', data: EMPTY });
      map.addSource('pois', { type: 'geojson', data: EMPTY });
      map.addSource('me', { type: 'geojson', data: EMPTY });

      map.addLayer({ id: 'region-line', type: 'line', source: 'region', paint: { 'line-color': '#b4652a', 'line-width': 2, 'line-dasharray': [2, 2] } });
      for (const type of POI_ORDER) {
        map.addLayer({
          id: `poi-${type}`,
          type: 'circle',
          source: 'pois',
          filter: ['==', ['get', 'type'], type],
          paint: {
            'circle-radius': ['interpolate', ['linear'], ['zoom'], 10, 5, 16, 10],
            'circle-color': POI_COLORS[type],
            'circle-stroke-color': '#ffffff',
            'circle-stroke-width': 2,
          },
        });
      }
      map.addLayer({ id: 'me-accuracy', type: 'circle', source: 'me', paint: { 'circle-radius': 18, 'circle-color': '#6d4bd1', 'circle-opacity': 0.15 } });
      map.addLayer({
        id: 'me-dot',
        type: 'circle',
        source: 'me',
        paint: { 'circle-radius': 7, 'circle-color': '#6d4bd1', 'circle-stroke-color': '#ffffff', 'circle-stroke-width': 3 },
      });

      map.on('click', (e: MapMouseEvent) => {
        const hit = map.queryRenderedFeatures(e.point, { layers: POI_LAYERS })[0];
        if (hit) {
          handlersRef.current.onSelectPoi(String(hit.properties?.id));
          return;
        }
        handlersRef.current.onSelectPoi(null);
        handlersRef.current.onMapTap?.([e.lngLat.lng, e.lngLat.lat]);
      });
      for (const layer of POI_LAYERS) {
        map.on('mouseenter', layer, () => (map.getCanvas().style.cursor = 'pointer'));
        map.on('mouseleave', layer, () => (map.getCanvas().style.cursor = ''));
      }
      readyRef.current = true;
      const queued = pendingRef.current.splice(0);
      for (const fn of queued) fn(map);
    });

    return () => {
      readyRef.current = false;
      map.remove();
      mapRef.current = null;
    };
    // The map is created once; later prop changes are applied by the effects below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Run `fn` now if the map is loaded, otherwise once it is.
  function whenReady(fn: (map: maplibregl.Map) => void) {
    const map = mapRef.current;
    if (!map) return;
    if (readyRef.current) fn(map);
    else pendingRef.current.push(fn);
  }

  useEffect(() => {
    whenReady((map) => {
      (map.getSource('region') as GeoJSONSource).setData(
        region ? { type: 'Feature', geometry: region.boundary, properties: {} } : EMPTY,
      );
      if (region && centeredOnRegion.current !== region.id) {
        centeredOnRegion.current = region.id;
        map.jumpTo({ center: region.center, zoom: region.defaultZoom });
      }
    });
  }, [region]);

  useEffect(() => {
    whenReady((map) => {
      (map.getSource('pois') as GeoJSONSource).setData({
        type: 'FeatureCollection',
        features: pois.map((p) => ({
          type: 'Feature',
          geometry: { type: 'Point', coordinates: p.location },
          properties: { id: p.id, type: p.type },
        })),
      });
    });
  }, [pois]);

  useEffect(() => {
    whenReady((map) => {
      for (const type of POI_ORDER) map.setLayoutProperty(`poi-${type}`, 'visibility', visibleTypes.has(type) ? 'visible' : 'none');
    });
  }, [visibleTypes]);

  useEffect(() => {
    whenReady((map) => {
      (map.getSource('me') as GeoJSONSource).setData(
        fix ? { type: 'Feature', geometry: { type: 'Point', coordinates: fix.position }, properties: {} } : EMPTY,
      );
    });
  }, [fix]);

  return <div ref={containerRef} className="map" role="region" aria-label="Map" />;
}
