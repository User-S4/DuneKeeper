import { useEffect, useRef } from 'react';
import * as maplibregl from 'maplibre-gl';
import type { GeoJSONSource } from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import '../map/maplibreWorker';
import { bboxOfArea } from '@app/shared';
import type { StaffStats } from '../api/client';
import { addCamelLayer, camelFeatures, drawCamelIcons } from '../map/camelIcons';
import { useMapStyleUrl } from '../map/mapStyle';

/** Single-hue sequential ramp (light → dark blue). Zero density is transparent. */
const HEAT_RAMP: maplibregl.ExpressionSpecification = [
  'interpolate',
  ['linear'],
  ['heatmap-density'],
  0,
  'rgba(204,227,253,0)',
  0.15,
  '#b6d5f8',
  0.35,
  '#84b9f3',
  0.55,
  '#519ced',
  0.75,
  '#2370cd',
  1,
  '#0e3d7e',
];

export function HotspotMap({ stats, label }: { stats: StaffStats; label: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const loaded = useRef(false);
  const styleUrl = useMapStyleUrl();

  const data: GeoJSON.FeatureCollection = {
    type: 'FeatureCollection',
    features: stats.hotspots.map((h) => ({ type: 'Feature', geometry: { type: 'Point', coordinates: h.location }, properties: { weight: h.weight, kind: h.kind } })),
  };

  const camels = camelFeatures(stats.camels.sightings, stats.camels.days);

  const latestData = useRef({ data, camels });
  latestData.current = { data, camels };

  useEffect(() => {
    if (!ref.current) return;
    const map = new maplibregl.Map({
      container: ref.current,
      style: styleUrl,
      // The whole area, so nothing counted above the map is out of sight.
      bounds: bboxOfArea(stats.region.boundary) as [number, number, number, number],
      fitBoundsOptions: { padding: 20 },
      attributionControl: { compact: true },
    });
    mapRef.current = map;
    drawCamelIcons(map);
    // Before the background tiles arrive, so our own markers never wait for them.
    map.on('style.load', () => {
      map.addSource('boundary', { type: 'geojson', data: { type: 'Feature', geometry: stats.region.boundary, properties: {} } });
      const { data, camels } = latestData.current;
      map.addLayer({ id: 'boundary', type: 'line', source: 'boundary', paint: { 'line-color': '#b4652a', 'line-width': 2, 'line-dasharray': [2, 2] } });
      map.addSource('hot', { type: 'geojson', data });
      map.addLayer({
        id: 'heat',
        type: 'heatmap',
        source: 'hot',
        paint: {
          'heatmap-weight': ['interpolate', ['linear'], ['get', 'weight'], 0, 0, 10, 1],
          'heatmap-intensity': ['interpolate', ['linear'], ['zoom'], 8, 1, 15, 3],
          'heatmap-radius': ['interpolate', ['linear'], ['zoom'], 8, 12, 15, 40],
          'heatmap-color': HEAT_RAMP,
          'heatmap-opacity': 0.85,
        },
      });
      addCamelLayer(map, 0.7); // smaller than on campers' map, and below the litter, so both can be seen
      (map.getSource('camels') as GeoJSONSource).setData(camels);
      map.addLayer({
        id: 'hot-points',
        type: 'circle',
        source: 'hot',
        paint: { 'circle-radius': ['interpolate', ['linear'], ['zoom'], 10, 4, 15, 6], 'circle-color': '#1b64be', 'circle-stroke-color': '#ffffff', 'circle-stroke-width': 2 },
      });
      loaded.current = true;
    });
    return () => {
      loaded.current = false;
      map.remove();
    };
    // Recreate only for another region or the light/dark map; data updates are applied below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stats.region.id, styleUrl]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !loaded.current) return;
    (map.getSource('hot') as GeoJSONSource | undefined)?.setData(data);
    (map.getSource('camels') as GeoJSONSource | undefined)?.setData(camels);
  });

  return <div ref={ref} className="hotspot-map" role="region" aria-label={label} />;
}
