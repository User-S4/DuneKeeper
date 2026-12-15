import { asc, eq } from 'drizzle-orm';
import { z } from 'zod';
import {
  AdminSettingsSchema,
  AreaInputSchema,
  RegionPackSchema,
  RewardSchema,
  StationCodeSchema,
  applyAdminSettings,
  areaBoundary,
  areaCamera,
  type AdminPoint,
  type AdminSettings,
  type AreaShape,
  type PoiType,
  type ProfileSettings,
  type Reward,
} from '@app/shared';
import { schema, type Db } from '../db';
import type { ManagedArea, RegionRegistry } from '../regions/registry';

/** How long a server instance may keep using what it loaded. A change reaches every phone within this time. */
const FRESH_MS = 10_000;
const SETTINGS_KEY = 'settings';

/** What an area row's `data` holds. */
export const StoredAreaSchema = AreaInputSchema.omit({ active: true, rewards: true, includeTestAreas: true }).extend({
  rewards: z.array(RewardSchema),
  retiredRewards: z.array(RewardSchema).default([]),
});
export type StoredArea = z.infer<typeof StoredAreaSchema>;

function toManaged(id: string, active: boolean, a: StoredArea): ManagedArea {
  const boundary = areaBoundary(a.shape);
  const { center, zoom } = areaCamera(boundary);
  const pack = RegionPackSchema.parse({ id, kind: 'live', private: true, name: a.name, boundary, center, defaultZoom: zoom, rules: a.rules, rewards: a.rewards });
  return { pack, active, retiredRewards: a.retiredRewards };
}

/**
 * Everything managed in the dashboard, held in memory so the request code can read it directly.
 * Reloaded from the database when older than a few seconds, and at once after a change.
 */
export class AdminStore {
  settings: AdminSettings = {};
  private shapes = new Map<string, AreaShape>();
  private loadedAt = 0;
  private loading: Promise<void> | null = null;

  constructor(
    private readonly db: Db,
    private readonly regions: RegionRegistry,
    /** The server's own profile, before the dashboard's settings. */
    readonly base: ProfileSettings,
  ) {}

  /** The server's profile with the dashboard's settings on top. */
  get profile(): ProfileSettings {
    return applyAdminSettings(this.base, this.settings);
  }

  shapeOf(areaId: string): AreaShape | undefined {
    return this.shapes.get(areaId);
  }

  /** Reload if stale. Never throws: if the database can't be read, the last known state stays in use. */
  async refresh(): Promise<void> {
    if (Date.now() - this.loadedAt < FRESH_MS) return;
    this.loading ??= this.load()
      .catch((err) => console.error('[admin] could not load areas and settings; using the last known ones', err))
      .finally(() => {
        this.loadedAt = Date.now();
        this.loading = null;
      });
    await this.loading;
  }

  /** Reload now, after a change. A load already under way may have missed it, so wait for that one first. */
  async reload(): Promise<void> {
    await this.loading;
    await this.load();
    this.loadedAt = Date.now();
  }

  private async load(): Promise<void> {
    const [row, areaRows, pointRows] = [
      await this.db.select().from(schema.appSettings).where(eq(schema.appSettings.key, SETTINGS_KEY)).get(),
      await this.db.select().from(schema.areas).orderBy(asc(schema.areas.createdAt)).all(),
      await this.db.select().from(schema.areaPoints).orderBy(asc(schema.areaPoints.createdAt), asc(schema.areaPoints.id)).all(),
    ];

    const settings = row ? AdminSettingsSchema.safeParse(parse(row.value)) : null;
    if (settings && !settings.success) console.error('[admin] stored settings are invalid; using the defaults');

    const areas: ManagedArea[] = [];
    const shapes = new Map<string, AreaShape>();
    for (const r of areaRows) {
      const a = StoredAreaSchema.safeParse(parse(r.data));
      if (!a.success) {
        console.error(`[admin] skipping area ${r.id}: stored data is invalid`);
        continue;
      }
      areas.push(toManaged(r.id, r.active, a.data));
      shapes.set(r.id, a.data.shape);
    }

    const points = pointRows.map(
      (p): AdminPoint => ({
        id: p.id,
        regionId: p.regionId,
        type: p.type as PoiType,
        name: (parse(p.name) as AdminPoint['name'] | null) ?? { en: p.id },
        location: [p.lng, p.lat],
        operator: p.operator ?? undefined,
        active: p.active,
        codes: z.array(StationCodeSchema).catch([]).parse(parse(p.codes)),
      }),
    );

    this.settings = settings?.success ? settings.data : {};
    this.shapes = shapes;
    this.regions.setManaged(areas, points, this.settings.testAreas);
  }

  async saveSettings(s: AdminSettings): Promise<void> {
    const value = JSON.stringify(s);
    const updatedAt = new Date().toISOString();
    await this.db.insert(schema.appSettings).values({ key: SETTINGS_KEY, value, updatedAt }).onConflictDoUpdate({ target: schema.appSettings.key, set: { value, updatedAt } }).run();
    await this.reload();
  }

  async saveArea(id: string, active: boolean, data: StoredArea): Promise<void> {
    const now = new Date().toISOString();
    const json = JSON.stringify(data);
    await this.db
      .insert(schema.areas)
      .values({ id, data: json, active, createdAt: now, updatedAt: now })
      .onConflictDoUpdate({ target: schema.areas.id, set: { data: json, active, updatedAt: now } })
      .run();
    await this.reload();
  }
}

/** Retired and current rewards of an area after an edit: anything removed is kept as retired. */
export function retire(before: ManagedArea | undefined, next: Reward[]): Reward[] {
  if (!before) return [];
  const keep = new Set(next.map((r) => r.id));
  const all = new Map([...before.retiredRewards, ...before.pack.rewards].filter((r) => !keep.has(r.id)).map((r) => [r.id, r]));
  return [...all.values()].slice(-200);
}

function parse(json: string): unknown {
  try {
    return JSON.parse(json);
  } catch {
    return null;
  }
}
