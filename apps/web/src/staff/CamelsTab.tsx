import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { HERD_SIZES, NEAR_LITTER, camelDays, camelsSince, pointInArea, type AdminArea, type HerdSize, type LngLat, type NearLitter, type StaffCamelSighting } from '@app/shared';
import { adminApi } from '../api/client';
import { ConfirmButton, Seg } from '../components/controls';
import { Choice } from '../components/ReportForm';
import { formatRelativeTime } from '../lib/format';
import { AdminMap } from './AdminMap';
import { ErrorNote, PositionField, useAction, type SectionProps } from './shared';

/** Camel sightings of one area: look at them, add one, delete wrong ones. */
export function CamelsTab({ state, area, me }: SectionProps) {
  const { t, i18n } = useTranslation();
  const [data, setData] = useState<{ camels: StaffCamelSighting[]; more: boolean } | null>(null);
  const [adding, setAdding] = useState(false);
  const { busy, error, run } = useAction();
  const areaId = area?.id ?? null;
  const wanted = useRef(areaId);

  const load = useCallback(async () => {
    wanted.current = areaId;
    if (!areaId) return;
    const r = await adminApi.camels(areaId);
    if (wanted.current === areaId) setData(r); // another area may have been picked meanwhile
  }, [areaId]);
  useEffect(() => {
    setData(null);
    setAdding(false);
    void run(load);
    // `run` is recreated on every render; loading again is only needed for another area.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [load]);

  const days = camelDays(state.settings);
  const since = camelsSince(days);
  const areas = useMemo(() => (area ? [{ id: area.id, boundary: area.boundary, current: true }] : []), [area]);
  // The list's order is newest first; on the map the newest should lie on top.
  const points = useMemo(() => (data?.camels ?? []).map((s) => ({ id: s.id, type: 'camel' as const, location: s.location, off: s.seenAt < camelsSince(days) || s.tester })).reverse(), [data, days]);

  if (!area) return <p className="muted">{t('admin.noArea')}</p>;
  if (!data) return error ? <ErrorNote error={error} /> : <p className="muted">{t('status.loading')}</p>;
  if (adding)
    return (
      <AddCamels
        area={area}
        me={me}
        onClose={() => setAdding(false)}
        onSaved={async () => {
          await load();
          setAdding(false);
        }}
      />
    );

  return (
    <>
      <div className="section-head">
        <h2>{t('admin.camels.title')}</h2>
        <button className="btn small primary" disabled={!state.canEdit} onClick={() => setAdding(true)}>
          + {t('admin.camels.add')}
        </button>
      </div>
      <p className="muted">{t('admin.camels.intro', { days })}</p>
      <ErrorNote error={error} />
      <AdminMap label={t('admin.camels.title')} areas={areas} points={points} me={me} view={{ key: area.id, boundary: area.boundary }} />
      {data.camels.length === 0 ? (
        <p className="muted">{t('admin.camels.empty')}</p>
      ) : (
        <ul className="list card">
          {data.camels.map((s) => (
            <li key={s.id} className={s.seenAt < since ? 'hidden-row' : ''}>
              <div className="row-button">
                <strong>{t(`camel.herdOf.${s.herd}` as string)}</strong>
                <span className="muted small">
                  {[t('camel.seen', { time: formatRelativeTime(s.seenAt, i18n.language) }), new Date(s.seenAt).toLocaleString(i18n.language, { dateStyle: 'medium', timeStyle: 'short' }), s.nearLitter && t(`camel.nearOf.${s.nearLitter}`)].filter(Boolean).join(' · ')}
                </span>
              </div>
              {s.byStaff && <span className="tag">{t('admin.camels.byStaff')}</span>}
              {s.tester && <span className="tag">{t('admin.points.tester')}</span>}
              {s.seenAt < since && <span className="tag">{t('admin.camels.old')}</span>}
              {s.demo ? (
                <span className="tag">{t('admin.camels.demo')}</span>
              ) : (
                <ConfirmButton label={t('admin.delete')} confirm={t('admin.camels.deleteConfirm')} disabled={busy || !state.canEdit} onConfirm={() => void run(() => adminApi.deleteCamels(area.id, s.id).then(load))} />
              )}
            </li>
          ))}
        </ul>
      )}
      {data.more && <p className="muted small">{t('admin.camels.more', { count: data.camels.length })}</p>}
    </>
  );
}

/** A moment as the value of a date and time field, in the device's time zone. */
const localInput = (d: Date) => new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);

function AddCamels({ area, me, onClose, onSaved }: { area: AdminArea; me: LngLat | null; onClose: () => void; onSaved: () => Promise<void> }) {
  const { t } = useTranslation();
  const inside = (pt: LngLat) => pointInArea(pt, area.boundary);
  const [location, setLocation] = useState<LngLat | null>(null);
  const [herd, setHerd] = useState<HerdSize>('2-5');
  const [nearLitter, setNearLitter] = useState<NearLitter>();
  const [seen, setSeen] = useState(() => localInput(new Date()));
  const { busy, error, run } = useAction();
  const at = new Date(seen);
  const badTime = Number.isNaN(at.getTime()) || at.getTime() > Date.now();

  return (
    <div className="editor">
      <div className="editor-map">
        <AdminMap label={t('admin.camels.where')} areas={[{ id: area.id, boundary: area.boundary, current: true }]} pin={location} me={me} view={{ key: area.id, boundary: area.boundary }} onTap={setLocation} />
      </div>
      <div className="editor-form">
        <h2>{t('admin.camels.add')}</h2>
        <PositionField label={t('admin.camels.where')} value={location} me={me} onChange={setLocation} />
        {location && !inside(location) && <p className="banner rounded">{t('admin.error.outside_region')}</p>}
        <p className="field-label">{t('camel.howMany')}</p>
        <Seg value={herd} options={HERD_SIZES.map((h) => ({ value: h, label: t(`camel.herd.${h}` as string) }))} onChange={setHerd} />
        <Choice label={t('camel.askLitter')} options={NEAR_LITTER} value={nearLitter} onChange={setNearLitter} tKey="camel.near" />
        <label className="field">
          <span>{t('admin.camels.when')}</span>
          <input type="datetime-local" value={seen} max={localInput(new Date())} aria-invalid={badTime} onChange={(e) => setSeen(e.target.value)} />
        </label>
        {badTime && <p className="field-error">{t('admin.error.in_future')}</p>}
        <ErrorNote error={error} />
        <div className="row">
          <button type="button" className="btn ghost" onClick={onClose}>
            {t('common.cancel')}
          </button>
          <button
            type="button"
            className="btn primary"
            disabled={busy || !location || !inside(location) || badTime}
            onClick={() =>
              void run(async () => {
                await adminApi.addCamels(area.id, { herd, nearLitter, location: location!, seenAt: at.toISOString() });
                await onSaved();
              })
            }
          >
            {t('admin.save')}
          </button>
        </div>
      </div>
    </div>
  );
}
