import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { GOOD_FIX_ACCURACY_M, HERD_SIZES, NEAR_LITTER, POI_TYPES, type CamelSightingInput, type HerdSize, type LngLat, type NearLitter, type PoiType } from '@app/shared';
import { paths } from '../api/client';
import { useActivity } from '../activity/ActivityContext';
import type { Fix } from '../location/sources';
import { formatCoords, parseCoords } from '../lib/coords';
import { outbox } from '../sync/outbox';
import { Choice } from './ReportForm';
import { WeakGpsNotice } from './WeakGpsNotice';

interface Props {
  regionId: string | null;
  fix: Fix | null;
  /** Dev mode: the chosen spot, which can be anywhere. Without `onPin`, the point goes where the phone is. */
  pin?: LngLat | null;
  onPin?: (pt: LngLat) => void;
  onDone: () => void;
}

/**
 * Add a bin, refill point or drop-off: where the phone is, or (dev mode) anywhere on the map.
 * Dev mode can also put a camel sighting anywhere, to try out the camel map.
 */
export function AddPointForm({ regionId, fix, pin = null, onPin, onDone }: Props) {
  const { t } = useTranslation();
  const { notifyOutcome } = useActivity();
  const [type, setType] = useState<PoiType | 'camel'>('bin');
  const [herd, setHerd] = useState<HerdSize>();
  const [nearLitter, setNearLitter] = useState<NearLitter>();
  const camel = type === 'camel';
  const [name, setName] = useState('');
  const [useAnyway, setUseAnyway] = useState(false);
  const weakFix = !onPin && !!fix && (!!fix.old || fix.accuracy > GOOD_FIX_ACCURACY_M) && !useAnyway;
  const location = onPin ? pin : (fix?.position ?? null);

  // The text follows the pin; typing or pasting a position (or a map link) moves the pin.
  const [text, setText] = useState('');
  const [typing, setTyping] = useState(false);
  useEffect(() => {
    if (!typing) setText(pin ? formatCoords(pin) : '');
  }, [pin, typing]);
  const badText = typing && text.trim() !== '' && !parseCoords(text);

  async function submit() {
    if (!location || !regionId) return;
    if (type === 'camel') {
      if (!herd) return;
      // Sent like a camper's report, so the server's checks (such as the wait between reports) apply.
      const sighting: CamelSightingInput = { clientId: crypto.randomUUID(), herd, nearLitter, location, seenAt: new Date().toISOString() };
      const item = await outbox.enqueue('camel_sighting', regionId, paths.camels(regionId), sighting);
      onDone();
      void notifyOutcome(item, 'report.sent', 'report.queued');
      return;
    }
    const item = await outbox.enqueue('community_poi', regionId, paths.communityPois(regionId), {
      clientId: crypto.randomUUID(),
      type,
      name: name.trim() || t(`layers.${type}`),
      location,
      createdAt: new Date().toISOString(),
    });
    onDone();
    void notifyOutcome(item, 'addPoint.saved', 'addPoint.queued');
  }

  return (
    <section className="sheet" aria-labelledby="add-title">
      <h2 id="add-title">{t(onPin ? 'addPoint.titleAnywhere' : 'addPoint.title')}</h2>
      <p className="muted">{t(onPin ? 'addPoint.hintAnywhere' : 'addPoint.hint')}</p>
      {weakFix && fix && <WeakGpsNotice fix={fix} onUseAnyway={() => setUseAnyway(true)} />}
      <form
        className="report-form"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        {onPin && (
          <div className="row place-row">
            <label className="field grow">
              <span>{t('addPoint.place')}</span>
              <input
                dir="ltr"
                value={text}
                placeholder="24.453900, 54.377300"
                aria-invalid={badText}
                onFocus={() => setTyping(true)}
                onBlur={() => setTyping(false)}
                onChange={(e) => {
                  setText(e.target.value);
                  const pt = parseCoords(e.target.value);
                  if (pt) onPin(pt);
                }}
              />
            </label>
            {fix && (
              <button type="button" className="btn" onClick={() => onPin(fix.position)}>
                {t('addPoint.here')}
              </button>
            )}
          </div>
        )}
        <fieldset className="choice">
          <legend>{t('addPoint.type')}</legend>
          <div className="seg wrap">
            {POI_TYPES.map((p) => (
              <button type="button" key={p} aria-pressed={type === p} onClick={() => setType(p)}>
                {t(`layers.${p}`)}
              </button>
            ))}
            {onPin && (
              <button type="button" aria-pressed={camel} onClick={() => setType('camel')}>
                {t('addPoint.camel')}
              </button>
            )}
          </div>
        </fieldset>
        {camel ? (
          <>
            <Choice label={t('camel.howMany')} options={HERD_SIZES} value={herd} onChange={setHerd} tKey="camel.herd" />
            <Choice label={t('camel.askLitter')} options={NEAR_LITTER} value={nearLitter} onChange={setNearLitter} tKey="camel.near" />
          </>
        ) : (
          <label className="field">
            <span>{t('addPoint.name')}</span>
            <input value={name} onChange={(e) => setName(e.target.value)} maxLength={80} placeholder={t(`layers.${type}`)} />
          </label>
        )}
        <div className="row">
          <button type="button" className="btn ghost" onClick={onDone}>
            {t('common.cancel')}
          </button>
          <button type="submit" className="btn primary" disabled={weakFix || !location || !regionId || badText || (camel && !herd)}>
            {t('addPoint.save')}
          </button>
        </div>
      </form>
    </section>
  );
}
