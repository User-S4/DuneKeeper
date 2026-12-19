import { useState } from 'react';
import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import { REWARD_KINDS, type AdminRewardInput, type Reward } from '@app/shared';
import { ApiError, adminApi, staffApi, type RedeemResult } from '../api/client';
import { ConfirmButton, NumberSetting, Seg, Toggle } from '../components/controls';
import { localized } from '../i18n';
import { areaInput } from './AreasTab';
import { PRESET_CONDITIONS, STARTER_REWARDS, presetOf } from './rewardPresets';
import { ErrorNote, NameFields, nameDraft, useAction, type SectionProps } from './shared';
import { Chevron } from '../components/Chevron';

/** Redeem codes, and choose what campers can earn in an area. */
export function RewardsTab({ state, area, reload }: SectionProps) {
  const { t, i18n } = useTranslation();
  const [editing, setEditing] = useState<Reward | 'new' | null>(null);
  const { busy, error, run } = useAction();
  if (!area) return <p className="muted">{t('admin.noArea')}</p>;

  const real = state.settings.rewardsAreReal ?? state.defaults.profile.rewardsAreReal;
  const editable = area.source === 'admin' && state.canEdit;
  const save = (rewards: AdminRewardInput[]) =>
    run(async () => {
      await adminApi.saveArea(area.id, { ...areaInput(area), rewards });
      await reload();
      setEditing(null);
    });
  const cost = (c: Reward['cost']) => costLabel(t, c);

  return (
    <>
      <RedeemForm regionId={area.id} viewOnly={!!state.viewOnly} />
      <div className="section-head">
        <h2>{t('admin.rewards.title')}</h2>
        <button className="btn small primary" disabled={!editable || !!editing} onClick={() => setEditing('new')}>
          + {t('admin.rewards.add')}
        </button>
      </div>
      <section className="card">
        <Toggle
          label={t('admin.settings.realRewards')}
          hint={t('admin.settings.realRewardsHint')}
          checked={real}
          disabled={busy || !state.canEdit}
          onChange={(rewardsAreReal) =>
            void run(async () => {
              await adminApi.saveSettings({ ...state.settings, rewardsAreReal });
              await reload();
            })
          }
        />
      </section>
      {area.source === 'built_in' && <p className="muted">{t('admin.rewards.notEditable')}</p>}
      {!editing && <ErrorNote error={error} />}
      {editing ? (
        <RewardEditor
          reward={editing === 'new' ? null : editing}
          busy={busy}
          error={error}
          onCancel={() => setEditing(null)}
          onSave={(r) => void save(editing === 'new' ? [...area.rewards, r] : area.rewards.map((x) => (x.id === editing.id ? { ...r, id: x.id } : x)))}
          onDelete={editing === 'new' ? undefined : () => void save(area.rewards.filter((x) => x.id !== editing.id))}
        />
      ) : area.rewards.length === 0 ? (
        <>
          <p className="muted">{t('admin.rewards.empty')}</p>
          <button className="btn small" disabled={!editable || busy} onClick={() => void save(STARTER_REWARDS)}>
            {t('admin.rewards.addStarter')}
          </button>
        </>
      ) : (
        <ul className="list card">
          {area.rewards.map((r) => (
            <li key={r.id}>
              <button className="row-button" disabled={!editable} onClick={() => setEditing(r)}>
                <strong>{localized(r.title, i18n.language)}</strong>
                <span className="muted small">
                  {t(`admin.rewards.kind.${r.kind}`)} · {cost(r.cost)}
                  {r.kind !== 'badge' && ` · ${t(r.once ? 'admin.rewards.once' : 'admin.rewards.every')}`}
                  {r.partner && ` · ${r.partner}`}
                </span>
              </button>
              {editable && (
                <Chevron />
              )}
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

const costLabel = (t: TFunction, c: Reward['cost']) =>
  [c.bottlesSaved > 0 && t('rewards.costBottles', { count: c.bottlesSaved }), c.cleanCampsites > 0 && t('rewards.costCampsites', { count: c.cleanCampsites })].filter(Boolean).join(' + ') || t('admin.rewards.free');

function RewardEditor({ reward, busy, error, onSave, onCancel, onDelete }: { reward: Reward | null; busy: boolean; error: string | null; onSave: (r: AdminRewardInput) => void; onCancel: () => void; onDelete?: () => void }) {
  const { t } = useTranslation();
  const [kind, setKind] = useState<Reward['kind']>(reward?.kind ?? 'voucher');
  const [title, setTitle] = useState(nameDraft(reward?.title));
  const [partner, setPartner] = useState(reward?.partner ?? '');
  const [bottles, setBottles] = useState(reward?.cost.bottlesSaved ?? 5);
  const [campsites, setCampsites] = useState(reward?.cost.cleanCampsites ?? 0);
  const [once, setOnce] = useState(reward ? !!reward.once : true);
  const cost = { bottlesSaved: Math.round(bottles), cleanCampsites: Math.round(campsites) };
  const [custom, setCustom] = useState(presetOf(cost) < 0);
  const preset = custom ? -1 : presetOf(cost);
  return (
    <section className="card">
      <Seg value={kind} options={REWARD_KINDS.map((k) => ({ value: k, label: t(`admin.rewards.kind.${k}`) }))} onChange={setKind} />
      <p className="muted small">{t(kind === 'badge' ? 'admin.rewards.badgeHint' : 'admin.rewards.codeHint')}</p>
      <NameFields value={title} onChange={setTitle} />
      <label className="field">
        <span>{t('admin.rewards.partner')}</span>
        <input value={partner} maxLength={80} onChange={(e) => setPartner(e.target.value)} />
      </label>
      <p className="field-label">{t('admin.rewards.when')}</p>
      <Seg
        value={preset}
        options={[...PRESET_CONDITIONS.map((c, i) => ({ value: i, label: costLabel(t, c) })), { value: -1, label: t('admin.rewards.custom') }]}
        onChange={(i) => {
          setCustom(i < 0);
          const c = PRESET_CONDITIONS[i];
          if (!c) return;
          setBottles(c.bottlesSaved);
          setCampsites(c.cleanCampsites);
        }}
      />
      {preset < 0 && (
        <>
          <NumberSetting label={t('admin.rewards.bottles')} value={bottles} min={0} max={10000} onChange={(v) => setBottles(v ?? 0)} />
          <NumberSetting label={t('admin.rewards.campsites')} value={campsites} min={0} max={1000} onChange={(v) => setCampsites(v ?? 0)} />
        </>
      )}
      {kind !== 'badge' && (
        <>
          <p className="field-label">{t('admin.rewards.howOften')}</p>
          <Seg
            value={once ? 'once' : 'every'}
            options={[
              { value: 'once', label: t('admin.rewards.once') },
              { value: 'every', label: t('admin.rewards.every') },
            ]}
            onChange={(v) => setOnce(v === 'once')}
          />
          <p className="muted small">{t(once ? 'admin.rewards.onceHint' : 'admin.rewards.everyHint')}</p>
        </>
      )}
      <ErrorNote error={error} />
      <div className="row">
        {onDelete && <ConfirmButton label={t('admin.delete')} confirm={t('admin.rewards.deleteConfirm')} disabled={busy} onConfirm={onDelete} />}
        <span className="spacer" />
        <button className="btn ghost" onClick={onCancel}>
          {t('common.cancel')}
        </button>
        <button className="btn primary" disabled={busy || !title.en.trim() || cost.bottlesSaved + cost.cleanCampsites === 0} onClick={() => onSave({ kind, title, partner: partner || undefined, cost, ...(kind !== 'badge' && once ? { once } : {}) })}>
          {t('admin.save')}
        </button>
      </div>
    </section>
  );
}

function RedeemForm({ regionId, viewOnly }: { regionId: string; viewOnly: boolean }) {
  const { t, i18n } = useTranslation();
  const [code, setCode] = useState('');
  const [result, setResult] = useState<{ ok: boolean; message: string; detail?: RedeemResult } | null>(null);

  async function redeem() {
    try {
      const r = await staffApi.redeem(regionId, code.replace(/\s+/g, ''));
      setResult({ ok: true, message: t('staff.redeemOk', { title: localized(r.title, i18n.language) }), detail: r });
      setCode('');
    } catch (e) {
      const codeErr = e instanceof ApiError ? e.code : 'offline';
      setResult({ ok: false, message: t(`staff.redeemError.${codeErr}`, { defaultValue: codeErr }) });
    }
  }

  return (
    <section className="card">
      <h2>{t('staff.redeemTitle')}</h2>
      <form
        className="inline-form"
        onSubmit={(e) => {
          e.preventDefault();
          void redeem();
        }}
      >
        <label className="field grow">
          <span>{t('staff.code')}</span>
          <input value={code} disabled={viewOnly} onChange={(e) => setCode(e.target.value.toUpperCase())} autoCapitalize="characters" autoComplete="off" dir="ltr" />
        </label>
        <button className="btn primary" type="submit" disabled={viewOnly || code.replace(/\s+/g, '').length < 4}>
          {t('staff.redeem')}
        </button>
      </form>
      {result && (
        <p className={result.ok ? 'banner banner-ok' : 'banner banner-error rounded'} role="status">
          {result.message}
          {result.detail?.test && ` · ${t('rewards.test')}`}
        </p>
      )}
    </section>
  );
}
