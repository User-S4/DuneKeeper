import { useEffect, useRef } from 'react';
import * as maplibregl from 'maplibre-gl';
import type { GeoJSONSource, MapMouseEvent, StyleSpecification } from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import './maplibreWorker';
import { pointInArea, type CamelSighting, type LngLat, type PoiType, type PoiView, type RegionView } from '@app/shared';
import type { Fix } from '../location/sources';
import { CAMEL_LAYER, addCamelLayer, camelFeatures, drawCamelIcons } from './camelIcons';
import { POI_ICON_SIZE, drawPoiIcons, poiIconId } from './poiIcons';
import { POI_ORDER } from './poiStyle';
import { useMapStyleUrl } from './mapStyle';

interface Props {
  region: RegionView | null;
  pois: PoiView[];
  fix: Fix | null;
  visibleTypes: Set<PoiType>;
  onSelectPoi: (id: string | null) => void;
  /** Camel sightings to show (none when switched off), and over how many days they fade. */
  camels: CamelSighting[];
  camelDays: number;
  /** One sighting was tapped, or a group made at one spot. */
  onSelectCamels: (ids: string[]) => void;
  /** Called for taps on empty map: moves the simulated device. */
  onMapTap?: (pt: LngLat) => void;
  /** While a point is being placed: where the pin is (null = not placed yet). Every tap, or dragging the pin, moves it. */
  placing?: { at: LngLat | null; onMove: (pt: LngLat) => void; show: number };
  /** A point to open the map on, instead of the phone's position. */
  focus?: LngLat | null;
}

const EMPTY: GeoJSON.FeatureCollection = { type: 'FeatureCollection', features: [] };
const CREDITS_MS = 6_000;
const POI_LAYERS = POI_ORDER.map((t) => `poi-${t}`);
/** Used when the map itself can't be loaded: the area, points and position still show. */
const BLANK_STYLE: StyleSpecification = { version: 8, sources: {}, layers: [{ id: 'background', type: 'background', paint: { 'background-color': '#efe6d6' } }] };

const feature = (geometry: GeoJSON.Geometry, properties: GeoJSON.GeoJsonProperties = {}): GeoJSON.Feature => ({ type: 'Feature', geometry, properties });

