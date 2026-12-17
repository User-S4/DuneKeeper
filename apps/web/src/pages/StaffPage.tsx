import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSearchParams } from 'react-router';
import { pointInArea, type AdminArea, type AdminState, type LngLat } from '@app/shared';
import { ApiError, STAFF_TOKEN_KEY, adminApi, staffApi, type ReviewItem, type StaffStats } from '../api/client';
import { localized } from '../i18n';
import { readLocal, writeLocal } from '../lib/storage';
import { useRuntime } from '../profile/RuntimeContext';
import { AreasTab, testAreaName } from '../staff/AreasTab';
import { CamelsTab } from '../staff/CamelsTab';
import { OverviewTab } from '../staff/OverviewTab';
import { PointsTab } from '../staff/PointsTab';
import { ReviewQueue } from '../staff/ReviewQueue';
import { RewardsTab } from '../staff/RewardsTab';
import { SettingsTab } from '../staff/SettingsTab';

const TABS = ['overview', 'review', 'points', 'camels', 'rewards', 'areas', 'settings'] as const;
type Tab = (typeof TABS)[number];
/** Links made for the earlier dashboard. */
const OLD_TABS: Record<string, Tab> = { lab: 'settings', redeem: 'rewards', codes: 'points' };
/** These look at one area at a time; areas and settings cover all of them. */
const PER_AREA = new Set<Tab>(['overview', 'review', 'points', 'camels', 'rewards']);
const AREA_KEY = 'staff-area';

/** The area to open with: the link's, the last one used, the one the device is in, else the first that is on. */
function startArea(areas: AdminArea[], linked: string | null, at: LngLat | null): string | null {
  const has = (id: string | null | undefined) => (id && areas.some((a) => a.id === id) ? id : null);
  return has(linked) ?? has(readLocal(AREA_KEY)) ?? areas.find((a) => a.source === 'admin' && a.active && at && pointInArea(at, a.boundary))?.id ?? areas.find((a) => a.source === 'admin' && a.active)?.id ?? areas.find((a) => a.toReview > 0)?.id ?? areas.find((a) => a.source === 'test')?.id ?? areas[0]?.id ?? null;
}

