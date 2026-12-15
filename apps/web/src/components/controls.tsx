import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

/** Small form controls shared by the dev settings and the dashboard. */

export function Seg<T extends string | number>({ value, options, onChange }: { value: T; options: Array<{ value: T; label: string }>; onChange: (v: T) => void }) {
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

export function Row({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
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

export function Toggle({ label, hint, checked, disabled, onChange }: { label: string; hint?: string; checked: boolean; disabled?: boolean; onChange: (v: boolean) => void }) {
  return (
    <Row label={label} hint={hint}>
      <input type="checkbox" className="switch" aria-label={label} checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
    </Row>
  );
}

/**
 * A number setting: empty means the default (shown as the placeholder). While typing, the text is
 * kept as typed and only a value within the limits is passed on; leaving the field tidies it up.
 */
export function NumberSetting({ label, hint, value, fallback, min, max, onChange }: { label: string; hint?: string; value: number | undefined; fallback?: number; min: number; max: number; onChange: (v: number | undefined) => void }) {
  const { t } = useTranslation();
  const [draft, setDraft] = useState<string | null>(null);
  return (
    <Row label={label} hint={hint}>
      <input
        className="dev-number"
        type="number"
        inputMode="numeric"
        aria-label={label}
        min={min}
        max={max}
        value={draft ?? value ?? ''}
        placeholder={fallback === undefined ? '' : t('dev.defaultValue', { value: fallback })}
        onChange={(e) => {
          setDraft(e.target.value);
          if (e.target.value === '') return onChange(undefined);
          const n = Number(e.target.value);
          if (Number.isFinite(n) && n >= min && n <= max) onChange(n);
        }}
        onBlur={(e) => {
          const n = Number(e.target.value);
          if (e.target.value !== '' && Number.isFinite(n)) onChange(Math.min(max, Math.max(min, n)));
          setDraft(null);
        }}
      />
    </Row>
  );
}

/** A button for something that can't be undone: the first press asks, the second does it. */
export function ConfirmButton({ label, confirm, onConfirm, disabled }: { label: string; confirm: string; onConfirm: () => void; disabled?: boolean }) {
  const { t } = useTranslation();
  const [asking, setAsking] = useState(false);
  if (!asking)
    return (
      <button type="button" className="btn small ghost danger" disabled={disabled} onClick={() => setAsking(true)}>
        {label}
      </button>
    );
  return (
    <div className="confirm" role="alertdialog" aria-label={label}>
      <span>{confirm}</span>
      <button type="button" className="btn small" onClick={() => setAsking(false)}>
        {t('common.cancel')}
      </button>
      <button
        type="button"
        className="btn small danger-solid"
        onClick={() => {
          setAsking(false);
          onConfirm();
        }}
      >
        {label}
      </button>
    </div>
  );
}
