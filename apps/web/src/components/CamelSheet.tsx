import { useTranslation } from 'react-i18next';
import type { CamelSighting } from '@app/shared';
import { formatRelativeTime } from '../lib/format';
import { CAMEL_COLOR } from '../map/camelIcons';

/** One sighting, or several made at the same spot, newest first. */
export function CamelSheet({ sightings, onClose }: { sightings: CamelSighting[]; onClose: () => void }) {
  const { t, i18n } = useTranslation();
  const several = sightings.length > 1;
  const details = (s: CamelSighting) => [t('camel.seen', { time: formatRelativeTime(s.seenAt, i18n.language) }), s.nearLitter && t(`camel.nearOf.${s.nearLitter}`), s.waiting && t('camel.waiting')].filter(Boolean).join(' · ');
  return (
    <section className="sheet" aria-labelledby="camels-title">
      <header className="sheet-head">
        <span className="type-dot" style={{ background: CAMEL_COLOR }} aria-hidden />
        <div className="sheet-titles">
          <h2 id="camels-title">{several ? t('camel.group', { count: sightings.length }) : t(`camel.herdOf.${sightings[0]!.herd}` as string)}</h2>
          <p className="muted">{several ? t('camel.groupHint') : details(sightings[0]!)}</p>
        </div>
        <button className="icon-btn" onClick={onClose} aria-label={t('poi.close')}>
          ×
        </button>
      </header>
      {several && (
        <ul className="list">
          {sightings.map((s) => (
            <li key={s.id}>
              <span>
                <strong>{t(`camel.herdOf.${s.herd}` as string)}</strong>
                <br />
                <span className="muted">{details(s)}</span>
              </span>
            </li>
          ))}
        </ul>
      )}
      <p className="muted small">{t('camel.approx')}</p>
    </section>
  );
}
