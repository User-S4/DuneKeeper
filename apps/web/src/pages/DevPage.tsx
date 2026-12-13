import { useEffect, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate } from 'react-router';
import type { DevOptions, DevSettings, ModelChoice, SceneMode } from '@app/shared';
import { api } from '../api/client';
import { devSettings, useDevSettings } from '../dev/settings';
import { PageHeader } from '../components/PageHeader';
import { useRuntime } from '../profile/RuntimeContext';
import { blurPeople } from '../privacy/blur';

/** Start screen on a test server: dev mode, production preview, or the staff dashboard. */
export function ModePicker() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const current = useDevSettings()?.mode;
  const pick = (mode: 'dev' | 'preview') => {
    devSettings.setMode(mode);
    navigate(mode === 'dev' ? '/dev' : '/');
  };
  return (
    <section className="page mode-picker">
      <h1>{t('dev.pickTitle')}</h1>
      <button className={`mode-option ${current === 'dev' ? 'current' : ''}`} onClick={() => pick('dev')}>
        <strong>{t('dev.devTitle')}</strong>
        <span>{t('dev.devDesc')}</span>
      </button>
      <button className={`mode-option ${current === 'preview' ? 'current' : ''}`} onClick={() => pick('preview')}>
        <strong>{t('dev.previewTitle')}</strong>
        <span>{t('dev.previewDesc')}</span>
      </button>
      <Link className="mode-option" to="/staff">
        <strong>{t('dev.staffTitle')}</strong>
        <span>{t('dev.staffDesc')}</span>
      </Link>
      <p className="muted small">{t('dev.pickHint')}</p>
    </section>
  );
}

function useDevOptions() {
  const [options, setOptions] = useState<DevOptions | null>(null);
  const [error, setError] = useState(false);
  useEffect(() => {
    api.devOptions().then(setOptions, () => setError(true));
  }, []);
  return { options, error };
}