export function StaffPage() {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  const { fix } = useRuntime();
  const me = fix?.position ?? null;
  const [params, setParams] = useSearchParams();
  const asked = params.get('tab') ?? '';
  const tab: Tab = OLD_TABS[asked] ?? ((TABS as readonly string[]).includes(asked) ? (asked as Tab) : 'overview');

  const [auth, setAuth] = useState<'checking' | 'ok' | 'need_token' | 'disabled' | 'offline'>('checking');
  const [tokenInput, setTokenInput] = useState('');
  const [tokenWrong, setTokenWrong] = useState(false);
  const [state, setState] = useState<AdminState | null>(null);
  const [areaId, setAreaId] = useState<string | null>(null);
  const [stats, setStats] = useState<StaffStats | null>(null);
  const [review, setReview] = useState<ReviewItem[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const fail = useCallback((e: unknown) => setError(e instanceof ApiError ? e.code : 'offline'), []);

  const checkAuth = useCallback((tried: boolean) => {
    setAuth('checking');
    staffApi
      .authCheck()
      .then(() => setAuth('ok'))
      .catch((e) => {
        if (!(e instanceof ApiError)) return setAuth('offline');
        setTokenWrong(tried && e.status === 401);
        setAuth(e.status === 503 ? 'disabled' : 'need_token');
      });
  }, []);
  useEffect(() => checkAuth(false), [checkAuth]);

  const reload = useCallback(async () => setState(await adminApi.state()), []);
  useEffect(() => {
    if (auth === 'ok') reload().catch(fail);
  }, [auth, reload, fail]);

  // Pick an area once the list is there, and again if the current one is gone.
  useEffect(() => {
    if (!state || (areaId && state.areas.some((a) => a.id === areaId))) return;
    setAreaId(startArea(state.areas, params.get('region'), me));
    // Only the list decides; moving around must not switch the area under someone's hands.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state, areaId]);

  // Answers can arrive out of order when switching quickly: only the latest request counts.
  const request = useRef(0);
  const load = useCallback(() => {
    const mine = ++request.current;
    const current = () => mine === request.current;
    const failed = (e: unknown) => current() && fail(e);
    setError(null);
    if (!areaId) return;
    if (tab === 'overview') staffApi.stats(areaId).then((r) => current() && setStats(r)).catch(failed);
    if (tab === 'review') staffApi.review(areaId).then((r) => current() && setReview(r.items)).catch(failed);
  }, [areaId, tab, fail]);
  useEffect(() => {
    setStats(null);
    setReview(null);
    load();
  }, [load]);

  if (auth === 'checking') return <div className="page muted">{t('status.loading')}</div>;
  if (auth === 'disabled' || auth === 'offline')
    return (
      <div className="page">
        <h1>{t('staff.title')}</h1>
        <p className="banner">{t(auth === 'offline' ? 'admin.error.offline' : 'staff.disabled')}</p>
        {auth === 'offline' && (
          <button className="btn" onClick={() => checkAuth(false)}>
            {t('common.retry')}
          </button>
        )}
      </div>
    );
  if (auth === 'need_token')
    return (
      <div className="page sign-in">
        <h1>{t('staff.title')}</h1>
        <form
          className="inline-form"
          onSubmit={(e) => {
            e.preventDefault();
            writeLocal(STAFF_TOKEN_KEY, tokenInput.trim());
            setTokenInput('');
            checkAuth(true);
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
        {tokenWrong && <p className="banner banner-error rounded">{t('admin.wrongToken')}</p>}
      </div>
    );

  const open = (x: Tab) => setParams(x === 'overview' ? {} : { tab: x });
  const pick = (id: string) => {
    writeLocal(AREA_KEY, id);
    setAreaId(id);
  };
  const label = (a: AdminArea) => {
    const name = a.source === 'test' ? testAreaName(t, a) : localized(a.name, lang);
    return `${name}${a.source === 'admin' && !a.active ? ` (${t('admin.points.off')})` : ''}${a.toReview ? ` · ${t('admin.toReview', { n: a.toReview })}` : ''}`;
  };
  const area = state?.areas.find((a) => a.id === areaId) ?? null;
  const waiting = state?.areas.reduce((n, a) => n + a.toReview, 0) ?? 0;
  const section = state && { state, area, me, reload };

  return (
    <div className="staff">
      <nav className="staff-nav no-print" aria-label={t('staff.title')}>
        {TABS.map((x) => (
          <button key={x} aria-current={tab === x ? 'page' : undefined} onClick={() => open(x)}>
            {t(`admin.tab.${x}`)}
            {x === 'review' && waiting > 0 && <span className="count">{waiting}</span>}
          </button>
        ))}
      </nav>
      <div className="page staff-main">
        <h1 className="visually-hidden">{t('staff.title')}</h1>
        {state && !state.canEdit && <p className="banner">{t('admin.error.admin_needs_token')}</p>}
        {error && <p className="banner banner-error rounded">{t('staff.loadError', { error })}</p>}
        {state && PER_AREA.has(tab) && state.areas.length > 0 && (
          <label className="field inline area-pick no-print">
            <span>{t('admin.area')}</span>
            <select value={areaId ?? ''} onChange={(e) => pick(e.target.value)}>
              {(['admin', 'test', 'built_in'] as const).map((source) => {
                const list = state.areas.filter((a) => a.source === source);
                return (
                  list.length > 0 && (
                    <optgroup key={source} label={t(`admin.areaGroup.${source}`)}>
                      {list.map((a) => (
                        <option key={a.id} value={a.id}>
                          {label(a)}
                        </option>
                      ))}
                    </optgroup>
                  )
                );
              })}
            </select>
          </label>
        )}
        {state && area?.source === 'test' && PER_AREA.has(tab) && (
          <section className="card no-print">
            <p>{t('admin.testAreaNote')}</p>
            <button className="btn small primary" disabled={!state.canEdit} onClick={() => setParams({ tab: 'areas', from: area.id })}>
              {t('admin.areas.nameIt')}
            </button>
          </section>
        )}
        {state && PER_AREA.has(tab) && state.areas.length === 0 && (
          <section className="card">
            <h2>{t('admin.start.title')}</h2>
            <p className="muted">{t('admin.start.text')}</p>
            <button className="btn primary" onClick={() => open('areas')}>
              {t('admin.start.button')}
            </button>
          </section>
        )}
        {!section && !error && <p className="muted">{t('status.loading')}</p>}

        {tab === 'overview' && stats && <OverviewTab stats={stats} />}
        {tab === 'review' && review && (
          <ReviewQueue
            items={review}
            onDecided={() => {
              load();
              reload().catch(fail);
            }}
          />
        )}
        {section && section.state.areas.length > 0 && tab === 'points' && <PointsTab {...section} />}
        {section && section.state.areas.length > 0 && tab === 'camels' && <CamelsTab {...section} />}
        {section && section.state.areas.length > 0 && tab === 'rewards' && <RewardsTab key={areaId} {...section} />}
        {section && tab === 'areas' && <AreasTab {...section} onSelect={pick} from={params.get('from')} onFromDone={() => params.has('from') && setParams({ tab: 'areas' }, { replace: true })} />}
        {section && tab === 'settings' && <SettingsTab {...section} openPhotoTest={asked === 'lab'} />}
      </div>
    </div>
  );
}
