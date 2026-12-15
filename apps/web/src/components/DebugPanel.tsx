import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { localized } from '../i18n';
import { useRuntime } from '../profile/RuntimeContext';

/** Shown in sim and field profiles only. Collapsed by default so it never hides the map. */
export function DebugPanel() {
  const { t, i18n } = useTranslation();
  const { config, fix, resolution, offlineReady, simMoveTo } = useRuntime();
  const [open, setOpen] = useState(false);
  if (!config?.profile.debugPanel) return null;

  return (
    <details className="debug" open={open} onToggle={(e) => setOpen((e.target as HTMLDetailsElement).open)}>
      <summary>{t('debug.title')}</summary>
      {simMoveTo && <p className="muted">{t('debug.tapToMove')}</p>}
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
      <p className="row">
        <Link to="/staff">{t('debug.staffLink')}</Link>
        <Link to="/staff?tab=lab">{t('debug.photoTestLink')}</Link>
      </p>
    </details>
  );
}