function Seg<T extends string | number>({ value, options, onChange }: { value: T; options: Array<{ value: T; label: string }>; onChange: (v: T) => void }) {
  return (
    <div className="seg wrap">
      {options.map((o) => (
        <button key={String(o.value)} type="button" aria-pressed={o.value === value} onClick={() => onChange(o.value)}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

function Row({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <div className="dev-row">
      <div className="dev-row-label">
        <span>{label}</span>
        {hint && <small className="muted">{hint}</small>}
      </div>
      {children}
    </div>
  );
}

const choiceKey = (c: ModelChoice | null | undefined) => (c ? `${c.provider}:${c.model}` : '');
const parseChoice = (v: string): ModelChoice | null => {
  const i = v.indexOf(':');
  return i < 0 ? null : { provider: v.slice(0, i) as ModelChoice['provider'], model: v.slice(i + 1) };
};

function ModelSelect({ options, value, fallback, allowNone, onChange }: { options: DevOptions; value: string; fallback: string; allowNone: boolean; onChange: (v: string) => void }) {
  const { t } = useTranslation();
  return (
    <select value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="">{t('dev.serverDefault', { value: fallback || t('dev.none') })}</option>
      {allowNone && <option value="none">{t('dev.none')}</option>}
      {options.providers.flatMap((p) =>
        p.models.map((m) => (
          <option key={`${p.id}:${m}`} value={`${p.id}:${m}`}>
            {m}
          </option>
        )),
      )}
    </select>
  );
}

/** Dev mode, main screen: the settings changed most often. */
export function DevPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { config } = useRuntime();
  const s = useDevSettings() ?? { mode: 'dev' as const };
  const { options, error } = useDevOptions();
  const server = config?.serverProfile;

  if (config && !config.devAllowed) return <p className="muted">{t('status.configError')}</p>;
  const wait = s.verification?.minCheckinAgeMinutes ?? server?.verification.minCheckinAgeMinutes ?? 0;

  return (
    <section className="page dev-page">
      <PageHeader title={t('dev.settings')} />

      <div className="card">
        <h2>{t('dev.aiModel')}</h2>
        {error && <p className="muted small">{t('dev.optionsError')}</p>}
        {!options && !error && <p className="muted small">{t('dev.loadingOptions')}</p>}
        {options && (
          <>
            <Row label={t('dev.main')}>
              <ModelSelect
                options={options}
                value={choiceKey(s.primary)}
                fallback={options.defaults.primary.model}
                allowNone={false}
                onChange={(v) => devSettings.update({ primary: parseChoice(v) ?? undefined })}
              />
            </Row>
            <Row label={t('dev.backup')}>
              <ModelSelect
                options={options}
                value={s.backup === null ? 'none' : choiceKey(s.backup)}
                fallback={options.defaults.backup?.model ?? ''}
                allowNone
                onChange={(v) => devSettings.update({ backup: v === 'none' ? null : (parseChoice(v) ?? undefined) })}
              />
            </Row>
          </>
        )}
      </div>

      <div className="card">
        <h2>{t('dev.scene')}</h2>
        <Seg<SceneMode>
          value={s.scene ?? 'desert'}
          options={[
            { value: 'desert', label: t('dev.sceneDesert') },
            { value: 'outdoor', label: t('dev.sceneOutdoor') },
            { value: 'any', label: t('dev.sceneAny') },
          ]}
          onChange={(scene) => devSettings.update({ scene })}
        />
      </div>

      <div className="card">
        <h2>{t('dev.sensors')}</h2>
        <Row label={t('dev.location')}>
          <Seg
            value={s.location ?? server?.location ?? 'device'}
            options={[
              { value: 'device', label: t('dev.real') },
              { value: 'simulated', label: t('dev.simulated') },
            ]}
            onChange={(location) => devSettings.update({ location })}
          />
        </Row>
        <Row label={t('dev.camera')}>
          <Seg
            value={s.camera ?? server?.camera ?? 'device'}
            options={[
              { value: 'device', label: t('dev.real') },
              { value: 'simulated', label: t('dev.simulated') },
            ]}
            onChange={(camera) => devSettings.update({ camera })}
          />
        </Row>
        <Row label={t('dev.locationChecks')} hint={t('dev.locationChecksHint')}>
          <input type="checkbox" className="switch" checked={s.locationChecks !== false} onChange={(e) => devSettings.update({ locationChecks: e.target.checked })} />
        </Row>
        <Row label={t('dev.checkinWait')}>
          <Seg
            value={wait}
            options={[0, 5, 60].map((n) => ({ value: n, label: t('dev.minutes', { n }) }))}
            onChange={(n) => devSettings.update({ verification: { ...s.verification, minCheckinAgeMinutes: n } })}
          />
        </Row>
      </div>

      <Link className="card dev-link" to="/dev/advanced">
        <strong>{t('dev.advanced')}</strong>
        <span aria-hidden="true">›</span>
      </Link>

      <div className="row">
        <button className="btn ghost" onClick={() => devSettings.reset()}>
          {t('dev.reset')}
        </button>
        <button className="btn" onClick={() => navigate('/mode')}>
          {t('dev.switchMode')}
        </button>
      </div>
    </section>
  );
}

/** A number setting: empty means the server's default (shown as the placeholder). */
function NumberSetting({ label, value, fallback, min, max, step = 1, onChange }: { label: string; value: number | undefined; fallback: number | undefined; min: number; max: number; step?: number; onChange: (v: number | undefined) => void }) {
  const { t } = useTranslation();
  return (
    <Row label={label}>
      <input
        className="dev-number"
        type="number"
        inputMode="numeric"
        min={min}
        max={max}
        step={step}
        value={value ?? ''}
        placeholder={fallback === undefined ? '' : t('dev.defaultValue', { value: fallback })}
        onChange={(e) => {
          if (e.target.value === '') return onChange(undefined);
          const n = Number(e.target.value);
          if (Number.isFinite(n)) onChange(Math.min(max, Math.max(min, n)));
        }}
      />
    </Row>
  );
}

function BlurTest() {
  const { t } = useTranslation();
  const [state, setState] = useState<{ busy: boolean; url?: string; regions?: number | null }>({ busy: false });
  async function onFile(file: File) {
    setState({ busy: true });
    const buf = new Uint8Array(await file.arrayBuffer());
    let bin = '';
    for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode(...buf.subarray(i, i + 0x8000));
    const mime = (['image/jpeg', 'image/png', 'image/webp'].includes(file.type) ? file.type : 'image/jpeg') as 'image/jpeg';
    const r = await blurPeople(btoa(bin), mime);
    setState({ busy: false, url: `data:${r.regions ? 'image/jpeg' : mime};base64,${r.base64}`, regions: r.regions });
  }
  return (
    <div className="blur-test">
      <label className="btn small">
        {t('dev.tryBlur')}
        <input type="file" accept="image/*" hidden onChange={(e) => e.target.files?.[0] && void onFile(e.target.files[0])} />
      </label>
      {state.busy && <p className="muted small">{t('dev.blurring')}</p>}
      {state.regions === null && <p className="muted small">{t('dev.blurUnavailable')}</p>}
      {typeof state.regions === 'number' && <p className="small">{t('dev.blurResult', { count: state.regions })}</p>}
      {state.url && <img className="blur-preview" src={state.url} alt="" />}
    </div>
  );
}

/** Dev mode, advanced settings. */
export function DevAdvancedPage() {
  const { t } = useTranslation();
  const { config } = useRuntime();
  const s: DevSettings = useDevSettings() ?? { mode: 'dev' };
  const { options } = useDevOptions();
  const server = config?.serverProfile;
  const g = server?.guidedScan;
  const v = server?.verification;
  const scan = (patch: NonNullable<DevSettings['guidedScan']>) => devSettings.update({ guidedScan: { ...s.guidedScan, ...patch } });
  const limits = (patch: NonNullable<DevSettings['verification']>) => devSettings.update({ verification: { ...s.verification, ...patch } });
  const step = s.guidedScan?.stepDeg ?? g?.stepDeg ?? 30;
  const scene = s.scene ?? 'desert';

  return (
    <section className="page dev-page">
      <PageHeader title={t('dev.advanced')} back="/dev" />

      <div className="card">
        <h2>{t('dev.instructions')}</h2>
        {options && (
          <details className="dev-instructions">
            <summary>{t('dev.showInstructions')}</summary>
            <pre>{options.instructions[scene]}</pre>
          </details>
        )}
        <label className="field">
          {t('dev.extraInstructions')}
          <textarea rows={3} maxLength={1000} value={s.extraInstructions ?? ''} placeholder={t('dev.extraPlaceholder')} onChange={(e) => devSettings.update({ extraInstructions: e.target.value || undefined })} />
        </label>
      </div>

      <div className="card">
        <h2>{t('dev.scan')}</h2>
        <Row label={t('dev.photosPerScan')}>
          <Seg value={step} options={[45, 30, 20, 15].map((d) => ({ value: d, label: String(360 / d) }))} onChange={(stepDeg) => scan({ stepDeg })} />
        </Row>
        <NumberSetting label={t('dev.minPhotos')} value={s.guidedScan?.minFrames} fallback={g?.minFrames} min={1} max={24} onChange={(minFrames) => scan({ minFrames })} />
        <NumberSetting label={t('dev.maxTurn')} value={s.guidedScan?.rateAmberMax} fallback={g?.rateAmberMax} min={15} max={180} onChange={(rateAmberMax) => scan({ rateAmberMax })} />
        <NumberSetting label={t('dev.tilt')} value={s.guidedScan?.targetPitchDeg} fallback={g?.targetPitchDeg} min={-60} max={0} onChange={(targetPitchDeg) => scan({ targetPitchDeg })} />
        <NumberSetting label={t('dev.maxScanTime')} value={s.guidedScan?.maxDurationSec} fallback={g?.maxDurationSec} min={20} max={300} onChange={(maxDurationSec) => scan({ maxDurationSec })} />
      </div>

      <div className="card">
        <h2>{t('dev.limits')}</h2>
        <NumberSetting label={t('dev.scansPerDay')} value={s.verification?.maxSubmissionsPerDay} fallback={v?.maxSubmissionsPerDay} min={1} max={1000} onChange={(maxSubmissionsPerDay) => limits({ maxSubmissionsPerDay })} />
        <NumberSetting
          label={t('dev.agreement')}
          value={s.verification?.minFrameAgreement === undefined ? undefined : Math.round(s.verification.minFrameAgreement * 100)}
          fallback={v ? Math.round(v.minFrameAgreement * 100) : undefined}
          min={50}
          max={100}
          onChange={(pct) => limits({ minFrameAgreement: pct === undefined ? undefined : pct / 100 })}
        />
      </div>

      <div className="card">
        <h2>{t('dev.privacy')}</h2>
        <Row label={t('dev.blurPeople')} hint={t('dev.blurHint')}>
          <input type="checkbox" className="switch" checked={s.blurPeople !== false} onChange={(e) => devSettings.update({ blurPeople: e.target.checked })} />
        </Row>
        <BlurTest />
      </div>
    </section>
  );
}
