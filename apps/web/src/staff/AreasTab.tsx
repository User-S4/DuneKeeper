import { useMemo, useState } from 'react';
import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import { AREA_MAX_RADIUS_M, AREA_MIN_RADIUS_M, RegionRulesSchema, areaBoundary, pointInArea, type AdminArea, type AreaInput, type AreaShape, type LngLat, type RegionRules } from '@app/shared';
import { adminApi } from '../api/client';
import { ConfirmButton, NumberSetting, Seg, Toggle } from '../components/controls';
import { localized } from '../i18n';
import { AdminMap } from './AdminMap';
import { STARTER_REWARDS } from './rewardPresets';
import { ErrorNote, NameFields, PositionField, nameDraft, useAction, type SectionProps } from './shared';

const DEFAULT_RULES = RegionRulesSchema.parse({});
/** The stored form of an area, for saving it again with changes. */
export const areaInput = (a: AdminArea): AreaInput => ({ name: a.name as AreaInput['name'], active: a.active, shape: a.shape!, rules: a.rules, rewards: a.rewards });

const km = (m: number) => Math.round(m / 10) / 100;

export const testAreaName = (t: TFunction, a: AdminArea) => t('admin.testAreaAt', { at: `${a.center[1].toFixed(2)}, ${a.center[0].toFixed(2)}` });

