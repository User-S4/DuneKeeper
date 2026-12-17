import { useTranslation } from 'react-i18next';
import { CAMEL_LITTER_M } from '@app/shared';
import type { StaffStats } from '../api/client';
import { localized } from '../i18n';
import { DailyColumns } from './DailyColumns';
import { HotspotMap } from './HotspotMap';

/** Totals, trends, litter hotspots and the state of each point in one area. */
export function OverviewTab({ stats }: { stats: StaffStats }) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  return (
    <>
      <div className="tiles">
        <Tile label={t('staff.kpi.bottles')} value={stats.totals.bottlesSaved} lang={lang} />
        <Tile label={t('staff.kpi.verified')} value={stats.totals.verifiedCampsites} lang={lang} />
        <Tile label={t('staff.kpi.cleanup')} value={stats.totals.submissions.needs_cleanup ?? 0} lang={lang} />
        <Tile label={t('staff.kpi.review')} value={stats.totals.submissions.needs_review ?? 0} lang={lang} />
        <Tile label={t('staff.kpi.litter')} value={stats.totals.litterItemsFound} lang={lang} />
        <Tile label={t('staff.kpi.reports')} value={stats.totals.reports} lang={lang} />
        <Tile label={t('staff.kpi.checkins')} value={stats.totals.checkins} lang={lang} />
        <Tile label={t('staff.kpi.redeemed')} value={stats.totals.claimsRedeemed} sub={`/ ${stats.totals.claims.toLocaleString(lang)}`} lang={lang} />
      </div>

      <div className="viz-grid-2">
        <DailyColumns
          title={t('staff.chart.bottles')}
          rows={stats.daily}
          series={[{ key: 'bottlesSaved', label: t('staff.kpi.bottles'), color: 'var(--series-1)' }]}
          lang={lang}
          tableLabel={t('staff.showTable')}
        />
        <DailyColumns
          title={t('staff.chart.scans')}
          rows={stats.daily}
          series={[
            { key: 'verified', label: t('staff.kpi.verified'), color: 'var(--series-1)' },
            { key: 'needsCleanup', label: t('staff.kpi.cleanup'), color: 'var(--series-2)' },
          ]}
          lang={lang}
          tableLabel={t('staff.showTable')}
        />
      </div>

      <section className="card">
        <h2>{t('staff.hotspots')}</h2>
        <p className="muted small">{t('staff.hotspotsHint', { count: stats.hotspots.length })}</p>
        <p className="muted small">{t('staff.camelsHint', { days: stats.camels.days, count: stats.camels.sightings.length, near: stats.camels.nearLitter, meters: CAMEL_LITTER_M })}</p>
        <HotspotMap stats={stats} label={t('staff.hotspots')} />
        <p className="muted small">{t('staff.camelsLegend')}</p>
      </section>

      <section className="card">
        <h2>{t('staff.stations')}</h2>
        <table className="table">
          <thead>
            <tr>
              <th scope="col">{t('staff.station')}</th>
              <th scope="col">{t('staff.status')}</th>
            </tr>
          </thead>
          <tbody>
            {stats.stations.map((p) => {
              const r = p.latestReport;
              const parts = [
                r?.water && t(`poi.water.${r.water}`),
                r?.temperature && t(`poi.temperature.${r.temperature}`),
                r?.queue && t(`poi.queue.${r.queue}`),
                r?.binFill && t(`poi.binFill.${r.binFill}`),
              ].filter(Boolean);
              return (
                <tr key={p.id}>
                  <td>
                    {localized(p.name, lang)} <span className="muted small">({t(`layers.${p.type}`)})</span>
                  </td>
                  <td>{parts.length ? parts.join(' · ') : <span className="muted">{t('poi.noReport')}</span>}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </section>
    </>
  );
}

function Tile({ label, value, sub, lang }: { label: string; value: number; sub?: string; lang: string }) {
  return (
    <div className="tile">
      <span className="tile-value">
        {value.toLocaleString(lang)}
        {sub && <span className="tile-sub"> {sub}</span>}
      </span>
      <span className="tile-label">{label}</span>
    </div>
  );
}
