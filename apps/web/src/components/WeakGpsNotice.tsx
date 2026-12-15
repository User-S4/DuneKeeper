import { useTranslation } from 'react-i18next';
import { formatRelativeTime } from '../lib/format';
import type { Fix } from '../location/sources';

/**
 * Shown when the GPS fix is too rough to pin a campsite or a point (often indoors), or there is only the last known position. Waiting a few
 * seconds or stepping outside usually fixes it; the camper can still go ahead if they choose.
 */
export function WeakGpsNotice({ fix, onUseAnyway }: { fix: Fix; onUseAnyway: () => void }) {
  const { t, i18n } = useTranslation();
  return (
    <div className="banner" role="status">
      <p>{fix.old ? t('gps.old', { time: formatRelativeTime(new Date(fix.timestamp).toISOString(), i18n.language) }) : t('gps.weak', { m: Math.round(fix.accuracy) })}</p>
      <button type="button" className="btn small ghost" onClick={onUseAnyway}>
        {t(fix.old ? 'gps.useOld' : 'gps.useAnyway')}
      </button>
    </div>
  );
}
