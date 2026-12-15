import { useState } from 'react';
import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import type { Reward } from '@app/shared';
import { ApiError, api } from '../api/client';
import { useActivity } from '../activity/ActivityContext';
import { useDevSettings } from '../dev/settings';
import { localized } from '../i18n';
import { formatRelativeTime } from '../lib/format';
import { areaMessage, useRuntime } from '../profile/RuntimeContext';

function costText(t: TFunction, r: Reward): string {
  const parts: string[] = [];
  if (r.cost.bottlesSaved) parts.push(t('rewards.costBottles', { count: r.cost.bottlesSaved }));
  if (r.cost.cleanCampsites) parts.push(t('rewards.costCampsites', { count: r.cost.cleanCampsites }));
  return parts.join(' + ');
}

/** How far along someone is, e.g. "Bottles saved: 3 of 5". */
function progressText(t: TFunction, r: Reward, have: { bottlesSaved: number; cleanCampsites: number }): string {
  const parts: string[] = [];
  if (r.cost.bottlesSaved) parts.push(t('rewards.progress', { what: t('refill.bottlesSaved'), have: Math.min(have.bottlesSaved, r.cost.bottlesSaved), need: r.cost.bottlesSaved }));
  if (r.cost.cleanCampsites) parts.push(t('rewards.progress', { what: t('rewards.cleanCampsites'), have: Math.min(have.cleanCampsites, r.cost.cleanCampsites), need: r.cost.cleanCampsites }));
  return parts.join(' · ');
}

export function RewardsPage() {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  const { resolution } = useRuntime();
  const { summary, refreshSummary, pendingCount, notify } = useActivity();
  const { mode } = useDevSettings();
  const [claiming, setClaiming] = useState<string | null>(null);
  const region = resolution?.region;

  if (!region) {
    return (
      <div className="page">
        <h1>{t('rewards.title')}</h1>
        <p className="muted">{t(areaMessage(resolution))}</p>
      </div>
    );
  }

  // A temporary test area has only a badge for testers, which campers never get.
  const rewards = region.kind === 'adhoc' && mode !== 'dev' ? [] : region.rewards;
  const badges = rewards.filter((r) => r.kind === 'badge');
  const claimables = rewards.filter((r) => r.kind !== 'badge');
  const earned = new Set(summary?.badges.map((b) => b.rewardId));
  const balance = summary?.balance;

  async function claim(rewardId: string) {
    if (!region) return;
    setClaiming(rewardId);
    try {
      await api.claim(region.id, rewardId);
      notify({ tone: 'ok', key: 'rewards.claimed' });
      refreshSummary();
    } catch (err) {
      notify({ tone: 'error', key: err instanceof ApiError ? `rewards.error.${err.code}` : 'rewards.error.offline' });
    } finally {
      setClaiming(null);
    }
  }

  return (
    <div className="page">
      <h1>{t('rewards.title')}</h1>
      {summary && !summary.rewardsAreReal && <p className="banner">{t(mode === 'dev' ? 'rewards.testDev' : 'rewards.testOnly')}</p>}

      <div className="stat-row">
        <div className="stat">
          <span className="stat-value">{summary?.bottlesSaved ?? '–'}</span>
          <span className="stat-label">{t('refill.bottlesSaved')}</span>
        </div>
        <div className="stat">
          <span className="stat-value">{summary?.cleanCampsites ?? '–'}</span>
          <span className="stat-label">{t('rewards.cleanCampsites')}</span>
        </div>
      </div>
      {pendingCount > 0 && <p className="muted">{t('rewards.pendingSync', { count: pendingCount })}</p>}

      {badges.length > 0 && (
        <section className="card">
          <h2>{t('rewards.badges')}</h2>
          <ul className="badges">
            {badges.map((b) => (
              <li key={b.id} className={earned.has(b.id) ? 'earned' : 'locked'}>
                <span className="badge-icon" aria-hidden>
                  {earned.has(b.id) ? '★' : '☆'}
                </span>
                <span>{localized(b.title, lang)}</span>
                {!earned.has(b.id) && <span className="muted small">{costText(t, b)}</span>}
              </li>
            ))}
          </ul>
        </section>
      )}

      {claimables.length > 0 && (
        <section className="card">
          <h2>{t('rewards.available')}</h2>
          <ul className="list rewards-list">
            {claimables.map((r) => {
              // A once-only reward looks at the totals; the others are paid from what is left.
              const have = r.once ? summary : balance;
              const affordable = !!have && have.bottlesSaved >= r.cost.bottlesSaved && have.cleanCampsites >= r.cost.cleanCampsites;
              const done = !!r.once && !!summary?.claims.some((c) => c.rewardId === r.id && c.test === !summary.rewardsAreReal);
              return (
                <li key={r.id}>
                  <div>
                    <strong>{localized(r.title, lang)}</strong>
                    {r.description && <p className="muted small">{localized(r.description, lang)}</p>}
                    <p className="muted small">{costText(t, r)}</p>
                    {have && !affordable && !done && <p className="muted small">{progressText(t, r, have)}</p>}
                  </div>
                  <button className="btn small primary" disabled={!affordable || done || claiming !== null || !navigator.onLine} onClick={() => void claim(r.id)}>
                    {t(done ? 'rewards.claimedOnce' : 'rewards.claim')}
                  </button>
                </li>
              );
            })}
          </ul>
          {!navigator.onLine && <p className="muted small">{t('rewards.needsSignal')}</p>}
        </section>
      )}

      {summary && summary.claims.length > 0 && (
        <section className="card">
          <h2>{t('rewards.myCodes')}</h2>
          <ul className="list codes">
            {summary.claims.map((c) => (
              <li key={c.id} className={c.redeemedAt ? 'redeemed' : ''}>
                <div>
                  <strong>{localized(c.title, lang)}</strong>
                  <p className="muted small">
                    {c.redeemedAt ? t('rewards.redeemedAt', { time: formatRelativeTime(c.redeemedAt, lang) }) : t('rewards.showCode')}
                    {c.test && ` · ${t('rewards.test')}`}
                  </p>
                </div>
                <code className="code" dir="ltr">
                  {c.code.slice(0, 4)} {c.code.slice(4)}
                </code>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
