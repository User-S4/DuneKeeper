import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { CAMEL_SPOT_M, HERD_SIZES, NEAR_LITTER, camelWaitMinutes, recentSameCamels, type AppMode, type CamelSightingInput, type HerdSize, type NearLitter } from '@app/shared';
import { paths } from '../api/client';
import { useActivity } from '../activity/ActivityContext';
import { useDevSettings } from '../dev/settings';
import { formatRelativeTime } from '../lib/format';
import { readJson, writeLocal } from '../lib/storage';
import type { Fix } from '../location/sources';
import { useRuntime } from '../profile/RuntimeContext';
import { outbox } from '../sync/outbox';
import { Choice } from './ReportForm';
import { WeakGpsNotice } from './WeakGpsNotice';

type Mine = Pick<CamelSightingInput, 'location' | 'seenAt'>;
/** What this phone reported in the last day, so it knows without signal whether it has to wait. The server checks again. */
const mineKey = (mode: AppMode) => `camels:mine:${mode}`;
const readMine = (mode: AppMode) => readJson<Mine[]>(mineKey(mode)) ?? [];
const DAY_MS = 86_400_000;

/** Report camels where the phone is. Queued in the outbox, so it works without signal and keeps the time they were seen. */
export function CamelForm({ regionId, fix, onDone }: { regionId: string; fix: Fix; onDone: () => void }) {
  const { t, i18n } = useTranslation();
  const { notify } = useActivity();
  const { config } = useRuntime();
  const { mode } = useDevSettings();
  const wait = camelWaitMinutes(config?.settings);
  // Counts down while the form is open, and opens it by itself.
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 5_000);
    return () => window.clearInterval(id);
  }, []);
  const earlier = recentSameCamels(readMine(mode), fix.position, now, wait);
  const [herd, setHerd] = useState<HerdSize>();
  const [nearLitter, setNearLitter] = useState<NearLitter>();
  const [useAnyway, setUseAnyway] = useState(false);
  // The map rounds the position anyway, so only a really rough or old one matters.
  const weakFix = (!!fix.old || fix.accuracy > CAMEL_SPOT_M) && !useAnyway;

  async function submit() {
    if (!herd || recentSameCamels(readMine(mode), fix.position, Date.now(), wait)) return;
    const sighting: CamelSightingInput = { clientId: crypto.randomUUID(), herd, nearLitter, location: fix.position, accuracy: fix.accuracy, seenAt: new Date().toISOString() };
    await outbox.enqueue('camel_sighting', regionId, paths.camels(regionId), sighting);
    const { location, seenAt } = sighting;
    writeLocal(mineKey(mode), JSON.stringify([{ location, seenAt }, ...readMine(mode).filter((s) => Date.now() - new Date(s.seenAt).getTime() < DAY_MS)]));
    notify({ tone: 'ok', key: navigator.onLine ? 'report.sent' : 'report.queued' });
    onDone();
  }

  if (earlier) {
    const minutes = Math.max(1, Math.ceil((new Date(earlier.seenAt).getTime() + wait * 60_000 - now) / 60_000));
    return (
      <section className="sheet" aria-labelledby="camel-title">
        <h2 id="camel-title">{t('camel.button')}</h2>
        <p className="banner" role="status">
          {t('camel.wait', { time: formatRelativeTime(earlier.seenAt, i18n.language), minutes })}
        </p>
        <p className="muted">{t('camel.waitHint')}</p>
        <div className="row">
          <button type="button" className="btn" onClick={onDone}>
            {t('common.close')}
          </button>
        </div>
      </section>
    );
  }

  return (
    <section className="sheet" aria-labelledby="camel-title">
      <h2 id="camel-title">{t('camel.button')}</h2>
      <p className="muted">{t('camel.hint')}</p>
      {weakFix && <WeakGpsNotice fix={fix} onUseAnyway={() => setUseAnyway(true)} />}
      <form
        className="report-form"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <Choice label={t('camel.howMany')} options={HERD_SIZES} value={herd} onChange={setHerd} tKey="camel.herd" />
        <Choice label={t('camel.askLitter')} options={NEAR_LITTER} value={nearLitter} onChange={setNearLitter} tKey="camel.near" />
        <div className="row">
          <button type="button" className="btn ghost" onClick={onDone}>
            {t('common.cancel')}
          </button>
          <button type="submit" className="btn primary" disabled={!herd || weakFix}>
            {t('report.submit')}
          </button>
        </div>
      </form>
    </section>
  );
}
