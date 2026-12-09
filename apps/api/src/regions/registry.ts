import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { and, eq } from 'drizzle-orm';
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
  type ProfileSettings,
  type RegionPack,
  type RegionView,
} from '@app/shared';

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
   * Find the refill station a scanned QR token belongs to. Pack stations match their printed
   * qrToken. Where testers may add points, a community refill point's id also works as its
   * token, so field tests can print their own codes.
   */
  findStationByToken(regionId: string, token: string, db: Db): { id: string; location: LngLat } | null {
    const pack = this.getPack(regionId);
    const packHit = pack?.pois.find((p) => p.type === 'refill_station' && p.qrToken && p.qrToken === token);
    if (packHit) return { id: packHit.id, location: packHit.location };
    if (!this.profile.allowCommunityPoiCreation) return null;
    const row = db
      .select()
      .from(schema.communityPois)
      .where(and(eq(schema.communityPois.id, token), eq(schema.communityPois.regionId, regionId), eq(schema.communityPois.type, 'refill_station')))
      .get();
    return row && !row.hidden ? { id: row.id, location: [row.lng, row.lat] } : null;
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
