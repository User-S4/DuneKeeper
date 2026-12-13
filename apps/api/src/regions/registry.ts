import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { and, asc, eq } from 'drizzle-orm';
import { schema, type Db } from '../db';
import { basename, join, relative } from 'node:path';
import {
  RegionPackSchema,
  RegionRulesSchema,
  bboxOfArea,
  circlePolygon,
  pointInArea,
  pointInBBox,
  type BBox,
  type LngLat,
  type LocalizedText,
  type ProfileSettings,
  type RegionPack,
  type RegionView,
} from '@app/shared';

export interface RefillStation {
  id: string;
  /** What the station's QR code carries. */
  token: string;
  /** Three-digit number printed under the QR, for typing by hand. */
  shortCode: string;
  name: LocalizedText;
  location: LngLat;
}

const SHORT_CODE_MIN = 100;
const SHORT_CODE_SPAN = 900;

/** FNV-1a: a small, stable string hash. */
function fnv1a(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** Directories whose name marks them as private (gitignored). Packs with real deployment data must live here. */
const PRIVATE_DIR_NAMES = new Set(['regions.private']);

const ADHOC_RADIUS_M = 30_000;
const ADHOC_PREFIX = 'adhoc~';

interface LoadedPack {
  pack: RegionPack;
  bbox: BBox;
  dir: string;
}

export interface RegionResolution {
  region: RegionView | null;
  /** How the region was chosen. */
  match: 'contains' | 'fallback-demo' | 'adhoc' | 'none';
}

export class RegionRegistry {
  private readonly packs = new Map<string, LoadedPack>();

  constructor(
    private readonly profile: ProfileSettings,
    private readonly log: (msg: string) => void = console.log,
  ) {}

  load(dirs: string[], repoRoot: string): void {
    for (const dir of dirs) {
      if (!existsSync(dir)) continue;
      const isPrivateDir = PRIVATE_DIR_NAMES.has(basename(dir));
      for (const name of readdirSync(dir)) {
        const packDir = join(dir, name);
        const file = join(packDir, 'region.json');
        if (!statSync(packDir).isDirectory() || !existsSync(file)) continue;
        const where = relative(repoRoot, file);
        let raw: unknown;
        try {
          raw = JSON.parse(readFileSync(file, 'utf8'));
        } catch (err) {
          this.log(`[regions] skipping ${where}: invalid JSON (${(err as Error).message})`);
          continue;
        }
        const parsed = RegionPackSchema.safeParse(raw);
        if (!parsed.success) {
          this.log(`[regions] skipping ${where}: ${parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`);
          continue;
        }
        const pack = parsed.data;
        if (pack.private && !isPrivateDir) {
          this.log(`[regions] REFUSING ${where}: pack is marked private but sits in a tracked directory. Move it to regions.private/.`);
          continue;
        }
        if (isPrivateDir) pack.private = true;
        if (this.packs.has(pack.id)) {
          this.log(`[regions] skipping ${where}: duplicate id "${pack.id}"`);
          continue;
        }
        this.packs.set(pack.id, { pack, bbox: bboxOfArea(pack.boundary), dir: packDir });
      }
    }
    const visible = this.visiblePacks().map((p) => p.pack.id);
    this.log(`[regions] loaded ${this.packs.size} pack(s); visible to profile "${this.profile.id}": ${visible.join(', ') || 'none'}`);
  }

  private visiblePacks(): LoadedPack[] {
    return [...this.packs.values()].filter((p) => this.profile.regionKinds.includes(p.pack.kind));
  }

  getPack(id: string): RegionPack | undefined {
    const p = this.packs.get(id);
    return p && this.profile.regionKinds.includes(p.pack.kind) ? p.pack : undefined;
  }

  /** Pick the region for a device position, applying the profile's fallback rule. */
  resolve(pt: LngLat | null): RegionResolution {
    const visible = this.visiblePacks();
    if (pt) {
      const hit = visible.find((p) => pointInBBox(pt, p.bbox) && pointInArea(pt, p.pack.boundary));
      if (hit) return { region: toView(hit.pack), match: 'contains' };
    }
    switch (this.profile.regionFallback) {
      case 'demo': {
        const demo = visible.find((p) => p.pack.kind === 'demo');
        return demo ? { region: toView(demo.pack), match: 'fallback-demo' } : { region: null, match: 'none' };
      }
      case 'adhoc':
        return pt ? { region: adhocRegion(pt), match: 'adhoc' } : { region: null, match: 'none' };
      case 'none':
        return { region: null, match: 'none' };
    }
  }

  /**
   * Every refill station in a region with the token its QR code carries and a short number
   * printed under the QR, which campers can type when their browser can't scan codes.
   *
   * Pack stations use their printed qrToken. Where testers may add points, a community refill
   * point's id is its token, so field tests can print their own codes.
   *
   * Short codes are three digits derived from the station id. Stations are numbered in a fixed
   * order (pack stations first, then community points by creation time) and a clash takes the next
   * free number, so adding a station never changes the code of an existing one.
   */
  refillStations(regionId: string, db: Db): RefillStation[] {
    const pack = this.getPack(regionId);
    const stations: Omit<RefillStation, 'shortCode'>[] = (pack?.pois ?? [])
      .filter((p) => p.type === 'refill_station' && p.qrToken)
      .map((p) => ({ id: p.id, token: p.qrToken as string, name: p.name, location: p.location }));
    if (this.profile.allowCommunityPoiCreation) {
      const rows = db
        .select()
        .from(schema.communityPois)
        .where(and(eq(schema.communityPois.regionId, regionId), eq(schema.communityPois.type, 'refill_station'), eq(schema.communityPois.hidden, false)))
        .orderBy(asc(schema.communityPois.createdAt), asc(schema.communityPois.id))
        .all();
      for (const r of rows) stations.push({ id: r.id, token: r.id, name: { en: r.name }, location: [r.lng, r.lat] });
    }
    const used = new Set<string>();
    return stations.map((st) => {
      let n = SHORT_CODE_MIN + (fnv1a(st.id) % SHORT_CODE_SPAN);
      for (let tries = 0; used.has(String(n)) && tries < SHORT_CODE_SPAN; tries++) n = SHORT_CODE_MIN + ((n - SHORT_CODE_MIN + 1) % SHORT_CODE_SPAN);
      used.add(String(n));
      return { ...st, shortCode: String(n) };
    });
  }

  /** Find the refill station a scanned QR token, or a typed short code, belongs to. */
  findStationByToken(regionId: string, token: string, db: Db): { id: string; location: LngLat } | null {
    const code = token.trim();
    const hit = this.refillStations(regionId, db).find((st) => st.token === code || st.shortCode === code);
    return hit ? { id: hit.id, location: hit.location } : null;
  }

  /** Look up a region by id, including ad-hoc ids built from coordinates. */
  view(id: string): RegionView | undefined {
    if (id.startsWith(ADHOC_PREFIX)) {
      if (this.profile.regionFallback !== 'adhoc') return undefined;
      const center = parseAdhocId(id);
      return center ? adhocRegion(center) : undefined;
    }
    const pack = this.getPack(id);
    return pack ? toView(pack) : undefined;
  }
}

function toView(pack: RegionPack): RegionView {
  return {
    id: pack.id,
    kind: pack.kind,
    name: pack.name,
    boundary: pack.boundary,
    center: pack.center,
    defaultZoom: pack.defaultZoom,
    styleUrl: pack.map.styleUrl,
    rules: pack.rules,
    rewards: pack.rewards,
  };
}

/** Ad-hoc ids round to ~1 km so nearby testers share one region and its community points. */
function adhocId(pt: LngLat): string {
  return `${ADHOC_PREFIX}${pt[1].toFixed(2)}~${pt[0].toFixed(2)}`;
}

function parseAdhocId(id: string): LngLat | null {
  const [lat, lng] = id.slice(ADHOC_PREFIX.length).split('~').map(Number);
  if (lat === undefined || lng === undefined || !Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  if (Math.abs(lat) > 90 || Math.abs(lng) > 180) return null;
  return [lng, lat];
}

function adhocRegion(pt: LngLat): RegionView {
  const id = adhocId(pt);
  const center = parseAdhocId(id) as LngLat;
  return {
    id,
    kind: 'adhoc',
    name: { en: 'Field test area', ar: 'منطقة اختبار ميداني' },
    boundary: circlePolygon(center, ADHOC_RADIUS_M),
    center,
    defaultZoom: 13,
    rules: RegionRulesSchema.parse({}),
    rewards: [
      { id: 'badge-field-tester', kind: 'badge', title: { en: 'Field Tester', ar: 'مختبر ميداني' }, cost: { bottlesSaved: 0, cleanCampsites: 1 } },
    ],
  };
}
