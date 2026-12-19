import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { REPORT_MAX_DISTANCE_M, anywhereOn, haversineMeters, type PoiView } from '@app/shared';
import { useDevSettings } from '../dev/settings';
import { useRuntime } from '../profile/RuntimeContext';
import { localized } from '../i18n';
import { formatDistance, formatRelativeTime } from '../lib/format';
import type { Fix } from '../location/sources';
import { POI_GLYPHS } from '../map/poiIcons';
import { POI_COLORS } from '../map/poiStyle';
import { GlyphBadge } from './PoiIcon';
import { directionsUrl } from '../lib/directions';
import { ReportForm } from './ReportForm';

interface Props {
  poi: PoiView;
  regionId: string;
  fix: Fix | null;
  onClose: () => void;
}

export function PoiSheet({ poi, regionId, fix, onClose }: Props) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  const [reporting, setReporting] = useState(false);
  const r = poi.latestReport;
  const canReport = poi.type !== 'dropoff';
  // The server refuses a report from further away (except in Developer mode or with a simulated location), so say it first.
  const { config } = useRuntime();
  const dev = useDevSettings();
  const anywhere = config?.profile.location === 'simulated' || (!!config?.devAllowed && anywhereOn(dev));
  const blocked = anywhere ? null : !fix ? 'report.needsLocation' : haversineMeters(fix.position, poi.location) > REPORT_MAX_DISTANCE_M ? 'report.tooFar' : null;

  const statusParts: string[] = [];
  if (r?.water) statusParts.push(t(`poi.water.${r.water}`));
  if (r?.temperature) statusParts.push(t(`poi.temperature.${r.temperature}`));
  if (r?.queue) statusParts.push(t(`poi.queue.${r.queue}`));
  if (r?.binFill) statusParts.push(t(`poi.binFill.${r.binFill}`));

  return (
    <section className="sheet" aria-labelledby="poi-title">
      <header className="sheet-head">
        <GlyphBadge glyph={POI_GLYPHS[poi.type]} color={POI_COLORS[poi.type]} size={34} />
        <div className="sheet-titles">
          <h2 id="poi-title">{localized(poi.name, lang)}</h2>
          <p className="muted">
            {t(`layers.${poi.type}`)}
            {fix ? ` · ${t('poi.distance', { distance: formatDistance(haversineMeters(fix.position, poi.location), lang) })}` : ''}
          </p>
        </div>
        <button className="icon-btn" onClick={onClose} aria-label={t('poi.close')}>
          ×
        </button>
      </header>

      {poi.operator && <p className="muted">{t('poi.operator', { name: poi.operator })}</p>}
      {poi.source === 'community' && <p className="muted">{t('poi.community')}</p>}
      {poi.notes && <p>{localized(poi.notes, lang)}</p>}

      {reporting && !blocked ? (
        <ReportForm poi={poi} regionId={regionId} fix={fix} onDone={() => setReporting(false)} />
      ) : (
        <>
          {canReport && (
            <div className="status-row">
              {r ? (
                <>
                  <strong>{statusParts.join(' · ')}</strong>
                  <span className="muted">{t('poi.lastReport', { time: formatRelativeTime(r.reportedAt, lang) })}</span>
                </>
              ) : (
                <span className="muted">{t('poi.noReport')}</span>
              )}
            </div>
          )}
          <div className="sheet-actions">
            {/* Opens the phone's maps app, with directions from where it is now. */}
            <a className="btn directions-btn" href={directionsUrl(poi.location)} target="_blank" rel="noopener noreferrer">
              <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
                <path d="M12 2.8 20.6 12 12 21.2 3.4 12Z M9 13.5V11h5.2M12.4 8.6 14.6 11l-2.2 2.4" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" strokeLinecap="round" />
              </svg>
              {t('poi.directions')}
            </a>
            {canReport && (
              <button className="btn" disabled={!!blocked} onClick={() => setReporting(true)}>
                {t('report.open')}
              </button>
            )}
          </div>
          {canReport && blocked && <p className="muted small report-blocked">{t(blocked)}</p>}
        </>
      )}
    </section>
  );
}