/** Where the app works. `from`: a test area to turn into a named one. */
export function AreasTab({ state, me, reload, onSelect, from, onFromDone }: SectionProps & { onSelect: (id: string) => void; from: string | null; onFromDone: () => void }) {
  const { t, i18n } = useTranslation();
  const tests = state.areas.filter((a) => a.source === 'test');
  const [editing, setEditing] = useState<AdminArea | 'new' | null>(() => tests.find((a) => a.id === from) ?? null);
  const close = () => {
    setEditing(null);
    onFromDone();
  };
  const own = state.areas.filter((a) => a.source === 'admin');
  const builtIn = state.areas.filter((a) => a.source === 'built_in');
  const { busy, error, run } = useAction();
  const onCount = own.filter((a) => a.active).length;

  if (editing)
    return (
      <AreaEditor
        canEdit={state.canEdit}
        area={editing === 'new' || editing.source === 'test' ? null : editing}
        start={editing !== 'new' && editing.source === 'test' ? editing : null}
        tests={tests}
        others={own}
        me={me}
        onClose={close}
        onSaved={async (id) => {
          await reload();
          if (id) onSelect(id);
          close();
        }}
      />
    );

  return (
    <>
      <div className="section-head">
        <h2>{t('admin.areas.title')}</h2>
        <button className="btn primary small" disabled={!state.canEdit} onClick={() => setEditing('new')}>
          + {t('admin.areas.add')}
        </button>
      </div>
      <p className="muted">{t(state.testAreasOn ? 'admin.areas.introTest' : onCount ? 'admin.areas.intro' : 'admin.areas.introNone')}</p>
      {state.testAreasAvailable && !state.testAreasOn && <p className="muted">{t('admin.areas.introDev')}</p>}
      <ErrorNote error={error} />
      {own.length > 0 && (
        <>
          <AdminMap label={t('admin.areas.title')} areas={own.map((a) => ({ id: a.id, boundary: a.boundary, current: a.active }))} me={me} view={{ key: `all:${own.length}`, boundary: own.length === 1 ? own[0]!.boundary : { type: 'MultiPolygon', coordinates: own.flatMap((a) => (a.boundary.type === 'Polygon' ? [a.boundary.coordinates] : a.boundary.coordinates)) } }} />
          <ul className="list card">
            {own.map((a) => (
              <li key={a.id}>
                <button className="row-button" onClick={() => setEditing(a)}>
                  <strong>{localized(a.name, i18n.language)}</strong>
                  <span className="muted small">{a.shape?.type === 'circle' ? t('admin.areas.circleInfo', { km: km(a.shape.radiusM) }) : t('admin.areas.drawnInfo', { n: a.shape?.points.length ?? 0 })}</span>
                </button>
                <input
                  type="checkbox"
                  className="switch"
                  aria-label={t('admin.areas.activeFor', { name: localized(a.name, i18n.language) })}
                  checked={a.active}
                  disabled={busy || !state.canEdit}
                  onChange={(e) => {
                    const active = e.target.checked;
                    void run(async () => {
                      await adminApi.saveArea(a.id, { ...areaInput(a), active });
                      await reload();
                    });
                  }}
                />
              </li>
            ))}
          </ul>
        </>
      )}
      {tests.length > 0 && (
        <section className="card">
          <h3>{t('admin.areas.tests')}</h3>
          <p className="muted small">{t('admin.areas.testsHint')}</p>
          <ul className="list">
            {tests.map((a) => (
              <li key={a.id}>
                <span>{testAreaName(t, a)}</span>
                <button className="btn small" disabled={!state.canEdit} onClick={() => setEditing(a)}>
                  {t('admin.areas.nameIt')}
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
      {builtIn.length > 0 && (
        <p className="muted small">
          {t('admin.areas.builtIn')} {builtIn.map((a) => localized(a.name, i18n.language)).join(', ')}
        </p>
      )}
    </>
  );
}

/** How far a test area reaches, and so the size suggested when it is given a name. */
const TEST_AREA_RADIUS_M = 30_000;

function AreaEditor({ canEdit, area, start, tests, others, me, onClose, onSaved }: { canEdit: boolean; area: AdminArea | null; /** A test area to start from. */ start: AdminArea | null; tests: AdminArea[]; others: AdminArea[]; me: LngLat | null; onClose: () => void; onSaved: (id: string | null) => Promise<void> }) {
  const { t } = useTranslation();
  const [name, setName] = useState(nameDraft(area?.name));
  const [active, setActive] = useState(area?.active ?? true);
  const [kind, setKind] = useState<AreaShape['type']>(area?.shape?.type ?? 'circle');
  const [center, setCenter] = useState<LngLat | null>(area ? (area.shape?.type === 'circle' ? area.shape.center : area.center) : (start?.center ?? null));
  const [radiusM, setRadiusM] = useState(area?.shape?.type === 'circle' ? area.shape.radiusM : start ? TEST_AREA_RADIUS_M : 5_000);
  const [corners, setCorners] = useState<LngLat[]>(area?.shape?.type === 'polygon' ? area.shape.points : []);
  const [rules, setRules] = useState<RegionRules>(area?.rules ?? DEFAULT_RULES);
  // Pasted positions and "my position" move the map; taps don't, the admin is already looking there.
  const [jump, setJump] = useState(0);
  const { busy, error, run } = useAction();

  const shape = useMemo<AreaShape | null>(() => {
    if (kind === 'circle') return center ? { type: 'circle', center, radiusM } : null;
    return corners.length >= 3 ? { type: 'polygon', points: corners } : null;
  }, [kind, center, radiusM, corners]);
  const boundary = useMemo(() => (shape ? areaBoundary(shape) : null), [shape]);
  const mapAreas = useMemo(
    () => [...others.filter((o) => o.id !== area?.id).map((o) => ({ id: o.id, boundary: o.boundary })), ...(boundary ? [{ id: 'draft', boundary, current: true }] : [])],
    [others, area, boundary],
  );
  const testsInside = useMemo(() => (boundary ? tests.filter((a) => pointInArea(a.center, boundary)) : []), [tests, boundary]);
  const [include, setInclude] = useState(!area);
  const setRule = (k: keyof RegionRules) => (v: number | undefined) => setRules((r) => ({ ...r, [k]: v ?? DEFAULT_RULES[k] }));

  const save = () =>
    run(async () => {
      const { id } = await adminApi.saveArea(area?.id ?? null, { name, active, shape: shape!, rules, rewards: area?.rewards ?? STARTER_REWARDS, includeTestAreas: include && testsInside.length > 0 });
      await onSaved(id);
    });

  return (
    <div className="editor">
      <div className="editor-map">
        <AdminMap
          label={t('admin.areas.map')}
          areas={mapAreas}
          corners={kind === 'polygon' ? corners : []}
          pin={kind === 'circle' ? center : null}
          me={me}
          view={boundary && (area || start || jump) ? { key: `area:${jump}`, boundary } : { key: `start:${jump}`, center: me ?? others[0]?.center, zoom: me ? 12 : others[0] ? 9 : undefined }}
          onTap={!canEdit ? undefined : (pt) => (kind === 'circle' ? setCenter(pt) : setCorners((c) => (c.length < 200 ? [...c, pt] : c)))}
        />
      </div>
      <div className="editor-form">
        <h2>{area ? t('admin.areas.edit') : t('admin.areas.add')}</h2>
        <fieldset className="plain" disabled={!canEdit}>
          <NameFields value={name} onChange={setName} />
          <Toggle label={t('admin.areas.active')} hint={t('admin.areas.activeHint')} checked={active} onChange={setActive} />
          {testsInside.length > 0 && <Toggle label={t('admin.areas.include')} hint={t('admin.areas.includeHint', { list: testsInside.map((a) => testAreaName(t, a)).join(' · ') })} checked={include} onChange={setInclude} />}

          <h3>{t('admin.areas.where')}</h3>
          <Seg
            value={kind}
            options={[
              { value: 'circle', label: t('admin.areas.circle') },
              { value: 'polygon', label: t('admin.areas.draw') },
            ]}
            onChange={setKind}
          />
          {kind === 'circle' ? (
            <>
              <p className="muted small">{t('admin.areas.circleHint')}</p>
              <PositionField
                label={t('admin.areas.center')}
                value={center}
                me={me}
                onChange={(pt) => {
                  setCenter(pt);
                  setJump((n) => n + 1);
                }}
              />
              <NumberSetting label={t('admin.areas.radius')} value={km(radiusM)} min={AREA_MIN_RADIUS_M / 1000} max={AREA_MAX_RADIUS_M / 1000} onChange={(v) => v && setRadiusM(v * 1000)} />
            </>
          ) : (
            <>
              <p className="muted small">{t('admin.areas.drawHint', { n: corners.length })}</p>
              <div className="row start">
                <button type="button" className="btn small" disabled={!corners.length} onClick={() => setCorners((c) => c.slice(0, -1))}>
                  {t('admin.areas.undo')}
                </button>
                <button type="button" className="btn small ghost" disabled={!corners.length} onClick={() => setCorners([])}>
                  {t('admin.areas.clear')}
                </button>
              </div>
            </>
          )}

          <details className="more">
            <summary>{t('admin.areas.rules')}</summary>
            <NumberSetting label={t('admin.areas.refillDistance')} value={rules.refillGeofenceMeters} fallback={DEFAULT_RULES.refillGeofenceMeters} min={10} max={5000} onChange={setRule('refillGeofenceMeters')} />
            <NumberSetting label={t('admin.areas.cooldown')} value={rules.refillCooldownMinutes} fallback={DEFAULT_RULES.refillCooldownMinutes} min={0} max={1440} onChange={setRule('refillCooldownMinutes')} />
            <NumberSetting label={t('admin.areas.dailyRefills')} value={rules.dailyRefillCap} fallback={DEFAULT_RULES.dailyRefillCap} min={1} max={1000} onChange={setRule('dailyRefillCap')} />
            <NumberSetting label={t('admin.areas.scanDistance')} value={rules.campsiteGeofenceMeters} fallback={DEFAULT_RULES.campsiteGeofenceMeters} min={20} max={5000} onChange={setRule('campsiteGeofenceMeters')} />
          </details>
        </fieldset>

        <ErrorNote error={error} />
        <div className="row">
          {area && (
            <ConfirmButton
              label={t('admin.delete')}
              confirm={t('admin.areas.deleteConfirm')}
              disabled={busy || !canEdit}
              onConfirm={() =>
                void run(async () => {
                  await adminApi.deleteArea(area.id);
                  await onSaved(null);
                })
              }
            />
          )}
          <span className="spacer" />
          <button type="button" className="btn ghost" onClick={onClose}>
            {t('common.cancel')}
          </button>
          <button type="button" className="btn primary" disabled={busy || !canEdit || !name.en.trim() || !shape} onClick={() => void save()}>
            {t('admin.save')}
          </button>
        </div>
      </div>
    </div>
  );
}
