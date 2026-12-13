import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { GOOD_FIX_ACCURACY_M, POI_TYPES, type PoiType } from '@app/shared';
import { paths } from '../api/client';
import { useActivity } from '../activity/ActivityContext';
import type { Fix } from '../location/sources';
import { outbox } from '../sync/outbox';
import { WeakGpsNotice } from './WeakGpsNotice';

/** Field/sim only: drop a bin, refill point or drop-off at the device's current position. */
export function AddPointForm({ regionId, fix, onDone }: { regionId: string; fix: Fix; onDone: () => void }) {
  const { t } = useTranslation();
  const { notify } = useActivity();
  const [type, setType] = useState<PoiType>('bin');
  const [name, setName] = useState('');
  const [useAnyway, setUseAnyway] = useState(false);
  const weakFix = fix.accuracy > GOOD_FIX_ACCURACY_M && !useAnyway;

  async function submit() {
    await outbox.enqueue('community_poi', regionId, paths.communityPois(regionId), {
      clientId: crypto.randomUUID(),
      type,
      name: name.trim() || t(`layers.${type}`),
      location: fix.position,
      createdAt: new Date().toISOString(),
    });
    notify({ tone: 'ok', key: 'addPoint.saved' });
    onDone();
  }

  return (
    <section className="sheet" aria-labelledby="add-title">
      <h2 id="add-title">{t('addPoint.title')}</h2>
      <p className="muted">{t('addPoint.hint')}</p>
      {weakFix && <WeakGpsNotice accuracy={fix.accuracy} onUseAnyway={() => setUseAnyway(true)} />}
      <form
        className="report-form"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <fieldset className="choice">
          <legend>{t('addPoint.type')}</legend>
          <div className="seg">
            {POI_TYPES.map((p) => (
              <button type="button" key={p} aria-pressed={type === p} onClick={() => setType(p)}>
                {t(`layers.${p}`)}
              </button>
            ))}
          </div>
        </fieldset>
        <label className="field">
          <span>{t('addPoint.name')}</span>
          <input value={name} onChange={(e) => setName(e.target.value)} maxLength={80} placeholder={t(`layers.${type}`)} />
        </label>
        <div className="row">
          <button type="button" className="btn ghost" onClick={onDone}>
            {t('common.cancel')}
          </button>
          <button type="submit" className="btn primary" disabled={weakFix}>
            {t('addPoint.save')}
          </button>
        </div>
      </form>
    </section>
  );
}
