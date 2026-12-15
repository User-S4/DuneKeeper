import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { REWARD_KINDS, type AdminRewardInput, type Reward } from '@app/shared';
import { ApiError, adminApi, staffApi, type RedeemResult } from '../api/client';
import { ConfirmButton, NumberSetting, Seg } from '../components/controls';
import { localized } from '../i18n';
import { areaInput } from './AreasTab';
import { ErrorNote, NameFields, nameDraft, useAction, type SectionProps } from './shared';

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
  const cost = (r: Reward) => [r.cost.bottlesSaved > 0 && t('rewards.costBottles', { count: r.cost.bottlesSaved }), r.cost.cleanCampsites > 0 && t('rewards.costCampsites', { count: r.cost.cleanCampsites })].filter(Boolean).join(' + ') || t('admin.rewards.free');

  return (
    <>
      <RedeemForm regionId={area.id} />
      <div className="section-head">
        <h2>{t('admin.rewards.title')}</h2>
        <button className="btn small primary" disabled={!editable || !!editing} onClick={() => setEditing('new')}>
          + {t('admin.rewards.add')}
        </button>
      </div>
      {!real && <p className="muted">{t('admin.rewards.testOnly')}</p>}
      {area.source !== 'admin' && <p className="muted">{t('admin.rewards.notEditable')}</p>}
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
        <p className="muted">{t('admin.rewards.empty')}</p>
      ) : (
        <ul className="list card">
          {area.rewards.map((r) => (
            <li key={r.id}>
              <button className="row-button" disabled={!editable} onClick={() => setEditing(r)}>
                <strong>{localized(r.title, i18n.language)}</strong>
                <span className="muted small">
                  {t(`admin.rewards.kind.${r.kind}`)} · {cost(r)}
                  {r.partner && ` · ${r.partner}`}
                </span>
              </button>
              {editable && (
                <span className="chevron" aria-hidden="true">
                  ›
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

function RewardEditor({ reward, busy, error, onSave, onCancel, onDelete }: { reward: Reward | null; busy: boolean; error: string | null; onSave: (r: AdminRewardInput) => void; onCancel: () => void; onDelete?: () => void }) {
  const { t } = useTranslation();
  const [kind, setKind] = useState<Reward['kind']>(reward?.kind ?? 'voucher');
  const [title, setTitle] = useState(nameDraft(reward?.title));
  const [partner, setPartner] = useState(reward?.partner ?? '');
  const [bottles, setBottles] = useState(reward?.cost.bottlesSaved ?? 5);
  const [campsites, setCampsites] = useState(reward?.cost.cleanCampsites ?? 1);
  return (
    <section className="card">
      <Seg value={kind} options={REWARD_KINDS.map((k) => ({ value: k, label: t(`admin.rewards.kind.${k}`) }))} onChange={setKind} />
      <p className="muted small">{t(kind === 'badge' ? 'admin.rewards.badgeHint' : 'admin.rewards.codeHint')}</p>
      <NameFields value={title} onChange={setTitle} />
      <label className="field">
        <span>{t('admin.rewards.partner')}</span>
        <input value={partner} maxLength={80} onChange={(e) => setPartner(e.target.value)} />
      </label>
      <NumberSetting label={t('admin.rewards.bottles')} value={bottles} min={0} max={10000} onChange={(v) => setBottles(v ?? 0)} />
      <NumberSetting label={t('admin.rewards.campsites')} value={campsites} min={0} max={1000} onChange={(v) => setCampsites(v ?? 0)} />
      <ErrorNote error={error} />
      <div className="row">
        {onDelete && <ConfirmButton label={t('admin.delete')} confirm={t('admin.rewards.deleteConfirm')} disabled={busy} onConfirm={onDelete} />}
        <span className="spacer" />
        <button className="btn ghost" onClick={onCancel}>
          {t('common.cancel')}
        </button>
        <button className="btn primary" disabled={busy || !title.en.trim()} onClick={() => onSave({ kind, title, partner: partner || undefined, cost: { bottlesSaved: Math.round(bottles), cleanCampsites: Math.round(campsites) } })}>
          {t('admin.save')}
        </button>
      </div>
    </section>
  );
}

function RedeemForm({ regionId }: { regionId: string }) {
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
          <input value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} autoCapitalize="characters" autoComplete="off" dir="ltr" />
        </label>
        <button className="btn primary" type="submit" disabled={code.replace(/\s+/g, '').length < 4}>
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
