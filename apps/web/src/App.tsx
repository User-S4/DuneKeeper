import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, NavLink, Outlet, useLocation } from 'react-router';
import { BRAND } from '@app/shared';
import { useActivity } from './activity/ActivityContext';
import { LANGUAGES, localized } from './i18n';
import { useDevSettings } from './dev/settings';
import { useRuntime } from './profile/RuntimeContext';
import { SyncPanel } from './components/SyncPanel';
import { toggleTheme, useTheme } from './lib/theme';

/** Tab bar icons, drawn as 24 px line icons in the style of SF Symbols. */
const TAB_ICONS = {
  // A folded map
  map: 'M9 4.5 3.5 6.6v13l5.5-2.1 6 2.1 5.5-2.1v-13L15 6.6l-6-2.1Zm0 0v13m6-10.9v13',
  // A water drop
  refill: 'M12 3.5c3.2 4 6 7.4 6 10.7a6 6 0 0 1-12 0c0-3.3 2.8-6.7 6-10.7Zm-2.6 10.8a2.6 2.6 0 0 0 2.6 2.6',
  // A circle being scanned, with a check: the 360° turn and its result
  leaveClean: 'M20 12a8 8 0 1 1-2.34-5.66M20 4.5v4h-4M8.5 12.2l2.4 2.4 4.6-4.8',
  // A gift
  rewards: 'M4.5 10.5h15v9.5h-15zM3.5 7h17v3.5h-17zM12 7v13M12 7c-1.2-2.6-4.6-3.6-5.4-1.6C5.9 7 9 7 12 7Zm0 0c1.2-2.6 4.6-3.6 5.4-1.6C18.1 7 15 7 12 7Z',
};

/** Top bar icons: a globe for the language, and the mode a tap switches to. */
const GLOBE = 'M12 3.5a8.5 8.5 0 1 0 0 17 8.5 8.5 0 0 0 0-17Zm-8.5 8.5h17M12 3.5c2.3 2.4 3.5 5.2 3.5 8.5s-1.2 6.1-3.5 8.5c-2.3-2.4-3.5-5.2-3.5-8.5s1.2-6.1 3.5-8.5Z';
const SUN = 'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8ZM12 2.8v2M12 19.2v2M2.8 12h2M19.2 12h2M5.5 5.5l1.4 1.4M17.1 17.1l1.4 1.4M5.5 18.5l1.4-1.4M17.1 6.9l1.4-1.4';
const MOON = 'M19.6 14.6A8 8 0 0 1 9.4 4.4a8 8 0 1 0 10.2 10.2Z';

function TabIcon({ d }: { d: string }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d={d} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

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
  const [showQueue, setShowQueue] = useState(false);
  const closeQueue = useCallback(() => setShowQueue(false), []);
  const queued = pendingCount + failedCount;
  // Emptied while open: the next thing to wait shouldn't pop it open again.
  useEffect(() => {
    if (!queued) setShowQueue(false);
  }, [queued]);
  const theme = useTheme();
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
          {/* The logo drawn for each mode: its ring has a gap in the background colour. */}
          <img src={theme === 'dark' ? '/logo-dark.png' : '/logo-light.png'} alt="" width={30} height={30} />
          <span className="brand">{BRAND.name}</span>
        </Link>
        {config?.devAllowed && (
          <Link to="/mode" className={`badge badge-${place}`}>
            {t(`dev.badge.${place}`)}
          </Link>
        )}
        {config && !config.devAllowed && wide && <span className="badge badge-staff">{t('dev.badge.staff')}</span>}
        {!online && <span className="badge badge-offline">{t('status.offline')}</span>}
        {queued > 0 && (
          <button className={`badge badge-sync ${failedCount ? 'badge-failed' : ''}`} onClick={() => setShowQueue((v) => !v)} aria-expanded={showQueue} title={t('sync.title')} aria-label={failedCount ? t('sync.failed', { count: failedCount }) : t('sync.pending', { count: pendingCount })}>
            {failedCount ? `! ${failedCount}` : `↑ ${pendingCount}`}
          </button>
        )}
        <button
          className="lang-btn"
          onClick={() => void i18n.changeLanguage(nextLang.code)}
          aria-label={`${t('language')}: ${nextLang.label}`}
          title={nextLang.label}
          lang={nextLang.code}
        >
          <svg viewBox="0 0 24 24" width="17" height="17" aria-hidden="true">
            <path d={GLOBE} fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
          </svg>
          {nextLang.code.toUpperCase()}
        </button>
        <button className="theme-btn" onClick={toggleTheme} aria-label={t(theme === 'dark' ? 'theme.toLight' : 'theme.toDark')} title={t(theme === 'dark' ? 'theme.toLight' : 'theme.toDark')}>
          <svg viewBox="0 0 24 24" width="19" height="19" aria-hidden="true">
            {theme === 'dark' ? (
              <path d={SUN} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
            ) : (
              <path d={MOON} fill="currentColor" />
            )}
          </svg>
        </button>
      </header>

      {showQueue && queued > 0 && <SyncPanel online={online} onClose={closeQueue} />}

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
            <TabIcon d={TAB_ICONS.map} />
            <span>{t('nav.map')}</span>
          </NavLink>
          <NavLink to="/refill">
            <TabIcon d={TAB_ICONS.refill} />
            <span>{t('nav.refill')}</span>
          </NavLink>
          <NavLink to="/leave-clean">
            <TabIcon d={TAB_ICONS.leaveClean} />
            <span>{t('nav.leaveClean')}</span>
          </NavLink>
          <NavLink to="/rewards">
            <TabIcon d={TAB_ICONS.rewards} />
            <span>{t('nav.rewards')}</span>
          </NavLink>
        </nav>
      )}
    </div>
  );
}
