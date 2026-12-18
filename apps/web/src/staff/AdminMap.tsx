import { useEffect, useRef } from 'react';
import * as maplibregl from 'maplibre-gl';
import type { GeoJSONSource, MapMouseEvent } from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import '../map/maplibreWorker';
import { bboxOfArea, type AreaGeometry, type LngLat, type PoiType } from '@app/shared';
import { CAMEL_COLOR } from '../map/camelIcons';
import { drawPoiIcons, poiIconId } from '../map/poiIcons';
import { POI_COLORS } from '../map/poiStyle';
import { useMapStyleUrl } from '../map/mapStyle';

export interface MapPoint {
  id: string;
  type: PoiType | 'camel';
  location: LngLat;
  /** Switched off or hidden: drawn faded. */
  off?: boolean;
}

interface Props {
  label: string;
  /** Outlines to draw. The current one is solid, the others dashed. */
  areas: Array<{ id: string; boundary: AreaGeometry; current?: boolean }>;
  points?: MapPoint[];
  /** The position being edited. */
  pin?: LngLat | null;
  /** Corners of the area being drawn. */
  corners?: LngLat[];
  me?: LngLat | null;
  /** What the camera shows. It moves only when `key` changes, so editing never jumps the map. */
  view: { key: string; boundary?: AreaGeometry; center?: LngLat; zoom?: number };
  onTap?: (pt: LngLat) => void;
  onSelectPoint?: (id: string) => void;
}

const EMPTY: GeoJSON.FeatureCollection = { type: 'FeatureCollection', features: [] };
const collection = (features: GeoJSON.Feature[]): GeoJSON.FeatureCollection => ({ type: 'FeatureCollection', features });
const point = (p: LngLat, properties: GeoJSON.GeoJsonProperties = {}): GeoJSON.Feature => ({ type: 'Feature', geometry: { type: 'Point', coordinates: p }, properties });

/** The dashboard's map: shows areas and points, and reports taps while something is being placed or drawn. */
export function AdminMap(props: Props) {
  const { label, areas, points = [], pin = null, corners = [], me = null, view } = props;
  const ref = useRef<HTMLDivElement>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const ready = useRef(false);
  const latest = useRef(props);
  const styleUrl = useMapStyleUrl();
  latest.current = props;

  function draw() {
    const map = mapRef.current;
    if (!map || !ready.current) return;
    const p = latest.current;
    const set = (id: string, data: GeoJSON.FeatureCollection) => (map.getSource(id) as GeoJSONSource).setData(data);
    set('areas', collection(p.areas.map((a) => ({ type: 'Feature', geometry: a.boundary, properties: { current: !!a.current } }))));
    set('points', collection((p.points ?? []).map((x) => point(x.location, { id: x.id, color: x.type === 'camel' ? CAMEL_COLOR : POI_COLORS[x.type], icon: x.type === 'camel' ? '' : poiIconId(x.type), opacity: x.off ? 0.35 : 1 }))));
    set('corners', collection((p.corners ?? []).map((c) => point(c))));
    set('pin', p.pin ? collection([point(p.pin)]) : EMPTY);
    set('me', p.me ? collection([point(p.me)]) : EMPTY);
    map.getCanvas().style.cursor = p.onTap ? 'crosshair' : '';
  }

  function aim(animate: boolean) {
    const map = mapRef.current;
    const v = latest.current.view;
    if (!map) return;
    if (v.boundary) {
      const [w, s, e, n] = bboxOfArea(v.boundary);
      map.fitBounds([[w, s], [e, n]], { padding: 32, maxZoom: 17, animate });
    } else map.jumpTo({ center: v.center ?? [0, 20], zoom: v.zoom ?? 1.5 });
  }

  useEffect(() => {
    if (!ref.current) return;
    const map = new maplibregl.Map({ container: ref.current, style: styleUrl, center: [0, 20], zoom: 1.5, attributionControl: { compact: true } });
    mapRef.current = map;
    map.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'top-right');
    drawPoiIcons(map);
    aim(false);
    // Before the background tiles arrive, so our own markers never wait for them.
    map.on('style.load', () => {
      for (const id of ['areas', 'points', 'corners', 'pin', 'me']) map.addSource(id, { type: 'geojson', data: EMPTY });
      map.addLayer({ id: 'area-fill', type: 'fill', source: 'areas', filter: ['==', ['get', 'current'], true], paint: { 'fill-color': '#b4652a', 'fill-opacity': 0.1 } });
      map.addLayer({ id: 'area-other', type: 'line', source: 'areas', filter: ['!=', ['get', 'current'], true], paint: { 'line-color': '#74675a', 'line-width': 1.5, 'line-dasharray': [2, 2] } });
      map.addLayer({ id: 'area-line', type: 'line', source: 'areas', filter: ['==', ['get', 'current'], true], paint: { 'line-color': '#b4652a', 'line-width': 2.5 } });
      map.addLayer({ id: 'me', type: 'circle', source: 'me', paint: { 'circle-radius': 6, 'circle-color': '#6d4bd1', 'circle-stroke-color': '#fff', 'circle-stroke-width': 2 } });
      map.addLayer({ id: 'corners', type: 'circle', source: 'corners', paint: { 'circle-radius': 5, 'circle-color': '#fff', 'circle-stroke-color': '#b4652a', 'circle-stroke-width': 3 } });
      map.addLayer({ id: 'points', type: 'circle', source: 'points', filter: ['==', ['get', 'icon'], ''], paint: { 'circle-radius': 8, 'circle-color': ['get', 'color'], 'circle-opacity': ['get', 'opacity'], 'circle-stroke-color': '#fff', 'circle-stroke-width': 2 } });
      map.addLayer({
        id: 'point-icons',
        type: 'symbol',
        source: 'points',
        filter: ['!=', ['get', 'icon'], ''],
        layout: { 'icon-image': ['get', 'icon'], 'icon-size': 0.85, 'icon-allow-overlap': true, 'icon-ignore-placement': true },
        paint: { 'icon-opacity': ['get', 'opacity'] },
      });
      map.addLayer({ id: 'pin', type: 'circle', source: 'pin', paint: { 'circle-radius': 11, 'circle-color': '#b4652a', 'circle-stroke-color': '#fff', 'circle-stroke-width': 3 } });
      ready.current = true;
      draw();
    });
    map.on('click', (e: MapMouseEvent) => {
      const { onTap, onSelectPoint } = latest.current;
      if (onTap) return onTap([Number(e.lngLat.lng.toFixed(6)), Number(e.lngLat.lat.toFixed(6))]);
      if (!ready.current || !onSelectPoint) return;
      // A finger is wider than a dot: look a little around the tap.
      const { x, y } = e.point;
      const hit = map.queryRenderedFeatures([[x - 8, y - 8], [x + 8, y + 8]], { layers: ['points', 'point-icons'] })[0];
      if (hit) onSelectPoint(String(hit.properties?.id));
    });
    return () => {
      ready.current = false;
      mapRef.current = null;
      map.remove();
    };
    // Created once, and again for the light or dark map; prop changes are applied by the effects below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [styleUrl]);

  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(draw, [areas, points, pin, corners, me, props.onTap]);

  const firstView = useRef(view.key);
  useEffect(() => {
    if (firstView.current === view.key) return;
    firstView.current = view.key;
    aim(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view.key]);

  return <div ref={ref} className="admin-map" role="region" aria-label={label} />;
}
