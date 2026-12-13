import { useTranslation } from 'react-i18next';

/**
 * Shown when the GPS fix is too rough to pin a campsite or a point (often indoors). Waiting a few
 * seconds or stepping outside usually fixes it; the camper can still go ahead if they choose.
 */
export function WeakGpsNotice({ accuracy, onUseAnyway }: { accuracy: number; onUseAnyway: () => void }) {
  const { t } = useTranslation();
  return (
    <div className="banner" role="status">
      <p>{t('gps.weak', { m: Math.round(accuracy) })}</p>
      <button type="button" className="btn small ghost" onClick={onUseAnyway}>
        {t('gps.useAnyway')}
      </button>
    </div>
  );
}
