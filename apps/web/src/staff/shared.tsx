import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { AdminArea, AdminState, LngLat } from '@app/shared';
import { ApiError } from '../api/client';
import { formatCoords, parseCoords } from '../lib/coords';

/** What every dashboard section gets. */
export interface SectionProps {
  state: AdminState;
  area: AdminArea | null;
  /** This device's position, when known. */
  me: LngLat | null;
  /** Load the areas and settings again, after a change. */
  reload: () => Promise<void>;
}

/** Runs a change, keeping track of whether it is under way and what went wrong. */
export function useAction() {
  const { t } = useTranslation();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function run(fn: () => Promise<unknown>): Promise<boolean> {
    setBusy(true);
    setError(null);
    try {
      await fn();
      return true;
    } catch (e) {
      const code = e instanceof ApiError ? e.code : 'offline';
      const detail = e instanceof ApiError ? ((e.body as { detail?: string } | null)?.detail ?? '') : '';
      setError(t(`admin.error.${code}`, { detail, defaultValue: t('staff.loadError', { error: code }) }));
      return false;
    } finally {
      setBusy(false);
    }
  }
  return { busy, error, run, setError };
}

export function ErrorNote({ error }: { error: string | null }) {
  return error ? (
    <p className="banner banner-error rounded" role="alert">
      {error}
    </p>
  ) : null;
}

export interface NameDraft {
  en: string;
  ar: string;
}
export const nameDraft = (n?: { en: string; ar?: string }): NameDraft => ({ en: n?.en ?? '', ar: n?.ar ?? '' });

export function NameFields({ value, onChange, label, max = 80 }: { value: NameDraft; onChange: (v: NameDraft) => void; label?: string; max?: number }) {
  const { t } = useTranslation();
  const name = label ?? t('admin.name');
  return (
    <div className="field-pair">
      <label className="field">
        <span>{t('admin.inEnglish', { name })}</span>
        <input value={value.en} maxLength={max} dir="ltr" onChange={(e) => onChange({ ...value, en: e.target.value })} />
      </label>
      <label className="field">
        <span>{t('admin.inArabic', { name })}</span>
        <input value={value.ar} maxLength={max} dir="rtl" onChange={(e) => onChange({ ...value, ar: e.target.value })} />
      </label>
    </div>
  );
}

/** A position: tapped on the map, typed, pasted from Google Maps, or where the admin stands. */
export function PositionField({ label, value, me, onChange }: { label: string; value: LngLat | null; me: LngLat | null; onChange: (pt: LngLat) => void }) {
  const { t } = useTranslation();
  const [draft, setDraft] = useState<string | null>(null);
  const bad = draft !== null && draft.trim() !== '' && !parseCoords(draft);
  return (
    <div className="position-field">
      <label className="field grow">
        <span>{label}</span>
        <input
          value={draft ?? (value ? formatCoords(value) : '')}
          placeholder={t('admin.positionPlaceholder')}
          dir="ltr"
          aria-invalid={bad}
          onChange={(e) => {
            setDraft(e.target.value);
            const pt = parseCoords(e.target.value);
            if (pt) onChange(pt);
          }}
          onBlur={() => !bad && setDraft(null)}
        />
      </label>
      <button
        type="button"
        className="btn"
        disabled={!me}
        onClick={() => {
          if (!me) return;
          setDraft(null);
          onChange(me);
        }}
      >
        {t('admin.useMyPosition')}
      </button>
      {bad && <p className="field-error">{t('admin.badPosition')}</p>}
    </div>
  );
}
