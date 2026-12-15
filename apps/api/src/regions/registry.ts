import { and, asc, eq, gte, lte, or } from 'drizzle-orm';
import { schema, type Db } from '../db';
import {
  RegionPackSchema,
  bboxOfArea,
  pointInArea,
  pointInBBox,
  testAreaAt,
  testAreaOf,
  ADHOC_PREFIX,
  type AdminPoint,
  type BBox,
  type LngLat,
  type LocalizedText,
  type ProfileSettings,
  type RegionPack,
  type RegionView,
  type Reward,
} from '@app/shared';

export interface RefillStation {
  id: string;
  /** What the station's QR code carries. */
  token: string;
  /** Three-digit number printed under the QR, for typing by hand. */
  shortCode: string;
  name: LocalizedText;
  location: LngLat;
  /** Every code that logs a refill here, and codes that belong here but are switched off. */
  accepts: string[];
  off: string[];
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

/** A three-digit number derived from an id; a clash takes the next free one. */
export function freeNumber(id: string, used: ReadonlySet<string>): string {
  let n = SHORT_CODE_MIN + (fnv1a(id) % SHORT_CODE_SPAN);
  for (let tries = 0; used.has(String(n)) && tries < SHORT_CODE_SPAN; tries++) n = SHORT_CODE_MIN + ((n - SHORT_CODE_MIN + 1) % SHORT_CODE_SPAN);
  return String(n);
}

/** An area made in the dashboard. */
export interface ManagedArea {
  pack: RegionPack;
  active: boolean;
  /** Rewards that were removed, kept so codes claimed earlier still show a name. */
  retiredRewards: Reward[];
}

interface LoadedPack {
  pack: RegionPack;
  bbox: BBox;
}

export interface RegionResolution {
  region: RegionView | null;
  /** How the region was chosen. */
  match: 'contains' | 'fallback-demo' | 'adhoc' | 'none';
}

export class RegionRegistry {
  /** Packs shipped as files. */
  private readonly packs = new Map<string, LoadedPack>();
  /** Areas and points from the dashboard, replaced whenever the admin store reloads. */
  private managed = new Map<string, ManagedArea & LoadedPack>();
  private adminPoints = new Map<string, AdminPoint[]>();
  private testAreas: boolean | undefined;

  constructor(
    private readonly profile: ProfileSettings,
    private readonly log: (msg: string) => void = console.log,
  ) {}

  /**
   * Add one parsed region.json. `where` names its source for log messages; `fromPrivateSource`
   * is true only for packs from a gitignored location (see load-dirs.ts), the one place a pack
   * marked private may come from. Returns whether the pack was accepted.
   */
  addPack(raw: unknown, where: string, fromPrivateSource: boolean): boolean {
    const parsed = RegionPackSchema.safeParse(raw);
    if (!parsed.success) {
      this.log(`[regions] skipping ${where}: ${parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`);
      return false;
    }
    const pack = parsed.data;
    if (pack.private && !fromPrivateSource) {
      this.log(`[regions] REFUSING ${where}: pack is marked private but sits in a tracked directory. Move it to regions.private/.`);
      return false;
    }
    if (fromPrivateSource) pack.private = true;
    if (this.packs.has(pack.id)) {
      this.log(`[regions] skipping ${where}: duplicate id "${pack.id}"`);
      return false;
    }
    this.packs.set(pack.id, { pack, bbox: bboxOfArea(pack.boundary) });
    return true;
  }

  /** Replace everything that comes from the dashboard. `testAreas`: the setting, undefined when never set. */
  setManaged(areas: ManagedArea[], points: AdminPoint[], testAreas: boolean | undefined): void {
    this.managed = new Map(areas.map((a) => [a.pack.id, { ...a, bbox: bboxOfArea(a.pack.boundary) }]));
    this.adminPoints = new Map();
    for (const p of points) {
      const list = this.adminPoints.get(p.regionId);
      if (list) list.push(p);
      else this.adminPoints.set(p.regionId, [p]);
    }
    this.testAreas = testAreas;
  }

