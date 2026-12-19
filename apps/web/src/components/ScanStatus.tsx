import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import type { SubmissionSummary } from '@app/shared';
import { formatRelativeTime } from '../lib/format';
import { outbox, type OutboxItem } from '../sync/outbox';

export function reasonText(t: TFunction, reason: string): string {
  if (reason.startsWith('check:')) return t(`reasons.check.${reason.slice(6)}`);
  if (reason.startsWith('staff:')) return t(`reasons.staff.${reason.slice(6)}`);
  return t(`reasons.${reason}`);
}

type Tone = 'busy' | 'wait' | 'ok' | 'warn' | 'bad';

const TONES: Record<SubmissionSummary['status'], Tone> = {
  queued: 'busy',
  processing: 'busy',
  verified: 'ok',
  needs_cleanup: 'warn',
  needs_review: 'wait',
  rejected: 'bad',
  error: 'bad',
};

/** Results the camper has to act on with another scan. */
const NEEDS_SCAN = new Set<SubmissionSummary['status']>(['needs_cleanup', 'rejected', 'error']);

const MARKS: Record<Exclude<Tone, 'busy'>, string> = {
  ok: 'm6.8 12.4 3.4 3.4 7-7.6',
  warn: 'M12 7v6M12 16.6v.1',
  bad: 'm8.2 8.2 7.6 7.6M15.8 8.2l-7.6 7.6',
  wait: 'M12 7.4V12l3 2',
};

function StatusIcon({ tone }: { tone: Tone }) {
  if (tone === 'busy') return <span className="scan-icon scan-busy" aria-hidden="true" />;
  return (
    <svg className={`scan-icon scan-${tone}`} viewBox="0 0 24 24" aria-hidden="true">
      <circle cx="12" cy="12" r="12" fill="currentColor" />
      <path d={MARKS[tone]} fill="none" stroke="var(--surface)" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/** The scan being sent, or the latest result of this visit. One card, always in the same place and shape. */
export function ScanStatus({ pending, current, online, onScanAgain }: { pending: OutboxItem[]; current: SubmissionSummary | null; online: boolean; /** Opens the scan card again; left out when it is already open. */ onScanAgain?: () => void }) {
  const { t, i18n } = useTranslation();
  const item = pending.find((p) => p.state === 'failed') ?? pending[0];
  if (item) return <Sending item={item} count={pending.length} online={online} />;
  if (!current) return null;

  const when = formatRelativeTime(current.receivedAt, i18n.language);
  // "Safe for camels!" already says it all; the other ratings add how bad it is.
  const rating = current.rating && current.rating !== 'camel_safe' ? t(`clean.rating.${current.rating}`) : null;
  return (
    <section className="card scan-status" aria-live="polite">
      <StatusIcon tone={TONES[current.status]} />
      <div className="scan-body">
        <h2>{t(`clean.status.${current.status}`)}</h2>
        <p className="muted small">{[rating, when].filter(Boolean).join(' · ')}</p>
        {current.litter.length > 0 && (
          <ul className="litter-chips">
            {current.litter.map((l) => (
              <li key={l.category}>
                {t(`litter.${l.category}`)} <strong>{l.count}</strong>
              </li>
            ))}
          </ul>
        )}
        {current.status !== 'verified' && current.reasons.map((r) => <p key={r}>{reasonText(t, r)}</p>)}
        {onScanAgain && TONES[current.status] !== 'busy' && (
          <div className="row start">
            <button className={NEEDS_SCAN.has(current.status) ? 'btn small primary' : 'btn small'} onClick={onScanAgain}>
              {t('clean.scanAgain')}
            </button>
          </div>
        )}
      </div>
    </section>
  );
}

function Sending({ item, count, online }: { item: OutboxItem; count: number; online: boolean }) {
  const { t } = useTranslation();
  const failed = item.state === 'failed';
  const stalled = !failed && online && !!item.lastError;
  const progress = !failed && !stalled && online ? outbox.progress(item.id) : undefined;
  const code = item.lastError?.startsWith('server_') ? 'server' : item.lastError;

  let message: string;
  if (failed) message = t('sync.notAccepted', { reason: t([`sync.error.${code}`, 'sync.error.refused']) });
  else if (!online) message = t('clean.waitingUpload');
  else if (stalled) message = t('clean.retrying', { reason: t([`sync.error.${code}`, 'sync.error.unreachable']) });
  else if (count > 1) message = t('clean.uploadingMany', { count });
  else if (progress) message = t(outbox.isSlow(item) ? 'sync.photosSlow' : 'clean.uploadingProgress', { done: progress.done, total: progress.total });
  else message = t('clean.uploading');

  return (
    <section className="card scan-status" aria-live="polite">
      <StatusIcon tone={failed ? 'bad' : stalled || !online ? 'wait' : 'busy'} />
      <div className="scan-body">
        <h2>{t('clean.statusTitle')}</h2>
        <p>{message}</p>
        {progress && <progress className="scan-progress" value={progress.done} max={progress.total} aria-label={t('clean.statusTitle')} />}
        {failed && (
          <div className="row start">
            <button className="btn small" onClick={() => void outbox.retry(item.id)}>
              {t('common.retry')}
            </button>
            <button className="btn small ghost" onClick={() => void outbox.discard(item.id)}>
              {t('common.discard')}
            </button>
          </div>
        )}
        {stalled && (
          <div className="row start">
            <button className="btn small" onClick={() => void outbox.sync()}>
              {t('clean.tryNow')}
            </button>
          </div>
        )}
      </div>
    </section>
  );
}

/** Earlier scans: closed until asked for, at the end of the screen. */
export function EarlierScans({ scans }: { scans: SubmissionSummary[] }) {
  const { t, i18n } = useTranslation();
  if (scans.length === 0) return null;
  return (
    <details className="more earlier-scans">
      <summary>
        {t('clean.history')} ({scans.length})
      </summary>
      <ul className="list history">
        {scans.map((s) => (
          <li key={s.id}>
            <span>
              <span className={`dot dot-${s.status}`} aria-hidden="true" />
              {s.rating ? t(`clean.rating.${s.rating}`) : t(`clean.status.${s.status}`)}
            </span>
            <span className="muted">{formatRelativeTime(s.receivedAt, i18n.language)}</span>
          </li>
        ))}
      </ul>
    </details>
  );
}
