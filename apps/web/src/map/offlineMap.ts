import { bboxOfArea, destination, type LngLat, type RegionView } from '@app/shared';
import { readJson, writeLocal } from '../lib/storage';
import { DEFAULT_STYLE_URL } from './poiStyle';

/**
 * Saves the map of an area for use without signal. It only requests the files; the service worker
 * keeps them (see `basemap` in vite.config.ts), as it does for every part of the map already seen.
 */
const KEY = 'saved:maps';
/** Around the phone, down to street level. */
const NEAR_M = 4_000;
/** The whole area, as detailed as fits. */
const MAX_AREA_TILES = 120;
const MAX_ZOOM = 14;
const PARALLEL = 4;

type Box = [number, number, number, number];
type Tile = [z: number, x: number, y: number];

export function tilesIn([w, s, e, n]: Box, z: number): Tile[] {
  const count = 2 ** z;
  const col = (lng: number) => Math.min(count - 1, Math.max(0, Math.floor(((lng + 180) / 360) * count)));
  const row = (lat: number) => {
    const r = (Math.max(-85, Math.min(85, lat)) * Math.PI) / 180;
    return Math.min(count - 1, Math.max(0, Math.floor(((1 - Math.asinh(Math.tan(r)) / Math.PI) / 2) * count)));
  };
  const out: Tile[] = [];
  for (let x = col(w); x <= col(e); x++) for (let y = row(n); y <= row(s); y++) out.push([z, x, y]);
  return out;
}

const around = (c: LngLat, m: number): Box => [destination(c, 270, m)[0], destination(c, 180, m)[1], destination(c, 90, m)[0], destination(c, 0, m)[1]];

/** The tiles worth saving: the whole area up to a zoom that stays small, and everything near `at`. */
export function tilesToSave(area: Box, at: LngLat): Tile[] {
  const tiles = new Map<string, Tile>();
  const add = (list: Tile[]) => list.forEach((t) => tiles.set(t.join('/'), t));
  for (let z = 0, total = 0; z <= MAX_ZOOM; z++) {
    const list = tilesIn(area, z);
    total += list.length;
    if (total > MAX_AREA_TILES) break;
    add(list);
  }
  const near = around(at, NEAR_M);
  for (let z = 8; z <= MAX_ZOOM; z++) add(tilesIn(near, z));
  return [...tiles.values()];
}

let running = false;

export async function saveMapAround(region: RegionView, at: LngLat): Promise<void> {
  const connection = (navigator as { connection?: { saveData?: boolean } }).connection;
  if (running || !navigator.onLine || connection?.saveData || !('serviceWorker' in navigator)) return;
  running = true;
  try {
    // Only useful once the service worker handles requests; on the very first visit that takes a moment.
    for (let i = 0; i < 20 && !navigator.serviceWorker.controller; i++) await new Promise((r) => setTimeout(r, 1000));
    if (!navigator.serviceWorker.controller) return;

    const json = async (url: string) => (await fetch(url)).json();
    const style = (await json(region.styleUrl ?? DEFAULT_STYLE_URL)) as { sources: Record<string, { type: string; url?: string }>; sprite?: string };
    const source = Object.values(style.sources).find((s) => s.type === 'vector' && s.url);
    if (!source) return;
    const template = ((await json(source.url!)) as { tiles: string[] }).tiles[0];
    if (!template) return;

    // Done before for this spot and this version of the map? Then there is nothing to do.
    const mark = `${template}|${region.id}|${at[1].toFixed(2)},${at[0].toFixed(2)}`;
    const done = readJson<string[]>(KEY) ?? [];
    if (done.includes(mark)) return;

    const urls = tilesToSave(bboxOfArea(region.boundary), at).map(([z, x, y]) => template.replace('{z}', `${z}`).replace('{x}', `${x}`).replace('{y}', `${y}`));
    if (typeof style.sprite === 'string') {
      const scale = window.devicePixelRatio > 1 ? '@2x' : '';
      urls.push(`${style.sprite}${scale}.json`, `${style.sprite}${scale}.png`);
    }
    let failed = 0;
    const worker = async () => {
      for (let url = urls.shift(); url; url = urls.shift()) await fetch(url).then((r) => r.ok || failed++, () => failed++);
    };
    await Promise.all(Array.from({ length: PARALLEL }, worker));
    if (!failed) writeLocal(KEY, JSON.stringify([mark, ...done].slice(0, 20)));
  } catch {
    /* lost signal: tried again next time */
  } finally {
    running = false;
  }
}
