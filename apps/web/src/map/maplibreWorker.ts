import { setWorkerUrl } from 'maplibre-gl';
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url';

/**
 * MapLibre 6 runs map rendering work in a separate worker file and, by default, looks for it next
 * to its own script. Vite bundles MapLibre into the app's script, so that file isn't there and the
 * map never loads. Point MapLibre at the copy Vite emits instead. Import this before creating a map.
 */
setWorkerUrl(workerUrl);
