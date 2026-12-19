import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { localized } from '../i18n';
import { formatRelativeTime } from '../lib/format';
import { useRuntime } from '../profile/RuntimeContext';
import { outbox, type OutboxItem } from '../sync/outbox';
import { useOutbox } from '../sync/useOutbox';

/** What the badge in the top bar stands for: everything still waiting on this phone, and everything the server refused. */
export function SyncPanel({ online, onClose }: { online: boolean; onClose: () => void }) {
  const { t, i18n } = useTranslation();
  const { pois } = useRuntime();
  const items = useOutbox();
  const ref = useRef<HTMLElement>(null);

  useEffect(() => {
    ref.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    const onPress = (e: PointerEvent) => {
      const el = e.target as Element;
      // The badge opens and closes the panel itself.
      if (!ref.current?.contains(el) && !el.closest('.badge-sync')) onClose();
    };
    document.addEventListener('keydown', onKey);
    document.addEventListener('pointerdown', onPress);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('pointerdown', onPress);
    };
  }, [onClose]);

  const reason = (code: string | undefined) => t([`sync.error.${code?.startsWith('server_') ? 'server' : code}`, 'sync.error.refused']);
  const stateOf = (i: OutboxItem) => {
    if (i.state === 'failed') return t('sync.notAccepted', { reason: reason(i.lastError) });
    if (i.lastError === 'dev_password') return t('sync.onHold', { reason: reason(i.lastError) });
    if (!online) return t('sync.waiting');
    const p = outbox.progress(i.id);
    if (p) return t(outbox.isSlow(i) ? 'sync.photosSlow' : 'sync.photos', { done: p.done, total: p.total });
    return i.lastError ? t('sync.retrying', { reason: reason(i.lastError) }) : t('sync.sending');
  };
  /** The station or bin it is about, when there is one. */
  const about = (i: OutboxItem) => {
    const body = i.body as { poiId?: string; name?: { en: string; ar?: string } };
    const name = i.kind === 'community_poi' ? body.name : pois.find((p) => p.id === body.poiId)?.name;
    return name ? localized(name, i18n.language) : null;
  };

  const refused = items.filter((i) => i.state === 'failed');
  const waiting = items.filter((i) => i.state === 'pending');
  return (
    <section className="sync-panel" ref={ref} tabIndex={-1} role="dialog" aria-labelledby="sync-title">
      <header className="sheet-head">
        <h2 id="sync-title">{t('sync.title')}</h2>
        <button className="icon-btn" onClick={onClose} aria-label={t('common.close')}>
          ×
        </button>
      </header>
      <ul className="sync-list">
        {[...refused, ...waiting].map((i) => (
          <li key={i.id}>
            <span className={`sync-dot ${i.state === 'failed' ? 'sync-dot-failed' : ''}`} aria-hidden="true" />
            <div className="sync-text">
              <strong>
                {t(`sync.kind.${i.kind}`)}
                {about(i) && <span className="muted"> · {about(i)}</span>}
              </strong>
              <span className={i.state === 'failed' ? 'sync-refused small' : 'muted small'}>{stateOf(i)}</span>
              <span className="muted small">{formatRelativeTime(i.createdAt, i18n.language)}</span>
            </div>
            {i.state === 'failed' && (
              <div className="sync-actions">
                <button className="btn small" onClick={() => void outbox.retry(i.id)}>
                  {t('common.retry')}
                </button>
                <button className="btn small ghost" onClick={() => void outbox.discard(i.id)}>
                  {t('sync.remove')}
                </button>
              </div>
            )}
          </li>
        ))}
      </ul>
      {(refused.length > 1 || (waiting.length > 0 && online)) && (
        <div className="row">
          {refused.length > 1 && (
            <button className="btn small ghost" onClick={() => void Promise.all(refused.map((i) => outbox.discard(i.id)))}>
              {t('sync.removeAll')}
            </button>
          )}
          {waiting.length > 0 && online && (
            <button className="btn small primary" onClick={() => void outbox.sync()}>
              {t('sync.sendNow')}
            </button>
          )}
        </div>
      )}
    </section>
  );
}
