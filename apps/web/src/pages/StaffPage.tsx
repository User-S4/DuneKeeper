import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSearchParams } from 'react-router';
import { ApiError, STAFF_TOKEN_KEY, staffApi, type CommunityPoiRow, type RedeemResult, type ReviewItem, type StaffStats } from '../api/client';
import { localized } from '../i18n';
import { writeLocal } from '../lib/storage';
import { useRuntime } from '../profile/RuntimeContext';
import { DailyColumns } from '../staff/DailyColumns';
import { HotspotMap } from '../staff/HotspotMap';
import { PhotoTest } from '../staff/PhotoTest';
import { ReviewQueue } from '../staff/ReviewQueue';
import { StationCodes } from '../staff/StationCodes';

type Tab = 'overview' | 'review' | 'lab' | 'redeem' | 'codes' | 'points';
const TABS: Tab[] = ['overview', 'review', 'lab', 'redeem', 'codes', 'points'];

export function StaffPage() {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  const { resolution } = useRuntime();
  const [params] = useSearchParams();
  const regionId = params.get('region') ?? resolution?.region?.id ?? null;

  const [auth, setAuth] = useState<'checking' | 'ok' | 'need_token' | 'disabled'>('checking');
  const [tokenInput, setTokenInput] = useState('');
  const [tab, setTab] = useState<Tab>(() => (TABS as string[]).includes(params.get('tab') ?? '') ? (params.get('tab') as Tab) : 'overview');
  const [stats, setStats] = useState<StaffStats | null>(null);
  const [review, setReview] = useState<ReviewItem[]>([]);
  const [codes, setCodes] = useState<Awaited<ReturnType<typeof staffApi.stationCodes>>['items']>([]);
  const [points, setPoints] = useState<CommunityPoiRow[]>([]);
  const [error, setError] = useState<string | null>(null);

  const checkAuth = useCallback(() => {
    staffApi
      .authCheck()
      .then(() => setAuth('ok'))
      .catch((e) => setAuth(e instanceof ApiError && e.status === 503 ? 'disabled' : 'need_token'));
  }, []);
  useEffect(checkAuth, [checkAuth]);

  const load = useCallback(() => {
    if (auth !== 'ok' || !regionId) return;
    setError(null);
    const fail = (e: unknown) => setError(e instanceof ApiError ? e.code : 'offline');
    if (tab === 'overview') staffApi.stats(regionId).then(setStats).catch(fail);
    if (tab === 'review') staffApi.review(regionId).then((r) => setReview(r.items)).catch(fail);
    if (tab === 'codes') staffApi.stationCodes(regionId).then((r) => setCodes(r.items)).catch(fail);
    if (tab === 'points') staffApi.communityPois(regionId).then((r) => setPoints(r.items)).catch(fail);
  }, [auth, regionId, tab]);
  useEffect(load, [load]);

  if (auth === 'checking') return <div className="page muted">{t('status.loading')}</div>;
  if (auth === 'disabled')
    return (
      <div className="page">
        <h1>{t('staff.title')}</h1>
        <p className="banner">{t('staff.disabled')}</p>
      </div>
    );
  if (auth === 'need_token')
    return (
      <div className="page">
        <h1>{t('staff.title')}</h1>
        <form
          className="inline-form"
          onSubmit={(e) => {
            e.preventDefault();
            writeLocal(STAFF_TOKEN_KEY, tokenInput.trim());
            setTokenInput('');
            checkAuth();
          }}
        >
          <label className="field grow">
            <span>{t('staff.token')}</span>
            <input type="password" autoComplete="off" value={tokenInput} onChange={(e) => setTokenInput(e.target.value)} />
          </label>
          <button className="btn primary" type="submit" disabled={tokenInput.trim().length < 12}>
            {t('staff.signIn')}
          </button>
        </form>
      </div>
    );

  if (!regionId) {
    return (
      <div className="page">
        <h1>{t('staff.title')}</h1>
        <p className="muted">{t('status.outsideArea')}</p>
      </div>
    );
  }

  return (
    <div className="page staff">
      <h1>{t('staff.title')}</h1>
      <nav className="seg wrap staff-tabs no-print" aria-label={t('staff.title')}>
        {TABS.map((x) => (
          <button key={x} aria-pressed={tab === x} onClick={() => setTab(x)}>
            {t(`staff.tab.${x}`)}
          </button>
        ))}
      </nav>
      {error && <p className="banner banner-error">{t('staff.loadError', { error })}</p>}

      {tab === 'lab' && <PhotoTest />}

      {tab === 'overview' && stats && (
        <>
          <p className="muted">{localized(stats.region.name, lang)}</p>
          <div className="tiles">
            <Tile label={t('staff.kpi.bottles')} value={stats.totals.bottlesSaved} lang={lang} />
            <Tile label={t('staff.kpi.verified')} value={stats.totals.verifiedCampsites} lang={lang} />
            <Tile label={t('staff.kpi.cleanup')} value={stats.totals.submissions.needs_cleanup ?? 0} lang={lang} />
            <Tile label={t('staff.kpi.review')} value={stats.totals.submissions.needs_review ?? 0} lang={lang} />
            <Tile label={t('staff.kpi.litter')} value={stats.totals.litterItemsFound} lang={lang} />
            <Tile label={t('staff.kpi.reports')} value={stats.totals.reports} lang={lang} />
            <Tile label={t('staff.kpi.checkins')} value={stats.totals.checkins} lang={lang} />
            <Tile label={t('staff.kpi.redeemed')} value={stats.totals.claimsRedeemed} sub={`/ ${stats.totals.claims.toLocaleString(lang)}`} lang={lang} />
          </div>

          <div className="viz-grid-2">
            <DailyColumns
              title={t('staff.chart.bottles')}
              rows={stats.daily}
              series={[{ key: 'bottlesSaved', label: t('staff.kpi.bottles'), color: 'var(--series-1)' }]}
              lang={lang}
              tableLabel={t('staff.showTable')}
            />
            <DailyColumns
              title={t('staff.chart.scans')}
              rows={stats.daily}
              series={[
                { key: 'verified', label: t('staff.kpi.verified'), color: 'var(--series-1)' },
                { key: 'needsCleanup', label: t('staff.kpi.cleanup'), color: 'var(--series-2)' },
              ]}
              lang={lang}
              tableLabel={t('staff.showTable')}
            />
          </div>

          <section className="card">
            <h2>{t('staff.hotspots')}</h2>
            <p className="muted small">{t('staff.hotspotsHint', { count: stats.hotspots.length })}</p>
            <HotspotMap stats={stats} label={t('staff.hotspots')} />
          </section>

          <section className="card">
            <h2>{t('staff.stations')}</h2>
            <table className="table">
              <thead>
                <tr>
                  <th scope="col">{t('staff.station')}</th>
                  <th scope="col">{t('staff.status')}</th>
                </tr>
              </thead>
              <tbody>
                {stats.stations.map((p) => {
                  const r = p.latestReport;
                  const parts = [
                    r?.water && t(`poi.water.${r.water}`),
                    r?.temperature && t(`poi.temperature.${r.temperature}`),
                    r?.queue && t(`poi.queue.${r.queue}`),
                    r?.binFill && t(`poi.binFill.${r.binFill}`),
                  ].filter(Boolean);
                  return (
                    <tr key={p.id}>
                      <td>
                        {localized(p.name, lang)} <span className="muted small">({t(`layers.${p.type}`)})</span>
                      </td>
                      <td>{parts.length ? parts.join(' · ') : <span className="muted">{t('poi.noReport')}</span>}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </section>
        </>
      )}

      {tab === 'review' && <ReviewQueue items={review} onDecided={load} />}
      {tab === 'redeem' && <RedeemForm regionId={regionId} />}
      {tab === 'codes' && <StationCodes items={codes} />}
      {tab === 'points' && <PointsList items={points} onChange={load} />}
    </div>
  );
}

function Tile({ label, value, sub, lang }: { label: string; value: number; sub?: string; lang: string }) {
  return (
    <div className="tile">
      <span className="tile-value">
        {value.toLocaleString(lang)}
        {sub && <span className="tile-sub"> {sub}</span>}
      </span>
      <span className="tile-label">{label}</span>
    </div>
  );
}

function RedeemForm({ regionId }: { regionId: string }) {
  const { t, i18n } = useTranslation();
  const [code, setCode] = useState('');
  const [result, setResult] = useState<{ ok: boolean; message: string; detail?: RedeemResult } | null>(null);

  async function redeem() {
    try {
      const r = await staffApi.redeem(regionId, code.replace(/\s+/g, ''));
      setResult({ ok: true, message: t('staff.redeemOk', { title: localized(r.title, i18n.language) }), detail: r });
      setCode('');
    } catch (e) {
      const codeErr = e instanceof ApiError ? e.code : 'offline';
      setResult({ ok: false, message: t(`staff.redeemError.${codeErr}`, { defaultValue: codeErr }) });
    }
  }

  return (
    <section className="card">
      <h2>{t('staff.redeemTitle')}</h2>
      <form
        className="inline-form"
        onSubmit={(e) => {
          e.preventDefault();
          void redeem();
        }}
      >
        <label className="field grow">
          <span>{t('staff.code')}</span>
          <input value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} autoCapitalize="characters" autoComplete="off" dir="ltr" />
        </label>
        <button className="btn primary" type="submit" disabled={code.replace(/\s+/g, '').length < 4}>
          {t('staff.redeem')}
        </button>
      </form>
      {result && (
        <p className={result.ok ? 'banner banner-ok' : 'banner banner-error'} role="status">
          {result.message}
          {result.detail?.test && ` · ${t('rewards.test')}`}
        </p>
      )}
    </section>
  );
}

function PointsList({ items, onChange }: { items: CommunityPoiRow[]; onChange: () => void }) {
  const { t, i18n } = useTranslation();
  if (items.length === 0) return <p className="muted">{t('staff.noPoints')}</p>;
  return (
    <ul className="list card">
      {items.map((p) => (
        <li key={p.id} className={p.hidden ? 'hidden-row' : ''}>
          <div>
            <strong>{p.name}</strong>
            <p className="muted small">
              {t(`layers.${p.type}`)} · <span dir="ltr">{p.lat.toFixed(5)}, {p.lng.toFixed(5)}</span> ·{' '}
              {new Intl.DateTimeFormat(i18n.language, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(p.createdAt))}
            </p>
          </div>
          <button className="btn small" onClick={() => void staffApi.setPoiHidden(p.id, !p.hidden).then(onChange)}>
            {p.hidden ? t('staff.show') : t('staff.hide')}
          </button>
        </li>
      ))}
    </ul>
  );
}
