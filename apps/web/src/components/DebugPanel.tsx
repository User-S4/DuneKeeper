import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { Chevron } from './Chevron';
import { localized } from '../i18n';
import { useRuntime } from '../profile/RuntimeContext';

/** Developer settings: what the app currently knows about the phone, for checking things in the field. */
export function DebugPanel() {
  const { t, i18n } = useTranslation();
  const { config, fix, resolution, offlineReady, simMoveTo } = useRuntime();
  if (!config) return null;

  return (
    <div className="card debug">
      <h2>{t('debug.title')}</h2>
      {simMoveTo && <p className="muted small">{t('debug.tapToMove')}</p>}
      <dl>
        <dt>{t('debug.position')}</dt>
        <dd dir="ltr">{fix ? `${fix.position[1].toFixed(5)}, ${fix.position[0].toFixed(5)}${fix.simulated ? ' (sim)' : ''}` : '-'}</dd>
        <dt>{t('debug.accuracy')}</dt>
        <dd dir="ltr">{fix ? `±${Math.round(fix.accuracy)} m` : '-'}</dd>
        <dt>{t('debug.region')}</dt>
        <dd>{resolution?.region ? localized(resolution.region.name, i18n.language) : '-'}</dd>
        <dt>{t('debug.match')}</dt>
        <dd dir="ltr">{resolution?.match ?? '-'}</dd>
        <dt>{t('debug.offline')}</dt>
        <dd>{t(offlineReady ? 'debug.offlineYes' : 'debug.offlineNo')}</dd>
        <dt>{t('debug.vision')}</dt>
        <dd dir="ltr">
          {config.vision.provider} / {config.vision.model}
        </dd>
      </dl>
      <nav className="nav-rows">
        <Link to="/staff">
          {t('debug.staffLink')}
          <Chevron />
        </Link>
        <Link to="/staff?tab=lab">
          {t('debug.photoTestLink')}
          <Chevron />
        </Link>
      </nav>
    </div>
  );
}
