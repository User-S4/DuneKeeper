import { and, desc, eq, gte, like, or } from 'drizzle-orm';
import type { PoiStatusReport, PoiView } from '@app/shared';
import { schema, type Db } from '../db';
import type { Audience, RegionRegistry } from './registry';

/** Reports older than this are not shown as the current status. */
export const REPORT_FRESH_HOURS = 12;

const STATUS_FIELDS = ['water', 'temperature', 'queue', 'binFill'] as const;

/**
 * Pack and dashboard points plus visible community points (for this audience), each with a merged current status: for every
 * field the newest fresh report that mentions it wins, so a "queue only" report does not
 * wipe out an earlier water-level report.
 */
export async function listPois(db: Db, regions: RegionRegistry, regionId: string, audience: Audience): Promise<PoiView[]> {
  const pack = regions.getPack(regionId);
  const packPois: PoiView[] = (pack?.pois ?? []).map((p) => ({
    id: p.id,
    type: p.type,
    name: p.name,
    location: p.location,
    operator: p.operator,
    notes: p.notes,
    source: 'pack',
    // Demo packs are synthetic, so their QR tokens are shown to let testers simulate a scan.
    ...(pack?.kind === 'demo' && p.qrToken ? { demoQrToken: p.qrToken } : {}),
  }));
  const adminPois: PoiView[] = regions
    .pointsFor(regionId, audience)
    .filter((p) => p.active)
    .map((p) => ({ id: p.id, type: p.type, name: p.name, location: p.location, operator: p.operator, source: 'pack' }));
  const community: PoiView[] = (await regions.communityPoints(regionId, db, audience))
    .filter((c) => !c.hidden)
    .map((c) => ({ id: c.id, type: c.type as PoiView['type'], name: { en: c.name }, location: [c.lng, c.lat], source: 'community' }));

  const since = new Date(Date.now() - REPORT_FRESH_HOURS * 3_600_000).toISOString();
  const reports = await db
    .select()
    .from(schema.poiReports)
    // A point can show in several areas and its status follows it. Only ids from region files repeat between areas.
    .where(
      and(
        or(eq(schema.poiReports.regionId, regionId), like(schema.poiReports.poiId, 'c-%'), like(schema.poiReports.poiId, 'p-%')),
        gte(schema.poiReports.reportedAt, since),
        audience === 'campers' ? eq(schema.poiReports.tester, false) : undefined,
      ),
    )
    .orderBy(desc(schema.poiReports.reportedAt))
    .all();

  const merged = new Map<string, PoiStatusReport>();
  for (const r of reports) {
    let m = merged.get(r.poiId);
    if (!m) {
      m = { clientId: r.clientId, poiId: r.poiId, reportedAt: r.reportedAt };
      merged.set(r.poiId, m);
    }
    for (const f of STATUS_FIELDS) {
      const value = r[f];
      if (value && m[f] === undefined) (m as Record<string, unknown>)[f] = value;
    }
  }
  return [...packPois, ...adminPois, ...community].map((p) => ({ ...p, latestReport: merged.get(p.id) ?? null }));
}
