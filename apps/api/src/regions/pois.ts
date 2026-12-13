import { and, desc, eq, gte } from 'drizzle-orm';
import type { PoiStatusReport, PoiView } from '@app/shared';
import { schema, type Db } from '../db';
import type { RegionRegistry } from './registry';

/** Reports older than this are not shown as the current status. */
export const REPORT_FRESH_HOURS = 12;

const STATUS_FIELDS = ['water', 'temperature', 'queue', 'binFill'] as const;

/**
 * Pack points plus visible community points, each with a merged current status: for every
 * field the newest fresh report that mentions it wins, so a "queue only" report does not
 * wipe out an earlier water-level report.
 */
export async function listPois(db: Db, regions: RegionRegistry, regionId: string): Promise<PoiView[]> {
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
  const community: PoiView[] = (
    await db
      .select()
      .from(schema.communityPois)
      .where(and(eq(schema.communityPois.regionId, regionId), eq(schema.communityPois.hidden, false)))
      .all()
  ).map((c) => ({ id: c.id, type: c.type as PoiView['type'], name: { en: c.name }, location: [c.lng, c.lat], source: 'community' }));

  const since = new Date(Date.now() - REPORT_FRESH_HOURS * 3_600_000).toISOString();
  const reports = await db
    .select()
    .from(schema.poiReports)
    .where(and(eq(schema.poiReports.regionId, regionId), gte(schema.poiReports.reportedAt, since)))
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
  return [...packPois, ...community].map((p) => ({ ...p, latestReport: merged.get(p.id) ?? null }));
}
