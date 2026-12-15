import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, NavLink, Outlet, useLocation } from 'react-router';
import { BRAND } from '@app/shared';
import { useActivity } from './activity/ActivityContext';
import { LANGUAGES, localized } from './i18n';
import { useDevSettings } from './dev/settings';
import { useRuntime } from './profile/RuntimeContext';
import { outbox } from './sync/outbox';

/** The three parts of a test server's app. */
export type Place = 'preview' | 'dev' | 'staff';

function useOnline() {
  const [online, setOnline] = useState(() => navigator.onLine);
  useEffect(() => {
    const on = () => setOnline(true);
    const off = () => setOnline(false);
    window.addEventListener('online', on);
    window.addEventListener('offline', off);
    return () => {
      window.removeEventListener('online', on);
      window.removeEventListener('offline', off);
    };
  }, []);
  return online;
}

export function AppLayout() {
  const { t, i18n } = useTranslation();
  const { config, configError } = useRuntime();
  const { pendingCount, failedCount, notices, dismiss } = useActivity();
  const online = useOnline();
  const nextLang = LANGUAGES.find((l) => l.code !== i18n.language) ?? LANGUAGES[0];
  // The staff dashboard uses the full screen; the visitor app sits in a phone frame on large screens.
  const path = useLocation().pathname;
  const wide = path.startsWith('/staff');
  const mode = useDevSettings().mode;
  // Where the person is: the badge shows it, and on the mode screen it marks the card they came from.
  const onModeScreen = path === '/mode';
  const [cameFrom, setCameFrom] = useState<Place | null>(null);
  const place: Place = wide ? 'staff' : onModeScreen && cameFrom === 'staff' ? 'staff' : mode;
  useEffect(() => {
    if (!onModeScreen) setCameFrom(place);
  }, [onModeScreen, place]);

  return (
    <div className={wide ? 'app app-wide' : 'app'}>
      <header className="topbar">
        <Link to="/" className="brand-link">
          <img src="/icon.svg" alt="" width={28} height={28} />
          <span className="brand">{BRAND.name}</span>
        </Link>
        {config?.devAllowed && (
          <Link to={place === 'dev' ? '/dev' : '/mode'} className={`badge badge-${place}`}>
            {t(`dev.badge.${place}`)}
          </Link>
        )}
        {config && !config.devAllowed && wide && <span className="badge badge-staff">{t('dev.badge.staff')}</span>}
        {!online && <span className="badge badge-offline">{t('status.offline')}</span>}
        {(pendingCount > 0 || failedCount > 0) && (
          <button className={`badge badge-sync ${failedCount ? 'badge-failed' : ''}`} onClick={() => void outbox.sync()} title={t('sync.tapToRetry')} aria-label={failedCount ? t('sync.failed', { count: failedCount }) : t('sync.pending', { count: pendingCount })}>
            {failedCount ? `! ${failedCount}` : `↑ ${pendingCount}`}
          </button>
        )}
        <button className="lang-btn" onClick={() => void i18n.changeLanguage(nextLang.code)} aria-label={t('language')}>
          {nextLang.label}
        </button>
      </header>

      {configError && !config && (
        <div className="banner banner-error" role="alert">
          {t('status.configError')}
        </div>
      )}

      {!wide && config?.settings?.announcement && (
        <div className="banner announcement" role="status">
          {localized(config.settings.announcement, i18n.language)}
        </div>
      )}

      <main className="content">
        <Outlet context={{ place }} />
      </main>

      <div className="toasts" aria-live="polite">
        {notices.map((n) => (
          <button key={n.id} className={`toast toast-${n.tone}`} onClick={() => dismiss(n.id)}>
            {t(n.key, n.params ?? {})}
          </button>
        ))}
      </div>

      {/* The dashboard has its own navigation. */}
      {!wide && (
        <nav className="tabbar" aria-label="Main">
          <NavLink to="/" end>
            {t('nav.map')}
          </NavLink>
          <NavLink to="/refill">{t('nav.refill')}</NavLink>
          <NavLink to="/leave-clean">{t('nav.leaveClean')}</NavLink>
          <NavLink to="/rewards">{t('nav.rewards')}</NavLink>
        </nav>
      )}
    </div>
  );
}