  managedAreas(): ManagedArea[] {
    return [...this.managed.values()];
  }

  /** File packs this profile can see. */
  builtInPacks(): RegionPack[] {
    return this.visiblePacks().map((p) => p.pack);
  }

  /** Dashboard points of an area, including switched-off ones. */
  pointsOf(regionId: string): AdminPoint[] {
    return this.adminPoints.get(regionId) ?? [];
  }

  /**
   * Whether people outside every area get a temporary test area. Only on servers whose profile has
   * them; by default they stop as soon as the first service area is switched on.
   */
  testAreasOn(): boolean {
    if (this.profile.regionFallback !== 'adhoc') return false;
    return this.testAreas ?? ![...this.managed.values()].some((a) => a.active);
  }

  /**
   * Areas a phone keeps for use without signal: the dashboard's active ones, and public packs.
   * Private packs are left out, since anyone can ask for this list.
   */
  offlineAreas(): RegionView[] {
    const own = [...this.managed.values()].filter((a) => a.active).map((a) => toView(a.pack));
    return [...own, ...this.builtInPacks().filter((p) => !p.private).map(toView)];
  }

  /**
   * Points added from the app, in the order they were added. A point belongs to the area it was
   * added from. On a test server it also shows in every area that contains it, so a point placed
   * far away is there when someone arrives, and test areas around nearby spots share their points.
   */
  async communityPoints(regionId: string, db: Db): Promise<Array<typeof schema.communityPois.$inferSelect>> {
    const t = schema.communityPois;
    const order = [asc(t.createdAt), asc(t.id)] as const;
    const area = this.profile.regionFallback === 'adhoc' ? this.view(regionId) : undefined;
    if (!area) return db.select().from(t).where(eq(t.regionId, regionId)).orderBy(...order).all();
    const box = bboxOfArea(area.boundary);
    const near = and(gte(t.lng, box[0]), lte(t.lng, box[2]), gte(t.lat, box[1]), lte(t.lat, box[3]));
    const rows = await db.select().from(t).where(or(eq(t.regionId, regionId), near)).orderBy(...order).all();
    return rows.filter((r) => r.regionId === regionId || pointInArea([r.lng, r.lat], area.boundary));
  }

  /** A reward by id, including removed ones. */
  rewardOf(regionId: string, rewardId: string): Reward | undefined {
    return this.view(regionId)?.rewards.find((r) => r.id === rewardId) ?? this.managed.get(regionId)?.retiredRewards.find((r) => r.id === rewardId);
  }

  /** Log what was loaded and what this profile can see. */
  logLoaded(): void {
    const visible = this.visiblePacks().map((p) => p.pack.id);
    this.log(`[regions] loaded ${this.packs.size} pack(s); visible to profile "${this.profile.id}": ${visible.join(', ') || 'none'}`);
  }

  private visiblePacks(): LoadedPack[] {
    return [...this.packs.values()].filter((p) => this.profile.regionKinds.includes(p.pack.kind));
  }

  getPack(id: string): RegionPack | undefined {
    const own = this.managed.get(id);
    if (own) return own.pack;
    const p = this.packs.get(id);
    return p && this.profile.regionKinds.includes(p.pack.kind) ? p.pack : undefined;
  }

