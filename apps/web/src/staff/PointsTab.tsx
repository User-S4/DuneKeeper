import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { POI_TYPES, pointInArea, type AdminArea, type AdminPoint, type AdminPointInput, type AdminState, type LngLat, type PoiType, type StationCode } from '@app/shared';
import { adminApi, staffApi, type AreaPoints } from '../api/client';
import { ConfirmButton, Seg, Toggle } from '../components/controls';
import { QrScanner } from '../components/QrScanner';
import { localized } from '../i18n';
import { codeFrom, parseImport } from '../lib/coords';
import { parseStationToken } from '../lib/qr';
import { GlyphBadge } from '../components/PoiIcon';
import { POI_GLYPHS } from '../map/poiIcons';
import { POI_COLORS } from '../map/poiStyle';
import { AdminMap } from './AdminMap';
import { StationCodes } from './StationCodes';
import { ErrorNote, NameFields, PositionField, nameDraft, useAction, type SectionProps } from './shared';
import { Chevron } from '../components/Chevron';

/** Whether campers at a position can use the app there: some area covers it, whichever one the point was made in. */
const usableAt = (state: AdminState, pt: LngLat) => state.testAreasOn || state.areas.some((a) => a.active && a.source !== 'test' && pointInArea(pt, a.boundary));

type View = { kind: 'list' } | { kind: 'edit'; point: AdminPoint | null } | { kind: 'import' } | { kind: 'print' };

