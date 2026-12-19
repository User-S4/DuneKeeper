import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { staffApi, type ReviewItem } from '../api/client';
import { formatRelativeTime } from '../lib/format';
import { reasonText } from '../components/ScanStatus';
import { TileIcon } from './shared';

export function ReviewQueue({ items, viewOnly, onDecided }: { items: ReviewItem[]; viewOnly: boolean; onDecided: () => void }) {
  const { t, i18n } = useTranslation();
  const [busy, setBusy] = useState<string | null>(null);
  const [notes, setNotes] = useState<Record<string, string>>({});

  async function decide(id: string, decision: 'approve' | 'needs_cleanup' | 'reject') {
    setBusy(id);
    try {
      await staffApi.decide(id, decision, notes[id]);
      onDecided();
    } finally {
      setBusy(null);
    }
  }

  if (items.length === 0)
    return (
      <section className="card empty-state">
        <TileIcon icon="verified" />
        <p>{t('staff.reviewEmpty')}</p>
      </section>
    );

  return (
    <ul className="review-list">
      {items.map((item) => (
        <li key={item.id} className="card">
          <p className="muted">
            {formatRelativeTime(item.receivedAt, i18n.language)} · {item.result?.visionProvider}/{item.result?.visionModel}
          </p>
          {item.scan && (
            <p className="muted small">
              {t(`staff.scan.mode.${item.scan.mode}`)} ·{' '}
              {t('staff.scan.summary', {
                sweep: item.scan.sweepDeg,
                seconds: item.scan.durationSec,
                restarts: item.scan.restartsBeforeSuccess,
                recoveries: item.scan.recoveries,
                warnings: item.scan.warnings,
              })}
              {item.scan.startAnchor !== 'none' && ` · ${t(`staff.scan.anchor.${item.scan.startAnchor}`)}`}
            </p>
          )}
          <ul className="reasons">
            {item.reasons.map((r) => (
              <li key={r}>{reasonText(t, r)}</li>
            ))}
          </ul>
          <div className="thumbs">
            {item.frames.map((f) => {
              const analysis = item.result?.frames[f.idx]?.analysis;
              return (
                <figure key={f.idx}>
                  <img src={f.src} alt={t('clean.frameAlt', { n: f.idx + 1 })} />
                  <figcaption>
                    <span dir="ltr">
                      {typeof f.turnDeg === 'number' ? `${Math.round(f.turnDeg)}°` : f.heading === null ? '–' : `${Math.round(f.heading)}°`}
                      {f.bright && ' ☀'}
                    </span>
                    {analysis && (
                      <span>
                        {' · '}
                        {analysis.imageQuality} · {analysis.isCampsiteScene ? t('staff.scene') : t('staff.notScene')}
                        {analysis.litter.length > 0 && ` · ${analysis.litter.map((l) => `${l.count}× ${t(`litter.${l.category}`)}`).join(', ')}`}
                      </span>
                    )}
                  </figcaption>
                </figure>
              );
            })}
          </div>
          <fieldset className="plain" disabled={viewOnly}>
            <label className="field">
              <span>{t('staff.note')}</span>
              <input value={notes[item.id] ?? ''} maxLength={500} onChange={(e) => setNotes((n) => ({ ...n, [item.id]: e.target.value }))} />
            </label>
            <div className="row">
              <button className="btn small ghost" disabled={busy === item.id} onClick={() => void decide(item.id, 'reject')}>
                {t('staff.reject')}
              </button>
              <button className="btn small" disabled={busy === item.id} onClick={() => void decide(item.id, 'needs_cleanup')}>
                {t('staff.needsCleanup')}
              </button>
              <button className="btn small primary" disabled={busy === item.id} onClick={() => void decide(item.id, 'approve')}>
                {t('staff.approve')}
              </button>
            </div>
          </fieldset>
        </li>
      ))}
    </ul>
  );
}
