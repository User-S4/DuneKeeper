import { useEffect, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, Navigate, useNavigate, useOutletContext } from 'react-router';
import type { DevOptions, DevSettings, ModelChoice, SceneMode } from '@app/shared';
import type { Place } from '../App';
import { ApiError, STAFF_TOKEN_KEY, api, staffApi } from '../api/client';
import { readPassword, savePassword } from '../lib/passwords';
import { devSettings, useDevSettings } from '../dev/settings';
import { NumberSetting, Row, Seg } from '../components/controls';
import { DebugPanel } from '../components/DebugPanel';
import { PageHeader } from '../components/PageHeader';
import { PasswordField } from '../components/PasswordField';
import { Chevron } from '../components/Chevron';
import { useRuntime } from '../profile/RuntimeContext';
import { blurPeople } from '../privacy/blur';

/** Mode screen icons: a person, the dashboard, code brackets. */
const MODE_ICONS = {
  USER: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8ZM4.5 20.5c.8-3.6 3.8-6 7.5-6s6.7 2.4 7.5 6',
  STAFF: 'M4 4.5h6.5v7H4zM13.5 4.5H20v4h-6.5zM13.5 11.5H20v8h-6.5zM4 14.5h6.5v5H4z',
  DEV: 'M8.5 7 3.5 12l5 5M15.5 7l5 5-5 5M13.5 5l-3 14',
};

function ModeIcon({ d }: { d: string }) {
  return (
    <span className="mode-icon" aria-hidden="true">
      <svg viewBox="0 0 24 24" width="24" height="24">
        <path d={d} fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    </span>
  );
}

/** Test servers: switch between production preview, the staff dashboard and dev mode, each with its password. */
export function ModePicker() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { config } = useRuntime();
  const { place } = useOutletContext<{ place: Place }>();
  const lock = config?.devLock ?? 'password';
  /** The tile whose password is being asked for. */
  const [asking, setAsking] = useState<'dev' | 'staff' | null>(null);
  const [password, setPassword] = useState('');
  const [state, setState] = useState<'idle' | 'checking' | 'wrong' | 'offline' | 'disabled'>('idle');

  const ask = (which: 'dev' | 'staff' | null) => {
    setAsking(which);
    setPassword('');
    setState('idle');
  };
  const open = (mode: 'dev' | 'preview') => {
    devSettings.setMode(mode);
    navigate(mode === 'dev' ? '/dev' : '/');
  };
  // A password the server accepted is kept for 6 hours (lib/passwords.ts); after that it is asked again.
  const pickDev = () => (lock === 'open' || (lock === 'password' && devSettings.token()) ? open('dev') : ask('dev'));
  // A saved password that still works, or a server that needs none, opens the dashboard straight away.
  async function pickStaff() {
    ask('staff');
    setState('checking');
    try {
      await staffApi.checkToken(readPassword(STAFF_TOKEN_KEY));
      navigate('/staff');
    } catch (e) {
      setState(!(e instanceof ApiError) ? 'offline' : e.status === 503 ? 'disabled' : 'idle');
    }
  }

  async function unlock() {
    const value = password.trim();
    setState('checking');
    try {
      if (asking === 'staff') {
        const { viewOnly } = await staffApi.checkToken(value);
        savePassword(STAFF_TOKEN_KEY, value);
        // The guest password opens both, so it is typed once.
        if (viewOnly && !devSettings.token()) devSettings.unlock(value, true);
        navigate('/staff');
      } else {
        const { viewOnly } = await api.checkDevToken(value);
        devSettings.unlock(value, !!viewOnly);
        if (viewOnly && !readPassword(STAFF_TOKEN_KEY)) savePassword(STAFF_TOKEN_KEY, value);
        open('dev');
      }
    } catch (e) {
      // Only a 401 is about the password; anything else is the server or the connection.
      setState(!(e instanceof ApiError) ? 'offline' : e.status === 401 ? 'wrong' : e.status === 503 && asking === 'staff' ? 'disabled' : 'offline');
    }
  }

  if (config && !config.devAllowed) return <Navigate to="/" replace />;
  // The tile being opened is the one outlined, until another is picked.
  const selected = asking ?? place;
  const card = (p: Place) => ({ className: `mode-option ${selected === p ? 'current' : ''}`, 'aria-current': place === p ? ('true' as const) : undefined });

  const form = (which: 'dev' | 'staff') =>
    asking === which && (
      <>
        {which === 'dev' && lock === 'unset' && <p className="banner rounded">{t('dev.unset')}</p>}
        {state === 'disabled' && <p className="banner rounded">{t('staff.disabled')}</p>}
        {!(which === 'dev' && lock === 'unset') && state !== 'disabled' && !(which === 'staff' && state === 'checking' && !password) && (
          <form
            className="inline-form"
            onSubmit={(e) => {
              e.preventDefault();
              void unlock();
            }}
          >
            <label className="field grow">
              <span>{t(which === 'dev' ? 'dev.password' : 'staff.token')}</span>
              <PasswordField autoFocus value={password} onChange={setPassword} />
            </label>
            <button className="btn primary" type="submit" disabled={!password.trim() || state === 'checking'}>
              {t(which === 'dev' ? 'dev.unlock' : 'staff.signIn')}
            </button>
          </form>
        )}
        {(state === 'wrong' || state === 'offline') && (
          <p className="banner banner-error rounded" role="alert">
            {t(`dev.unlockError.${state}`)}
          </p>
        )}
      </>
    );

  return (
    <section className="page mode-picker">
      <h1 className="visually-hidden">{t('dev.pickTitle')}</h1>
      <button {...card('preview')} onClick={() => open('preview')}>
        <ModeIcon d={MODE_ICONS.USER} />
        <strong>{t('dev.previewTitle')}</strong>
      </button>
      <button {...card('staff')} onClick={() => void pickStaff()}>
        <ModeIcon d={MODE_ICONS.STAFF} />
        <strong>{t('dev.staffTitle')}</strong>
      </button>
      {form('staff')}
      <button {...card('dev')} onClick={pickDev}>
        <ModeIcon d={MODE_ICONS.DEV} />
        <strong>{t('dev.devTitle')}</strong>
      </button>
      {form('dev')}
      <p className="muted small">{t('dev.pickHint')}</p>
    </section>
  );
}

