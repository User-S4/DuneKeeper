import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { AREA_MAX_RADIUS_M, AREA_MIN_RADIUS_M, RegionRulesSchema, areaBoundary, type AdminArea, type AreaInput, type AreaShape, type LngLat, type RegionRules } from '@app/shared';
import { adminApi } from '../api/client';
import { ConfirmButton, NumberSetting, Seg, Toggle } from '../components/controls';
import { localized } from '../i18n';
import { AdminMap } from './AdminMap';
import { ErrorNote, NameFields, PositionField, nameDraft, useAction, type SectionProps } from './shared';

const DEFAULT_RULES = RegionRulesSchema.parse({});
/** A new area starts with badges only; prizes are added once there is a partner. */
const STARTER_REWARDS: AreaInput['rewards'] = [
  { kind: 'badge', title: { en: 'First Refill', ar: 'أول تعبئة' }, cost: { bottlesSaved: 1, cleanCampsites: 0 } },
  { kind: 'badge', title: { en: 'Camel Guardian', ar: 'حارس الإبل' }, cost: { bottlesSaved: 0, cleanCampsites: 1 } },
];

/** The stored form of an area, for saving it again with changes. */
export const areaInput = (a: AdminArea): AreaInput => ({ name: a.name as AreaInput['name'], active: a.active, shape: a.shape!, rules: a.rules, rewards: a.rewards });

const km = (m: number) => Math.round(m / 10) / 100;

/** Where the app works. */
export function AreasTab({ state, me, reload, onSelect }: SectionProps & { onSelect: (id: string) => void }) {
  const { t, i18n } = useTranslation();
  const [editing, setEditing] = useState<AdminArea | 'new' | null>(null);
  const own = state.areas.filter((a) => a.source === 'admin');
  const builtIn = state.areas.filter((a) => a.source === 'built_in');
  const { busy, error, run } = useAction();
  const onCount = own.filter((a) => a.active).length;

  if (editing)
    return (
      <AreaEditor
        area={editing === 'new' ? null : editing}
        others={own}
        me={me}
        onClose={() => setEditing(null)}
        onSaved={async (id) => {
          await reload();
          if (id) onSelect(id);
          setEditing(null);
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
      {builtIn.length > 0 && (
        <p className="muted small">
          {t('admin.areas.builtIn')} {builtIn.map((a) => localized(a.name, i18n.language)).join(', ')}
        </p>
      )}
    </>
  );
}

function AreaEditor({ area, others, me, onClose, onSaved }: { area: AdminArea | null; others: AdminArea[]; me: LngLat | null; onClose: () => void; onSaved: (id: string | null) => Promise<void> }) {
  const { t } = useTranslation();
  const [name, setName] = useState(nameDraft(area?.name));
  const [active, setActive] = useState(area?.active ?? true);
  const [kind, setKind] = useState<AreaShape['type']>(area?.shape?.type ?? 'circle');
  const [center, setCenter] = useState<LngLat | null>(area ? (area.shape?.type === 'circle' ? area.shape.center : area.center) : null);
  const [radiusM, setRadiusM] = useState(area?.shape?.type === 'circle' ? area.shape.radiusM : 5_000);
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
  const setRule = (k: keyof RegionRules) => (v: number | undefined) => setRules((r) => ({ ...r, [k]: v ?? DEFAULT_RULES[k] }));

  const save = () =>
    run(async () => {
      const { id } = await adminApi.saveArea(area?.id ?? null, { name, active, shape: shape!, rules, rewards: area?.rewards ?? STARTER_REWARDS });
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
          view={boundary && (area || jump) ? { key: `area:${jump}`, boundary } : { key: `start:${jump}`, center: me ?? others[0]?.center, zoom: me ? 12 : others[0] ? 9 : undefined }}
          onTap={(pt) => (kind === 'circle' ? setCenter(pt) : setCorners((c) => (c.length < 200 ? [...c, pt] : c)))}
        />
      </div>
      <div className="editor-form">
        <h2>{area ? t('admin.areas.edit') : t('admin.areas.add')}</h2>
        <NameFields value={name} onChange={setName} />
        <Toggle label={t('admin.areas.active')} hint={t('admin.areas.activeHint')} checked={active} onChange={setActive} />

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

        <ErrorNote error={error} />
        <div className="row">
          {area && (
            <ConfirmButton
              label={t('admin.delete')}
              confirm={t('admin.areas.deleteConfirm')}
              disabled={busy}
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
          <button type="button" className="btn primary" disabled={busy || !name.en.trim() || !shape} onClick={() => void save()}>
            {t('admin.save')}
          </button>
        </div>
      </div>
    </div>
  );
}
