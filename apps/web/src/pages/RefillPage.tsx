import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate, useParams } from 'react-router';
import { haversineMeters } from '@app/shared';
import { useActivity } from '../activity/ActivityContext';
import { useLogRefill } from '../activity/useRefill';
import { GlyphBadge } from '../components/PoiIcon';
import { QrScanner } from '../components/QrScanner';
import { localized } from '../i18n';
import { formatDistance, formatRelativeTime } from '../lib/format';
import { parseStationToken } from '../lib/qr';
import { POI_GLYPHS } from '../map/poiIcons';
import { POI_COLORS } from '../map/poiStyle';
import { areaMessage, useRuntime } from '../profile/RuntimeContext';
import { useOutbox } from '../sync/useOutbox';

export function RefillPage() {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  const { config, pois, fix, resolution } = useRuntime();
  const { summary } = useActivity();
  const logRefill = useLogRefill();
  const items = useOutbox();
  const [scanning, setScanning] = useState(false);
  const [manual, setManual] = useState('');

  const stations = useMemo(() => {
    const list = pois.filter((p) => p.type === 'refill_station');
    if (!fix) return list;
    return [...list].sort((a, b) => haversineMeters(fix.position, a.location) - haversineMeters(fix.position, b.location));
  }, [pois, fix]);
  const nearest = stations[0];
  const pendingRefills = items.filter((i) => i.kind === 'refill' && i.state === 'pending').length;
  const testing = !!config?.profile.debugPanel;

  const onToken = useCallback(
    (token: string) => {
      setScanning(false);
      void logRefill(token);
    },
    [logRefill],
  );

  // Refills belong to an area, so there is nothing to log outside all of them.
  if (resolution && !resolution.region) {
    return (
      <div className="page">
        <h1>{t('refill.title')}</h1>
        <p className="muted">{t(areaMessage(resolution))}</p>
      </div>
    );
  }

  return (
    <div className="page">
      <h1>{t('refill.title')}</h1>
      <p className="muted">{t('refill.intro')}</p>

      <div className="stat-row">
        <div className="stat">
          <span className="stat-value">{summary?.bottlesSaved ?? '–'}</span>
          <span className="stat-label">{t('refill.bottlesSaved')}</span>
        </div>
        {pendingRefills > 0 && (
          <div className="stat">
            <span className="stat-value">{pendingRefills}</span>
            <span className="stat-label">{t('refill.pending')}</span>
          </div>
        )}
      </div>

      {scanning ? (
        <QrScanner onToken={onToken} onClose={() => setScanning(false)} />
      ) : (
        <button className="btn primary big" onClick={() => setScanning(true)}>
          {t('refill.scan')}
        </button>
      )}

      <form
        className="inline-form"
        onSubmit={(e) => {
          e.preventDefault();
          const token = parseStationToken(manual);
          if (token) {
            void logRefill(token);
            setManual('');
          }
        }}
      >
        <label className="field grow">
          <span>{t('refill.manualLabel')}</span>
          <input value={manual} onChange={(e) => setManual(e.target.value)} autoCapitalize="off" autoCorrect="off" spellCheck={false} />
        </label>
        <button className="btn" type="submit" disabled={!parseStationToken(manual)}>
          {t('refill.manualSubmit')}
        </button>
      </form>

      {nearest && (
        <Link className="nearest-link" to={`/?point=${encodeURIComponent(nearest.id)}`}>
          <GlyphBadge glyph={POI_GLYPHS.refill_station} color={POI_COLORS.refill_station} size={30} />
          <span className="nearest-text">
            <span className="muted small">{t('refill.nearest')}</span>
            <span>
              <strong>{localized(nearest.name, lang)}</strong>
              {fix && <span className="muted"> · {formatDistance(haversineMeters(fix.position, nearest.location), lang)}</span>}
              {nearest.latestReport?.water && <span className="muted"> · {t(`poi.water.${nearest.latestReport.water}`)}</span>}
            </span>
          </span>
          <span className="place-link-action">{t('refill.showOnMap')}</span>
        </Link>
      )}

      {testing && stations.some((s) => s.demoQrToken || s.source === 'community') && (
        <section className="card test-card">
          <h2>{t('refill.simulateTitle')}</h2>
          <p className="muted">{t('refill.simulateHint')}</p>
          <ul className="list">
            {stations.map((s) => {
              const token = s.demoQrToken ?? (s.source === 'community' ? s.id : null);
              if (!token) return null;
              return (
                <li key={s.id}>
                  <span>{localized(s.name, lang)}</span>
                  <button className="btn small" onClick={() => void logRefill(token)}>
                    {t('refill.simulateScan')}
                  </button>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {summary && summary.refills.length > 0 && (
        <section className="card">
          <h2>{t('refill.recent')}</h2>
          <ul className="list">
            {summary.refills.slice(0, 8).map((r) => {
              // The station may be unknown here: deleted since, or the list is still loading.
              const name = pois.find((x) => x.id === r.poiId)?.name ?? r.name;
              return (
                <li key={r.clientId}>
                  <span>{name ? localized(name, lang) : t('refill.station')}</span>
                  <span className="muted">{formatRelativeTime(r.scannedAt, lang)}</span>
                </li>
              );
            })}
          </ul>
        </section>
      )}
    </div>
  );
}

/** Opened by the phone's camera app from a printed station QR (`/r/<token>`). Logs once, then shows the refill page. */
export function RefillLanding() {
  const { token } = useParams();
  const navigate = useNavigate();
  const { t } = useTranslation();
  const { resolution, fix } = useRuntime();
  const logRefill = useLogRefill();
  const doneRef = useRef(false);
  const ready = !!resolution?.region && !!fix;

  useEffect(() => {
    if (!token || doneRef.current || !ready) return;
    doneRef.current = true;
    void logRefill(token).then(() => navigate('/refill', { replace: true }));
  }, [token, ready, logRefill, navigate]);

  return (
    <div className="page">
      <h1>{t('refill.title')}</h1>
      <p className="muted">{t(fix ? areaMessage(resolution) : 'status.locating')}</p>
    </div>
  );
}