/** Dev settings open only in dev mode, so a direct link asks for the password first. */
export function DevOnly({ children }: { children: ReactNode }) {
  const { config } = useRuntime();
  const { mode } = useDevSettings();
  if (!config) return null;
  return mode === 'dev' && config.devAllowed ? children : <Navigate to="/mode" replace />;
}

function useDevOptions() {
  const [options, setOptions] = useState<DevOptions | null>(null);
  const [error, setError] = useState(false);
  useEffect(() => {
    api.devOptions().then(setOptions, () => setError(true));
  }, []);
  return { options, error };
}

export const choiceKey = (c: ModelChoice | null | undefined) => (c ? `${c.provider}:${c.model}` : '');
export const parseChoice = (v: string): ModelChoice | null => {
  const i = v.indexOf(':');
  return i < 0 ? null : { provider: v.slice(0, i) as ModelChoice['provider'], model: v.slice(i + 1) };
};

/** `locked`: models shown but not selectable. */
export function ModelSelect({ options, value, fallback, allowNone, locked, onChange }: { options: Pick<DevOptions, 'providers'>; value: string; fallback: string; allowNone: boolean; locked?: (c: ModelChoice) => boolean; onChange: (v: string) => void }) {
  const { t } = useTranslation();
  return (
    <select value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="">{t('dev.serverDefault', { value: fallback || t('dev.none') })}</option>
      {allowNone && <option value="none">{t('dev.none')}</option>}
      {options.providers.flatMap((p) =>
        p.models.map((m) => (
          <option key={`${p.id}:${m}`} value={`${p.id}:${m}`} disabled={locked?.({ provider: p.id, model: m })}>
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
  const { config } = useRuntime();
  const s = useDevSettings();
  const { options, error } = useDevOptions();
  const server = config?.serverProfile;

  const viewOnly = devSettings.viewOnly();
  const wait = s.verification?.minCheckinAgeMinutes ?? server?.verification.minCheckinAgeMinutes ?? 0;

  return (
    <section className="page dev-page">
      <PageHeader title={t('dev.settings')} />
      {viewOnly && <p className="banner rounded">{t('dev.viewOnly')}</p>}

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
                // Guests: the free models only, so nothing they do is billed.
                locked={viewOnly ? (c) => c.provider !== 'mock' && choiceKey(c) !== choiceKey(options.defaults.primary) : undefined}
                onChange={(v) => devSettings.update({ primary: parseChoice(v) ?? undefined })}
              />
            </Row>
            <fieldset className="plain" disabled={viewOnly}>
              <Row label={t('dev.backup')}>
                <ModelSelect
                  options={options}
                  value={s.backup === null ? 'none' : choiceKey(s.backup)}
                  fallback={options.defaults.backup?.model ?? ''}
                  allowNone
                  onChange={(v) => devSettings.update({ backup: v === 'none' ? null : (parseChoice(v) ?? undefined) })}
                />
              </Row>
            </fieldset>
            {viewOnly && <p className="muted small">{t('dev.guestAi')}</p>}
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
        <Row label={t('dev.anywhere')} hint={t('dev.anywhereHint')}>
          <input type="checkbox" className="switch" checked={s.anywhere !== false} onChange={(e) => devSettings.update({ anywhere: e.target.checked })} />
        </Row>
        <Row label={t('dev.refillLimits')} hint={t('dev.refillLimitsHint')}>
          <input type="checkbox" className="switch" checked={s.refillLimits === true} onChange={(e) => devSettings.update({ refillLimits: e.target.checked })} />
        </Row>
        <Row label={t('dev.checkinWait')}>
          <Seg
            value={wait}
            options={[0, 5, 60].map((n) => ({ value: n, label: t('dev.minutes', { n }) }))}
            onChange={(n) => devSettings.update({ verification: { ...s.verification, minCheckinAgeMinutes: n } })}
          />
        </Row>
      </div>

      <DebugPanel />

      <Link className="card dev-link" to="/dev/advanced">
        <strong>{t('dev.advanced')}</strong>
        <Chevron />
      </Link>

      <div className="row">
        <button className="btn ghost" onClick={() => devSettings.reset()}>
          {t('dev.reset')}
        </button>
      </div>
    </section>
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
  const s = useDevSettings();
  const { options } = useDevOptions();
  const server = config?.serverProfile;
  const g = server?.guidedScan;
  const v = server?.verification;
  const scan = (patch: NonNullable<DevSettings['guidedScan']>) => devSettings.update({ guidedScan: { ...s.guidedScan, ...patch } });
  const limits = (patch: NonNullable<DevSettings['verification']>) => devSettings.update({ verification: { ...s.verification, ...patch } });
  const viewOnly = devSettings.viewOnly();
  const step = s.guidedScan?.stepDeg ?? g?.stepDeg ?? 30;
  const scene = s.scene ?? 'desert';

  return (
    <section className="page dev-page">
      <PageHeader title={t('dev.advanced')} back="/dev" />
      {viewOnly && <p className="banner rounded">{t('dev.viewOnlyAdvanced')}</p>}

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
        <fieldset className="plain" disabled={viewOnly}>
          <Row label={t('dev.photosPerScan')}>
            <Seg value={step} options={[45, 30, 20, 15].map((d) => ({ value: d, label: String(360 / d) }))} onChange={(stepDeg) => scan({ stepDeg })} />
          </Row>
        </fieldset>
        <NumberSetting label={t('dev.minPhotos')} value={s.guidedScan?.minFrames} fallback={g?.minFrames} min={1} max={24} onChange={(minFrames) => scan({ minFrames })} />
        <NumberSetting label={t('dev.maxTurn')} value={s.guidedScan?.rateAmberMax} fallback={g?.rateAmberMax} min={15} max={180} onChange={(rateAmberMax) => scan({ rateAmberMax })} />
        <NumberSetting label={t('dev.tilt')} value={s.guidedScan?.targetPitchDeg} fallback={g?.targetPitchDeg} min={-60} max={0} onChange={(targetPitchDeg) => scan({ targetPitchDeg })} />
        <NumberSetting label={t('dev.maxScanTime')} value={s.guidedScan?.maxDurationSec} fallback={g?.maxDurationSec} min={20} max={300} onChange={(maxDurationSec) => scan({ maxDurationSec })} />
      </div>

      <div className="card">
        <h2>{t('dev.limits')}</h2>
        <fieldset className="plain" disabled={viewOnly}>
          <NumberSetting label={t('dev.scansPerDay')} value={s.verification?.maxSubmissionsPerDay} fallback={v?.maxSubmissionsPerDay} min={1} max={1000} onChange={(maxSubmissionsPerDay) => limits({ maxSubmissionsPerDay })} />
        </fieldset>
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