export function MapView(props: Props) {
  const { region, pois, fix, visibleTypes, camels, camelDays, placing, focus } = props;
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const ready = useRef(false);
  const latest = useRef(props);
  latest.current = props;
  /** What the map was last centred on: an area, or the phone inside it. */
  const centered = useRef<string | null>(null);
  const touched = useRef(false);
  const pinRef = useRef<maplibregl.Marker | null>(null);

  /** Put everything the app knows on the map. */
  function draw() {
    const map = mapRef.current;
    if (!map || !ready.current) return;
    const p = latest.current;
    const set = (id: string, data: GeoJSON.Feature | GeoJSON.FeatureCollection) => (map.getSource(id) as GeoJSONSource).setData(data);
    set('region', p.region ? feature(p.region.boundary) : EMPTY);
    set('pois', { type: 'FeatureCollection', features: p.pois.map((x) => feature({ type: 'Point', coordinates: x.location }, { id: x.id, type: x.type })) });
    set('camels', camelFeatures(p.camels, p.camelDays));
    set('me', p.fix ? feature({ type: 'Point', coordinates: p.fix.position }) : EMPTY);
    for (const type of POI_ORDER) map.setLayoutProperty(`poi-${type}`, 'visibility', p.visibleTypes.has(type) ? 'visible' : 'none');
  }

  /** A group opens up when the map can pull it apart; otherwise its sightings are listed. */
  async function openCamels(map: maplibregl.Map, hit: maplibregl.MapGeoJSONFeature) {
    const { id, cluster_id: group } = hit.properties as { id?: string; cluster_id?: number };
    if (group === undefined) return latest.current.onSelectCamels([String(id)]);
    const source = map.getSource('camels') as GeoJSONSource;
    const leaves = await source.getClusterLeaves(group, 1000, 0).catch(() => []);
    if (!leaves.length || mapRef.current !== map) return;
    const at = (f: GeoJSON.Feature) => (f.geometry as GeoJSON.Point).coordinates;
    if (new Set(leaves.map((f) => at(f).join())).size === 1) return latest.current.onSelectCamels(leaves.map((f) => String(f.properties?.id)));
    const zoom = await source.getClusterExpansionZoom(group).catch(() => map.getZoom() + 2);
    touched.current = true;
    map.easeTo({ center: at(hit) as LngLat, zoom: zoom + 0.5 });
  }

  // Light or dark basemap, following the app. The map is rebuilt on a switch, where it was.
  const styleUrl = useMapStyleUrl(region?.styleUrl);
  const view = useRef<{ center: maplibregl.LngLatLike; zoom: number; bearing: number } | null>(null);

  // Create the map once, and again in the other style when the app switches between light and dark.
  useEffect(() => {
    if (!containerRef.current) return;
    const map = new maplibregl.Map({
      container: containerRef.current,
      style: styleUrl,
      center: view.current?.center ?? region?.center ?? [0, 20],
      zoom: view.current?.zoom ?? region?.defaultZoom ?? 2,
      bearing: view.current?.bearing ?? 0,
      attributionControl: { compact: true },
    });
    mapRef.current = map;
    map.addControl(new maplibregl.NavigationControl({ showCompass: true }), 'top-right');
    drawCamelIcons(map);
    drawPoiIcons(map);

    // The map credits open over the bottom buttons; fold them away once they have been readable for a while.
    const credits = window.setTimeout(() => containerRef.current?.querySelector('.maplibregl-ctrl-attrib')?.classList.remove('maplibregl-compact-show'), CREDITS_MS);

    let blank = false;
    // Listening also keeps missing tiles (normal without signal) out of the console.
    map.on('error', () => {
      if (ready.current || blank) return;
      blank = true;
      map.setStyle(BLANK_STYLE);
    });
    const onOnline = () => {
      if (!blank) return;
      blank = false;
      ready.current = false;
      map.setStyle(styleUrl);
    };
    window.addEventListener('online', onOnline);

    // 'style.load' comes before the tiles, so points show straight away on a slow connection.
    map.on('style.load', () => {
      for (const id of ['region', 'pois', 'me']) map.addSource(id, { type: 'geojson', data: EMPTY });
      map.addLayer({ id: 'region-line', type: 'line', source: 'region', paint: { 'line-color': '#b4652a', 'line-width': 2, 'line-dasharray': [2, 2] } });
      addCamelLayer(map); // below the points, so a station stays easy to tap
      for (const type of POI_ORDER) {
        map.addLayer({
          id: `poi-${type}`,
          type: 'symbol',
          source: 'pois',
          filter: ['==', ['get', 'type'], type],
          layout: { 'icon-image': poiIconId(type), 'icon-size': POI_ICON_SIZE, 'icon-allow-overlap': true, 'icon-ignore-placement': true },
        });
      }
      map.addLayer({ id: 'me-accuracy', type: 'circle', source: 'me', paint: { 'circle-radius': 18, 'circle-color': '#6d4bd1', 'circle-opacity': 0.15 } });
      map.addLayer({
        id: 'me-dot',
        type: 'circle',
        source: 'me',
        paint: { 'circle-radius': 7, 'circle-color': '#6d4bd1', 'circle-stroke-color': '#ffffff', 'circle-stroke-width': 3 },
      });
      ready.current = true;
      draw();
    });

    for (const type of ['dragstart', 'zoomstart'] as const) map.on(type, (e) => (touched.current ||= !!e.originalEvent));
    map.on('click', (e: MapMouseEvent) => {
      const pt: LngLat = [Number(e.lngLat.lng.toFixed(6)), Number(e.lngLat.lat.toFixed(6))];
      const { placing: placingNow, onSelectPoi, onMapTap } = latest.current;
      if (placingNow) return placingNow.onMove(pt);
      const hit = ready.current ? map.queryRenderedFeatures(e.point, { layers: POI_LAYERS })[0] : undefined;
      if (hit) return onSelectPoi(String(hit.properties?.id));
      const camel = ready.current ? map.queryRenderedFeatures(e.point, { layers: [CAMEL_LAYER] })[0] : undefined;
      if (camel) return void openCamels(map, camel);
      onSelectPoi(null);
      onMapTap?.(pt);
    });
    for (const layer of [...POI_LAYERS, CAMEL_LAYER]) {
      map.on('mouseenter', layer, () => (map.getCanvas().style.cursor = 'pointer'));
      map.on('mouseleave', layer, () => (map.getCanvas().style.cursor = ''));
    }

    return () => {
      window.clearTimeout(credits);
      window.removeEventListener('online', onOnline);
      view.current = { center: map.getCenter(), zoom: map.getZoom(), bearing: map.getBearing() };
      ready.current = false;
      pinRef.current?.remove();
      map.remove();
      mapRef.current = null;
      pinRef.current = null;
    };
    // Rebuilt only for a new style; other prop changes are applied by the effects below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [styleUrl]);

  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(draw, [region, pois, fix, visibleTypes, camels, camelDays]);

  // Open on the phone's position, or on the area while that isn't known. Never move a map someone has already moved.
  const me = region && fix && pointInArea(fix.position, region.boundary) ? fix.position : null;
  const target = region && `${region.id}:${me ? 'me' : 'area'}`;
  useEffect(() => {
    if (!region || !target || centered.current === target) return;
    const sameArea = centered.current?.startsWith(`${region.id}:`);
    if (sameArea && (!me || touched.current)) return;
    centered.current = target;
    touched.current = false;
    mapRef.current?.jumpTo({ center: me ?? region.center, zoom: region.defaultZoom });
    // Follows `target`, not every step.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [target]);

  // A point opened from another screen, above the sheet that covers the lower part.
  const focusLng = focus?.[0];
  const focusLat = focus?.[1];
  useEffect(() => {
    const map = mapRef.current;
    if (!map || focusLng === undefined || focusLat === undefined) return;
    touched.current = true; // the first GPS position must not pull the map away again
    map.easeTo({ center: [focusLng, focusLat], zoom: 15, offset: [0, -map.getContainer().clientHeight / 8], duration: 0 });
  }, [focusLng, focusLat]);

  // The pin of the point being added.
  const pinLng = placing?.at?.[0];
  const pinLat = placing?.at?.[1];
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (pinLng === undefined || pinLat === undefined) {
      pinRef.current?.remove();
      pinRef.current = null;
      return;
    }
    if (!pinRef.current) {
      const pin = new maplibregl.Marker({ draggable: true, color: '#b4652a', scale: 1.2 });
      pin.on('dragend', () => {
        const { lng, lat } = pin.getLngLat();
        latest.current.placing?.onMove([Number(lng.toFixed(6)), Number(lat.toFixed(6))]);
      });
      pinRef.current = pin.setLngLat([pinLng, pinLat]).addTo(map);
    } else pinRef.current.setLngLat([pinLng, pinLat]);
  }, [pinLng, pinLat, styleUrl]);

  // Bring the pin into view when it was placed by GPS or typed, above the form that covers the lower half.
  const showPin = placing?.show;
  useEffect(() => {
    const map = mapRef.current;
    const at = latest.current.placing?.at;
    if (!map || !at || showPin === undefined) return;
    map.easeTo({ center: at, zoom: Math.max(map.getZoom(), 14), offset: [0, -map.getContainer().clientHeight / 4] });
  }, [showPin]);

  return <div ref={containerRef} className="map" role="region" aria-label="Map" />;
}