  /**
   * Pick the region for a device position, applying the profile's fallback rule. Dev mode
   * (`alwaysTestArea`) works anywhere on a test server, whatever the test-area setting says.
   */
  resolve(pt: LngLat | null, alwaysTestArea = false): RegionResolution {
    const visible = this.visiblePacks();
    if (pt) {
      // Dashboard areas first. Where areas overlap, the smaller one is the more specific.
      const size = (b: BBox) => (b[2] - b[0]) * (b[3] - b[1]);
      const own = [...this.managed.values()]
        .filter((a) => a.active && pointInBBox(pt, a.bbox) && pointInArea(pt, a.pack.boundary))
        .sort((a, b) => size(a.bbox) - size(b.bbox))[0];
      if (own) return { region: toView(own.pack), match: 'contains' };
      const hit = visible.find((p) => pointInBBox(pt, p.bbox) && pointInArea(pt, p.pack.boundary));
      if (hit) return { region: toView(hit.pack), match: 'contains' };
    }
    switch (this.profile.regionFallback) {
      case 'demo': {
        const demo = visible.find((p) => p.pack.kind === 'demo');
        return demo ? { region: toView(demo.pack), match: 'fallback-demo' } : { region: null, match: 'none' };
      }
      case 'adhoc':
        return pt && (alwaysTestArea || this.testAreasOn()) ? { region: testAreaAt(pt), match: 'adhoc' } : { region: null, match: 'none' };
      case 'none':
        return { region: null, match: 'none' };
    }
  }

  /**
   * Every refill station in a region with the token its QR code carries and a short number
   * printed under the QR, which campers can type when their browser can't scan codes.
   *
   * Dashboard stations store their own codes. Pack stations use their printed qrToken. Where testers may add points, a community refill
   * point's id is its token, so field tests can print their own codes.
   *
   * Short codes are three digits derived from the station id. Stations are numbered in a fixed
   * order (pack stations first, then community points by creation time) and a clash takes the next
   * free number, so adding a station never changes the code of an existing one.
   */
  async refillStations(regionId: string, db: Db): Promise<RefillStation[]> {
    const pack = this.getPack(regionId);
    // Dashboard stations carry their own codes, so they never take part in the numbering below.
    const own = this.pointsOf(regionId).filter((p) => p.type === 'refill_station');
    const ownStations: RefillStation[] = own.map((p) => ({
      id: p.id,
      name: p.name,
      location: p.location,
      token: p.codes.find((c) => c.kind === 'qr')?.code ?? '',
      shortCode: p.codes.find((c) => c.kind === 'number')?.code ?? '',
      accepts: p.active ? p.codes.filter((c) => c.enabled).map((c) => c.code) : [],
      off: p.active ? p.codes.filter((c) => !c.enabled).map((c) => c.code) : p.codes.map((c) => c.code),
    }));
    const stations: Omit<RefillStation, 'shortCode' | 'accepts' | 'off'>[] = (pack?.pois ?? [])
      .filter((p) => p.type === 'refill_station' && p.qrToken)
      .map((p) => ({ id: p.id, token: p.qrToken as string, name: p.name, location: p.location }));
    if (this.profile.allowCommunityPoiCreation) {
      const rows = (await this.communityPoints(regionId, db)).filter((r) => r.type === 'refill_station' && !r.hidden);
      for (const r of rows) stations.push({ id: r.id, token: r.id, name: { en: r.name }, location: [r.lng, r.lat] });
    }
    const used = new Set<string>(own.flatMap((p) => p.codes.map((c) => c.code)));
    const numbered = stations.map((st) => {
      const shortCode = freeNumber(st.id, used);
      used.add(shortCode);
      return { ...st, shortCode, accepts: [st.token, shortCode], off: [] };
    });
    return [...ownStations, ...numbered];
  }

  /** Find the refill station a scanned code, or a typed number, belongs to. `on` is false when that code is switched off. */
  async findStationByToken(regionId: string, token: string, db: Db): Promise<{ id: string; location: LngLat; on: boolean } | null> {
    const code = token.trim();
    const all = await this.refillStations(regionId, db);
    const hit = all.find((st) => st.accepts.includes(code));
    if (hit) return { id: hit.id, location: hit.location, on: true };
    const off = all.find((st) => st.off.includes(code));
    return off ? { id: off.id, location: off.location, on: false } : null;
  }

  /** Look up a region by id, including ad-hoc ids built from coordinates. */
  view(id: string): RegionView | undefined {
    if (id.startsWith(ADHOC_PREFIX)) {
      return this.profile.regionFallback === 'adhoc' ? testAreaOf(id) : undefined;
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
