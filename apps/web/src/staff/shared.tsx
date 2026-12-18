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

/** Icons for the stat tiles: a drop, a tick in a circle, a speech bubble, a broom, a clock, litter, a pin, a ticket. */
export const TILE_ICONS = {
  bottles: 'M12 3.5c3.2 4 5.5 7.2 5.5 10a5.5 5.5 0 0 1-11 0c0-2.8 2.3-6 5.5-10Z',
  verified: 'M12 3.5a8.5 8.5 0 1 0 0 17 8.5 8.5 0 0 0 0-17ZM8.3 12.2l2.5 2.5 5-5.2',
  reports: 'M5 5.5h14a1.5 1.5 0 0 1 1.5 1.5v8a1.5 1.5 0 0 1-1.5 1.5h-7l-4 3.5v-3.5H5A1.5 1.5 0 0 1 3.5 15V7A1.5 1.5 0 0 1 5 5.5Z',
  cleanup: 'M14.5 3.5 9 13M6 13h6.5l1.5 7.5H4.5L6 13ZM8 16.5v2M10.5 16.5v2',
  review: 'M12 3.5a8.5 8.5 0 1 0 0 17 8.5 8.5 0 0 0 0-17ZM12 7.5V12l3 2',
  litter: 'M9.3 4.6 12 7l2.7-2.4M9 8h6M8.6 8C6.3 10.4 5 13.2 5 15.8 5 18 6.6 19.5 8.8 19.5h6.4c2.2 0 3.8-1.5 3.8-3.7 0-2.6-1.3-5.4-3.6-7.8',
  checkins: 'M12 20.5s6.5-5.6 6.5-10.5a6.5 6.5 0 0 0-13 0c0 4.9 6.5 10.5 6.5 10.5ZM12 12.3a2.3 2.3 0 1 0 0-4.6 2.3 2.3 0 0 0 0 4.6Z',
  redeemed: 'M4 7.5A1.5 1.5 0 0 1 5.5 6h13A1.5 1.5 0 0 1 20 7.5v2a2.5 2.5 0 0 0 0 5v2a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 16.5v-2a2.5 2.5 0 0 0 0-5v-2ZM14 6v12',
} as const;

export function TileIcon({ icon }: { icon: keyof typeof TILE_ICONS }) {
  return (
    <span className="tile-icon" aria-hidden="true">
      <svg viewBox="0 0 24 24" width="20" height="20">
        <path d={TILE_ICONS[icon]} fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    </span>
  );
}

/** One number with its label, as at the top of the dashboard's tabs. */
export function Tile({ label, value, sub, icon, lang }: { label: string; value: number; sub?: string; icon?: keyof typeof TILE_ICONS; lang: string }) {
  return (
    <div className="tile">
      {icon && <TileIcon icon={icon} />}
      <span className="tile-value">
        {value.toLocaleString(lang)}
        {sub && <span className="tile-sub"> {sub}</span>}
      </span>
      <span className="tile-label">{label}</span>
    </div>
  );
}