/** Refill stations, bins and drop-off points of one area, with the codes each station accepts. */
export function PointsTab({ state, area, me }: SectionProps) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  const [data, setData] = useState<AreaPoints | null>(null);
  const [view, setView] = useState<View>({ kind: 'list' });
  const [type, setType] = useState<PoiType | 'all'>('all');
  const { busy, error, run, setError } = useAction();
  const areaId = area?.id ?? null;
  const wanted = useRef(areaId);

  const load = useCallback(async () => {
    wanted.current = areaId;
    if (!areaId) return;
    const r = await adminApi.points(areaId);
    if (wanted.current === areaId) setData(r); // another area may have been picked meanwhile
  }, [areaId]);
  useEffect(() => {
    setData(null);
    setView({ kind: 'list' });
    void run(load);
    // `run` is recreated on every render; loading again is only needed for another area.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [load]);

  const all = useMemo(() => (data ? [...data.points, ...data.builtIn, ...data.visitors] : []), [data]);
  const mapPoints = useMemo(() => all.map((p) => ({ id: p.id, type: p.type, location: p.location, off: !p.active })), [all]);
  const areas = useMemo(() => (area ? [{ id: area.id, boundary: area.boundary, current: true }] : []), [area]);

  if (!area) return <p className="muted">{t('admin.noArea')}</p>;
  if (!data) return error ? <ErrorNote error={error} /> : <p className="muted">{t('status.loading')}</p>;

  const done = async () => {
    await load();
    setView({ kind: 'list' });
  };
  const back = () => {
    setError(null);
    setView({ kind: 'list' });
  };

  if (view.kind === 'edit') return <PointEditor key={view.point?.id ?? 'new'} state={state} area={area} point={view.point} others={all} me={me} onClose={back} onSaved={done} />;
  if (view.kind === 'import') return <ImportPoints area={area} me={me} onClose={back} onSaved={done} />;
  if (view.kind === 'print') {
    const items = all.filter((p) => p.active && p.codes.length > 0).map((p) => ({ poiId: p.id, name: p.name, token: p.codes.find((c) => c.kind === 'qr' && c.enabled)?.code, shortCode: p.codes.find((c) => c.kind === 'number' && c.enabled)?.code }));
    return (
      <>
        <div className="section-head no-print">
          <h2>{t('admin.points.print')}</h2>
          <button className="btn small ghost" onClick={back}>
            {t('common.back')}
          </button>
        </div>
        <p className="muted small no-print">{t('admin.points.printHint', { origin: window.location.host })}</p>
        <StationCodes items={items} />
      </>
    );
  }

  const shown = (list: AdminPoint[]) => list.filter((p) => type === 'all' || p.type === type);
  const own = shown(data.points);
  return (
    <>
      <div className="section-head">
        <h2>{t('admin.points.title')}</h2>
        <div className="row start">
          <button className="btn small" disabled={!all.some((p) => p.codes.length)} onClick={() => setView({ kind: 'print' })}>
            {t('admin.points.print')}
          </button>
          <button className="btn small" disabled={!state.canEdit} onClick={() => setView({ kind: 'import' })}>
            {t('admin.points.import')}
          </button>
          <button className="btn small primary" disabled={!state.canEdit} onClick={() => setView({ kind: 'edit', point: null })}>
            + {t('admin.points.add')}
          </button>
        </div>
      </div>
      <ErrorNote error={error} />
      <AdminMap
        label={t('admin.points.map')}
        areas={areas}
        points={mapPoints}
        me={me}
        view={{ key: area.id, boundary: area.boundary }}
        onSelectPoint={(id) => {
          const p = data.points.find((x) => x.id === id);
          if (p) setView({ kind: 'edit', point: p });
        }}
      />
      <div className="filter">
        <Seg<PoiType | 'all'> value={type} options={[{ value: 'all', label: t('admin.points.all') }, ...POI_TYPES.map((p) => ({ value: p, label: t(`layers.${p}`) }))]} onChange={setType} />
      </div>

      {own.length === 0 ? (
        <p className="muted">{t('admin.points.empty')}</p>
      ) : (
        <ul className="list card">
          {own.map((p) => (
            <li key={p.id} className={p.active ? '' : 'hidden-row'}>
              <button className="row-button" onClick={() => setView({ kind: 'edit', point: p })}>
                <PointLine p={p} lang={lang} />
              </button>
              {!usableAt(state, p.location) && <span className="tag tag-warn">{t('admin.points.outside')}</span>}
              <Chevron />
            </li>
          ))}
        </ul>
      )}

      {shown(data.visitors).length > 0 && (
        <section className="card">
          <h3>{t('admin.points.visitors')}</h3>
          <p className="muted small">{t('admin.points.visitorsHint')}</p>
          <ul className="list visitor-points">
            {shown(data.visitors).map((p) => (
              <li key={p.id} className={p.active ? '' : 'hidden-row'}>
                <div className="row-button">
                  <PointLine p={p} lang={lang} />
                </div>
                {p.tester && <span className="tag">{t('admin.points.tester')}</span>}
                <button className="btn small" disabled={busy || !!state.viewOnly} onClick={() => void run(() => staffApi.setPoiHidden(p.id, p.active).then(load))}>
                  {t(p.active ? 'staff.hide' : 'staff.show')}
                </button>
                <button className="btn small" disabled={busy || !state.canEdit} onClick={() => void run(() => adminApi.adoptPoint(area.id, p.id).then(load))}>
                  {t('admin.points.adopt')}
                </button>
                <ConfirmButton label={t('admin.delete')} confirm={t('admin.points.deleteConfirm')} disabled={busy || !state.canEdit} onConfirm={() => void run(() => adminApi.deleteVisitorPoint(area.id, p.id).then(load))} />
              </li>
            ))}
          </ul>
        </section>
      )}

      {shown(data.builtIn).length > 0 && (
        <details className="card more">
          <summary>{t('admin.points.builtIn', { count: shown(data.builtIn).length })}</summary>
          <ul className="list">
            {shown(data.builtIn).map((p) => (
              <li key={p.id}>
                <div className="row-button">
                  <PointLine p={p} lang={lang} />
                </div>
              </li>
            ))}
          </ul>
        </details>
      )}
    </>
  );
}

function PointLine({ p, lang }: { p: AdminPoint; lang: string }) {
  const { t } = useTranslation();
  const number = p.codes.find((c) => c.kind === 'number')?.code;
  return (
    <>
      <strong>
        <GlyphBadge glyph={POI_GLYPHS[p.type]} color={POI_COLORS[p.type]} size={22} />
        {localized(p.name, lang)}
      </strong>
      <span className="muted small">
        {t(`layers.${p.type}`)}
        {number && ` · ${number}`}
        {!p.active && ` · ${t('admin.points.off')}`}
      </span>
    </>
  );
}

function PointEditor({ state, area, point, others, me, onClose, onSaved }: { state: AdminState; area: AdminArea; point: AdminPoint | null; others: AdminPoint[]; me: LngLat | null; onClose: () => void; onSaved: () => Promise<void> }) {
  const { t } = useTranslation();
  const [type, setType] = useState<PoiType>(point?.type ?? 'refill_station');
  const [name, setName] = useState(nameDraft(point?.name));
  const [operator, setOperator] = useState(point?.operator ?? '');
  const [location, setLocation] = useState<LngLat | null>(point?.location ?? null);
  const [active, setActive] = useState(point?.active ?? true);
  const [codes, setCodes] = useState<StationCode[]>(point?.codes ?? []);
  const [jump, setJump] = useState(0);
  const { busy, error, run } = useAction();

  const areas = useMemo(() => [{ id: area.id, boundary: area.boundary, current: true }], [area]);
  const mapPoints = useMemo(() => others.filter((p) => p.id !== point?.id).map((p) => ({ id: p.id, type: p.type, location: p.location, off: !p.active })), [others, point]);
  const codesOk = codes.every((c) => c.kind !== 'number' || /^\d{3,6}$/.test(c.code));

  const save = () =>
    run(async () => {
      const input: AdminPointInput = { type, name, location: location!, operator: operator || undefined, active, codes: type === 'refill_station' ? codes : undefined };
      await adminApi.savePoint(point?.regionId ?? area.id, point?.id ?? null, input);
      await onSaved();
    });

  return (
    <div className="editor">
      <div className="editor-map">
        <AdminMap
          label={t('admin.points.map')}
          areas={areas}
          points={mapPoints}
          pin={location}
          me={me}
          view={location && (point || jump) ? { key: `pin:${jump}`, center: location, zoom: 16 } : { key: 'area', boundary: area.boundary }}
          onTap={state.canEdit ? setLocation : undefined}
        />
        {state.canEdit && <p className="muted small">{t('admin.points.mapHint')}</p>}
      </div>
      <div className="editor-form">
        <h2>{t(point ? 'admin.points.edit' : 'admin.points.add')}</h2>
        <fieldset className="plain" disabled={!state.canEdit}>
          <Seg value={type} options={POI_TYPES.map((p) => ({ value: p, label: t(`layers.${p}`) }))} onChange={setType} />
          <NameFields value={name} onChange={setName} />
          <PositionField
            label={t('admin.points.position')}
            value={location}
            me={me}
            onChange={(pt) => {
              setLocation(pt);
              setJump((n) => n + 1);
            }}
          />
          {location && !usableAt(state, location) && <p className="banner rounded">{t('admin.points.outsideHint')}</p>}
          <label className="field">
            <span>{t('admin.points.operator')}</span>
            <input value={operator} maxLength={80} onChange={(e) => setOperator(e.target.value)} />
          </label>
          <Toggle label={t('admin.points.active')} hint={t('admin.points.activeHint')} checked={active} onChange={setActive} />
          {type === 'refill_station' && <CodesEditor codes={codes} saved={!!point} onChange={setCodes} />}
        </fieldset>

        <ErrorNote error={error} />
        <div className="row">
          {point && (
            <ConfirmButton
              label={t('admin.delete')}
              confirm={t('admin.points.deleteConfirm')}
              disabled={busy || !state.canEdit}
              onConfirm={() =>
                void run(async () => {
                  await adminApi.deletePoint(point.regionId, point.id);
                  await onSaved();
                })
              }
            />
          )}
          <span className="spacer" />
          <button type="button" className="btn ghost" onClick={onClose}>
            {t('common.cancel')}
          </button>
          <button type="button" className="btn primary" disabled={busy || !state.canEdit || !name.en.trim() || !location || !codesOk} onClick={() => void save()}>
            {t('admin.save')}
          </button>
        </div>
      </div>
    </div>
  );
}

/** The codes a station accepts: its own QR code and number, plus any others. Each can be switched off. */
function CodesEditor({ codes, saved, onChange }: { codes: StationCode[]; saved: boolean; onChange: (c: StationCode[]) => void }) {
  const { t } = useTranslation();
  const [text, setText] = useState('');
  const [scanning, setScanning] = useState(false);
  const set = (i: number, patch: Partial<StationCode>) => onChange(codes.map((c, k) => (k === i ? { ...c, ...patch } : c)));
  const remove = (i: number) => onChange(codes.filter((_, k) => k !== i));
  const add = useCallback(
    (raw: string) => {
      const code = parseStationToken(raw);
      setScanning(false);
      if (!code || codes.some((c) => c.code === code)) return;
      const c = codeFrom(code);
      // A station has one printed QR code and one number; anything beyond those is an extra code.
      const taken = c.kind !== 'extra' && (codes.some((x) => x.kind === c.kind) || saved);
      onChange([...codes, taken ? { ...c, kind: 'extra' } : c]);
      setText('');
    },
    [codes, onChange, saved],
  );
  const missing = (['qr', 'number'] as const).filter((k) => !codes.some((c) => c.kind === k));

  return (
    <section className="codes-editor">
      <h3>{t('admin.codes.title')}</h3>
      <p className="muted small">{t('admin.codes.hint')}</p>
      <ul className="list">
        {codes.map((c, i) => (
          <li key={i} className={c.enabled ? '' : 'hidden-row'}>
            <div className="code-line">
              <span className="muted small">{t(`admin.codes.${c.kind}`)}</span>
              {c.kind === 'number' ? (
                <input className="code-number" dir="ltr" inputMode="numeric" maxLength={6} aria-label={t('admin.codes.number')} aria-invalid={!/^\d{3,6}$/.test(c.code)} value={c.code} onChange={(e) => set(i, { code: e.target.value.replace(/\D/g, '') })} />
              ) : (
                <code dir="ltr">{c.code}</code>
              )}
            </div>
            {c.kind === 'qr' && <ConfirmButton label={t('admin.codes.renew')} confirm={t('admin.codes.renewConfirm')} onConfirm={() => remove(i)} />}
            {c.kind === 'extra' && (
              <button type="button" className="btn small ghost" onClick={() => remove(i)}>
                {t('admin.codes.remove')}
              </button>
            )}
            <input type="checkbox" className="switch" aria-label={t('admin.codes.accept', { code: c.code })} checked={c.enabled} onChange={(e) => set(i, { enabled: e.target.checked })} />
          </li>
        ))}
        {missing.map((k) => (
          <li key={k}>
            <div className="code-line">
              <span className="muted small">{t(`admin.codes.${k}`)}</span>
              <span>{t('admin.codes.auto')}</span>
            </div>
          </li>
        ))}
      </ul>
      {scanning ? (
        <QrScanner onToken={add} onClose={() => setScanning(false)} />
      ) : (
        <div className="position-field">
          <label className="field grow">
            <span>{t('admin.codes.add')}</span>
            <input value={text} dir="ltr" maxLength={300} placeholder={t('admin.codes.addPlaceholder')} onChange={(e) => setText(e.target.value)} />
          </label>
          <button type="button" className="btn" disabled={!parseStationToken(text)} onClick={() => add(text)}>
            {t('admin.codes.addButton')}
          </button>
          <button type="button" className="btn" onClick={() => setScanning(true)}>
            {t('admin.codes.scan')}
          </button>
        </div>
      )}
    </section>
  );
}

function ImportPoints({ area, me, onClose, onSaved }: { area: AdminArea; me: LngLat | null; onClose: () => void; onSaved: () => Promise<void> }) {
  const { t } = useTranslation();
  const [text, setText] = useState('');
  const [type, setType] = useState<PoiType>('refill_station');
  const [place, setPlace] = useState<LngLat | null>(null);
  const { busy, error, run } = useAction();
  const lines = useMemo(() => parseImport(text), [text]);
  const fallback = place ?? me;
  const unplaced = lines.filter((l) => !l.location).length;

  return (
    <div className="editor-form narrow">
      <h2>{t('admin.points.import')}</h2>
      <p className="muted">{t('admin.import.hint')}</p>
      <pre className="example" dir="ltr">{t('admin.import.example')}</pre>
      <Seg value={type} options={POI_TYPES.map((p) => ({ value: p, label: t(`layers.${p}`) }))} onChange={setType} />
      <label className="field">
        <span>{t('admin.import.list')}</span>
        <textarea rows={10} dir="ltr" value={text} onChange={(e) => setText(e.target.value)} spellCheck={false} />
      </label>
      <PositionField label={t('admin.import.place')} value={fallback} me={me} onChange={setPlace} />
      {lines.length > 0 && <p className="muted small">{t('admin.import.summary', { total: lines.length, unplaced })}</p>}
      <ErrorNote error={error} />
      <div className="row">
        <button type="button" className="btn ghost" onClick={onClose}>
          {t('common.cancel')}
        </button>
        <button
          type="button"
          className="btn primary"
          disabled={busy || lines.length === 0 || lines.length > 100 || lines.some((l) => !l.name) || (unplaced > 0 && !fallback)}
          onClick={() =>
            void run(async () => {
              await adminApi.importPoints(
                area.id,
                lines.map((l) => ({ type, name: { en: l.name }, location: l.location ?? fallback!, active: true, codes: l.code && type === 'refill_station' ? [l.code] : undefined })),
              );
              await onSaved();
            })
          }
        >
          {t('admin.import.button', { n: lines.length })}
        </button>
      </div>
    </div>
  );
}
