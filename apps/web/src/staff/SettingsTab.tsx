import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { CAMEL_DAYS_SHOWN, CAMEL_WAIT_MINUTES, type AdminSettingsInput, type SceneMode } from '@app/shared';
import { adminApi } from '../api/client';
import { NumberSetting, Row, Seg, Toggle } from '../components/controls';
import { ModelSelect, choiceKey, parseChoice } from '../pages/DevPage';
import { PhotoTest } from './PhotoTest';
import { ErrorNote, NameFields, nameDraft, useAction, type SectionProps } from './shared';

/** How the app behaves, for every phone and every area. Nothing changes until Save. */
export function SettingsTab({ state, reload, openPhotoTest }: SectionProps & { openPhotoTest: boolean }) {
  const { t } = useTranslation();
  const [s, setS] = useState<AdminSettingsInput>(state.settings);
  const [saved, setSaved] = useState(false);
  const { busy, error, run } = useAction();
  const d = state.defaults;
  const v = d.profile.verification;
  const g = d.profile.guidedScan;
  const dirty = JSON.stringify(s) !== JSON.stringify(state.settings);

  const set = (patch: Partial<AdminSettingsInput>) => {
    setSaved(false);
    setS((cur) => ({ ...cur, ...patch }));
  };
  const limits = (patch: NonNullable<AdminSettingsInput['verification']>) => set({ verification: { ...s.verification, ...patch } });
  const scan = (patch: NonNullable<AdminSettingsInput['guidedScan']>) => set({ guidedScan: { ...s.guidedScan, ...patch } });
  const announcement = nameDraft(s.announcement);

  const save = () =>
    run(async () => {
      const r = await adminApi.saveSettings(s);
      await reload();
      setS(r.settings);
      setSaved(true);
    });

  return (
    <>
      <div className="section-head">
        <h2>{t('admin.settings.title')}</h2>
      </div>
      <p className="muted">{t('admin.settings.intro')}</p>

      <fieldset className="settings-grid plain" disabled={!state.canEdit}>
        <section className="card">
          <h3>{t('admin.settings.campers')}</h3>
          <NumberSetting label={t('admin.settings.minStay')} hint={t('admin.settings.minStayHint')} value={s.verification?.minCheckinAgeMinutes} fallback={v.minCheckinAgeMinutes} min={0} max={1440} onChange={(minCheckinAgeMinutes) => limits({ minCheckinAgeMinutes })} />
          <NumberSetting label={t('dev.scansPerDay')} value={s.verification?.maxSubmissionsPerDay} fallback={v.maxSubmissionsPerDay} min={1} max={1000} onChange={(maxSubmissionsPerDay) => limits({ maxSubmissionsPerDay })} />
          <Toggle label={t('admin.settings.realRewards')} hint={t('admin.settings.realRewardsHint')} checked={s.rewardsAreReal ?? d.profile.rewardsAreReal} onChange={(rewardsAreReal) => set({ rewardsAreReal })} />
          <NumberSetting label={t('admin.settings.camelDays')} hint={t('admin.settings.camelDaysHint')} value={s.camelDays} fallback={CAMEL_DAYS_SHOWN} min={1} max={90} onChange={(n) => set({ camelDays: n === undefined ? undefined : Math.round(n) })} />
          <NumberSetting label={t('admin.settings.camelWait')} hint={t('admin.settings.camelWaitHint')} value={s.camelWaitMinutes} fallback={CAMEL_WAIT_MINUTES} min={0} max={1440} onChange={(n) => set({ camelWaitMinutes: n === undefined ? undefined : Math.round(n) })} />
          <Toggle label={t('admin.settings.visitorPoints')} hint={t('admin.settings.visitorPointsHint')} checked={s.visitorsAddPoints ?? d.profile.allowCommunityPoiCreation} onChange={(visitorsAddPoints) => set({ visitorsAddPoints })} />
          {state.testAreasAvailable && <Toggle label={t('admin.settings.testAreas')} hint={t('admin.settings.testAreasHint')} checked={s.testAreas ?? state.testAreasOn} onChange={(testAreas) => set({ testAreas })} />}
        </section>

        <section className="card">
          <h3>{t('admin.settings.ai')}</h3>
          <Row label={t('dev.main')}>
            <ModelSelect options={{ providers: state.models.map((m) => ({ id: m.provider, models: m.models })) }} value={choiceKey(s.primary)} fallback={d.primary.model} allowNone={false} onChange={(x) => set({ primary: parseChoice(x) ?? undefined })} />
          </Row>
          <Row label={t('dev.backup')}>
            <ModelSelect options={{ providers: state.models.map((m) => ({ id: m.provider, models: m.models })) }} value={s.backup === null ? 'none' : choiceKey(s.backup)} fallback={d.backup?.model ?? ''} allowNone onChange={(x) => set({ backup: x === 'none' ? null : (parseChoice(x) ?? undefined) })} />
          </Row>
          <p className="field-label">{t('dev.scene')}</p>
          <Seg<SceneMode>
            value={s.scene ?? d.scene}
            options={[
              { value: 'desert', label: t('dev.sceneDesert') },
              { value: 'outdoor', label: t('dev.sceneOutdoor') },
              { value: 'any', label: t('dev.sceneAny') },
            ]}
            onChange={(scene) => set({ scene })}
          />
          <label className="field">
            <span>{t('dev.extraInstructions')}</span>
            <textarea rows={3} maxLength={1000} value={s.extraInstructions ?? ''} placeholder={t('dev.extraPlaceholder')} onChange={(e) => set({ extraInstructions: e.target.value || undefined })} />
          </label>
        </section>

        <section className="card">
          <h3>{t('admin.settings.announcement')}</h3>
          <p className="muted small">{t('admin.settings.announcementHint')}</p>
          <NameFields value={announcement} max={200} label={t('admin.settings.message')} onChange={(n) => set({ announcement: n.en || n.ar ? n : undefined })} />
        </section>

        <details className="card more">
          <summary>{t('admin.settings.advanced')}</summary>
          <Row label={t('dev.photosPerScan')}>
            <Seg value={s.guidedScan?.stepDeg ?? g.stepDeg} options={[45, 30, 20, 15].map((x) => ({ value: x, label: String(360 / x) }))} onChange={(x) => scan({ stepDeg: x as 45 | 30 | 20 | 15 })} />
          </Row>
          <NumberSetting label={t('dev.minPhotos')} value={s.guidedScan?.minFrames} fallback={g.minFrames} min={4} max={24} onChange={(minFrames) => scan({ minFrames })} />
          <NumberSetting label={t('dev.agreement')} value={s.verification?.minFrameAgreement === undefined ? undefined : Math.round(s.verification.minFrameAgreement * 100)} fallback={Math.round(v.minFrameAgreement * 100)} min={50} max={100} onChange={(p) => limits({ minFrameAgreement: p === undefined ? undefined : p / 100 })} />
          <NumberSetting label={t('dev.maxTurn')} value={s.guidedScan?.rateAmberMax} fallback={g.rateAmberMax} min={36} max={120} onChange={(rateAmberMax) => scan({ rateAmberMax })} />
          <NumberSetting label={t('dev.tilt')} value={s.guidedScan?.targetPitchDeg} fallback={g.targetPitchDeg} min={-60} max={-5} onChange={(targetPitchDeg) => scan({ targetPitchDeg })} />
          <NumberSetting label={t('dev.maxScanTime')} value={s.guidedScan?.maxDurationSec} fallback={g.maxDurationSec} min={20} max={180} onChange={(maxDurationSec) => scan({ maxDurationSec })} />
          <NumberSetting label={t('admin.settings.offline')} hint={t('admin.settings.offlineHint')} value={s.verification?.maxSyncDelayHours} fallback={v.maxSyncDelayHours} min={1} max={336} onChange={(maxSyncDelayHours) => limits({ maxSyncDelayHours })} />
          <NumberSetting label={t('admin.settings.retention')} hint={t('admin.settings.retentionHint')} value={s.verification?.reviewFrameRetentionHours} fallback={v.reviewFrameRetentionHours} min={1} max={168} onChange={(reviewFrameRetentionHours) => limits({ reviewFrameRetentionHours })} />
        </details>
      </fieldset>

      <div className="save-bar">
        <ErrorNote error={error} />
        {saved && !dirty && (
          <p className="banner banner-ok" role="status">
            {t('admin.settings.saved')}
          </p>
        )}
        <div className="row">
          <button className="btn ghost" disabled={busy || !dirty} onClick={() => setS(state.settings)}>
            {t('admin.settings.undo')}
          </button>
          <button className="btn primary" disabled={busy || !dirty || !state.canEdit || (!!s.announcement && !s.announcement.en.trim())} onClick={() => void save()}>
            {t('admin.save')}
          </button>
        </div>
      </div>

      {/* Costs money on every run, so not for guests. */}
      {!state.viewOnly && (
        <details className="more" open={openPhotoTest}>
          <summary>{t('lab.title')}</summary>
          <PhotoTest />
        </details>
      )}
    </>
  );
}
