import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import { DEFAULT_GUIDED_SCAN, GOOD_FIX_ACCURACY_M, SIM_SCENARIOS, START_ANCHORS, haversineMeters, type SimScenario, type StartAnchor, type SubmissionSummary } from '@app/shared';
import { paths } from '../api/client';
import { useActivity } from '../activity/ActivityContext';
import { SIM_CANVAS, SIM_SWEEPS, useCampsiteCapture, type SimSweep } from '../capture/useCampsiteCapture';
import { ScanGuide } from '../components/ScanGuide';
import { ScanReadout } from '../components/ScanReadout';
import { WeakGpsNotice } from '../components/WeakGpsNotice';
import { formatDistance, formatRelativeTime } from '../lib/format';
import { areaMessage, useRuntime } from '../profile/RuntimeContext';
import { devSettings, useDevSettings } from '../dev/settings';
import { usePrivacyCheck } from '../privacy/usePrivacyCheck';
import { preloadBlur } from '../privacy/blur';
import { outbox } from '../sync/outbox';
import { useOutbox } from '../sync/useOutbox';
import type { Fix } from '../location/sources';

/** Recorded for a check-in at the last known position: imprecise, so staff judge the distance rather than a rule. */
const OLD_FIX_ACCURACY_M = 200;

export function reasonText(t: TFunction, reason: string): string {
  if (reason.startsWith('check:')) return t(`reasons.check.${reason.slice(6)}`);
  if (reason.startsWith('staff:')) return t(`reasons.staff.${reason.slice(6)}`);
  return t(`reasons.${reason}`);
}

export function LeaveCleanPage() {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  const { config, fix, resolution } = useRuntime();
  const { checkin, checkIn, summary, notify, refreshSummary } = useActivity();
  const items = useOutbox();
  const regionId = resolution?.region?.id ?? null;
  const region = resolution?.region ?? null;
  const profile = config?.profile;
  const simulatedCamera = profile?.camera === 'simulated';

  const fixRef = useRef<Fix | null>(fix);
  useEffect(() => {
    // Scan photos carry only a current position; without one, staff check the scan.
    fixRef.current = fix?.old ? null : fix;
  }, [fix]);

  // Fetch the face-blur runtime while there is signal, so it is cached before the scan is uploaded.
  useEffect(() => {
    if (navigator.onLine) void preloadBlur();
  }, []);

  const [scenario, setScenario] = useState<SimScenario>('clean');
  const [sweep, setSweep] = useState<SimSweep>('steady');
  const [anchor, setAnchor] = useState<StartAnchor>('none');
  const guided = profile?.guidedScan ?? DEFAULT_GUIDED_SCAN;
  const capture = useCampsiteCapture({
    mode: simulatedCamera ? 'simulated' : 'device',
    fixRef,
    settings: guided,
    maxDurationSec: profile?.verification.maxCaptureDurationSec ?? 90,
    sim: simulatedCamera ? { scenario, sweep } : undefined,
  });

  // People in the photos are blurred on the phone as soon as the scan ends (dev mode can switch it off).
  const dev = useDevSettings();
  const blurEnabled = !(config?.devAllowed && dev.mode === 'dev' && dev.blurPeople === false);
  const privacy = usePrivacyCheck(capture.frames, capture.state === 'review', blurEnabled);
  const reviewFrames = privacy.status === 'done' ? privacy.frames : capture.frames;
  const peopleFound = privacy.status === 'done' && privacy.peopleFrames > 0;

  const pendingSubmissions = items.filter((i) => i.kind === 'submission');
  const latest: SubmissionSummary | undefined = summary?.submissions[0];
  const minFrames = capture.captureMode === 'timed' || capture.captureMode === null ? (profile?.verification.minFrames ?? 4) : guided.minFrames;
  const minStay = profile?.verification.minCheckinAgeMinutes ?? 0;
  // The server refuses scans taken before the minimum stay is over, so the scan stays locked until then.
  const waitMs = checkin ? Math.max(0, new Date(checkin.checkedInAt).getTime() + minStay * 60_000 - Date.now()) : 0;
  const waitMinutes = Math.ceil(waitMs / 60_000);
  const [, setNow] = useState(0);
  useEffect(() => {
    if (!waitMs) return;
    const id = window.setTimeout(() => setNow(Date.now()), Math.min(waitMs + 50, 15_000));
    return () => window.clearTimeout(id);
  });
  const distance = checkin && fix ? haversineMeters(fix.position, checkin.location) : null;
  const tooFar = distance !== null && region ? distance > region.rules.campsiteGeofenceMeters : false;

  // Poll quickly while the server is still verifying the latest scan.
  const verifying = latest?.status === 'queued' || latest?.status === 'processing';
  useEffect(() => {
    if (!verifying) return;
    const id = window.setInterval(refreshSummary, 3000);
    return () => window.clearInterval(id);
  }, [verifying, refreshSummary]);

  const [submitting, setSubmitting] = useState(false);
  const [checkinAnyway, setCheckinAnyway] = useState(false);
  const weakFix = !!fix && (!!fix.old || fix.accuracy > GOOD_FIX_ACCURACY_M) && !checkinAnyway;
  async function submit() {
    if (!regionId || !checkin || !capture.startedAt) return;
    setSubmitting(true);
    try {
      await outbox.enqueue('submission', regionId, paths.submissions(regionId), {
        clientId: crypto.randomUUID(),
        checkinClientId: checkin.clientId,
        startedAt: capture.startedAt,
        finishedAt: capture.finishedAt ?? new Date().toISOString(),
        cameraSource: simulatedCamera ? 'simulated' : 'device',
        frames: reviewFrames.map(({ previewUrl: _p, bytes: _b, ...f }) => f),
        scan: capture.scanMeta(anchor),
        // The dev mode settings this scan was taken with (test servers only).
        dev: (config?.devAllowed && devSettings.get()) || undefined,
      });
      if (!navigator.onLine) notify({ tone: 'ok', key: 'clean.queuedOffline' });
      capture.reset();
    } finally {
      setSubmitting(false);
    }
  }

  const online = typeof navigator === 'undefined' ? true : navigator.onLine;
  const statusBlock = useMemo(() => {
    let pendingCard: ReactNode = null;
    if (pendingSubmissions.length > 0) {
      const failed = pendingSubmissions.find((p) => p.state === 'failed');
      const stalled = pendingSubmissions.find((p) => p.state === 'pending' && p.lastError);
      let message: string;
      if (failed) message = t('clean.uploadFailed', { error: failed.lastError ?? '' });
      else if (!online) message = t('clean.waitingUpload');
      else if (stalled) {
        const code = stalled.lastError?.startsWith('server_') ? 'server' : (stalled.lastError ?? 'unreachable');
        message = t('clean.retrying', { reason: t(`sync.error.${code}`, { defaultValue: t('sync.error.unreachable') }) });
      } else {
        const progress = outbox.progress(pendingSubmissions[0]!.id);
        if (pendingSubmissions.length > 1) message = t('clean.uploadingMany', { count: pendingSubmissions.length });
        else if (progress) message = t('clean.uploadingProgress', { done: progress.done, total: progress.total });
        else message = t('clean.uploading');
      }
      pendingCard = (
        <section className="card">
          <h2>{t('clean.statusTitle')}</h2>
          <p>{message}</p>
          {failed ? (
            <div className="row">
              <button className="btn small" onClick={() => void outbox.retry(failed.id)}>
                {t('common.retry')}
              </button>
              <button className="btn small ghost" onClick={() => void outbox.discard(failed.id)}>
                {t('common.discard')}
              </button>
            </div>
          ) : (
            stalled &&
            online && (
              <div className="row">
                <button className="btn small" onClick={() => void outbox.sync()}>
                  {t('clean.tryNow')}
                </button>
              </div>
            )
          )}
        </section>
      );
    }
    const earlier = summary?.submissions.slice(1, 6) ?? [];
    return (
      <>
        {pendingCard}
        {latest && (
          <section className={`card result result-${latest.status}`}>
            <h2>{t(`clean.status.${latest.status}`)}</h2>
            {latest.rating && <p className={`rating rating-${latest.rating}`}>{t(`clean.rating.${latest.rating}`)}</p>}
            {latest.litter.length > 0 && (
              <ul className="list">
                {latest.litter.map((l) => (
                  <li key={l.category}>
                    <span>{t(`litter.${l.category}`)}</span>
                    <strong>{l.count}</strong>
                  </li>
                ))}
              </ul>
            )}
            {latest.status !== 'verified' && latest.reasons.length > 0 && (
              <ul className="reasons">
                {latest.reasons.map((r) => (
                  <li key={r}>{reasonText(t, r)}</li>
                ))}
              </ul>
            )}
            <p className="muted">{formatRelativeTime(latest.receivedAt, lang)}</p>
          </section>
        )}
        {earlier.length > 0 && (
          <section className="card">
            <h2>{t('clean.history')}</h2>
            <ul className="list history">
              {earlier.map((s) => (
                <li key={s.id}>
                  <span>
                    <span className={`dot dot-${s.status}`} aria-hidden="true" />
                    {s.rating ? t(`clean.rating.${s.rating}`) : t(`clean.status.${s.status}`)}
                  </span>
                  <span className="muted">{formatRelativeTime(s.receivedAt, lang)}</span>
                </li>
              ))}
            </ul>
          </section>
        )}
      </>
    );
  }, [pendingSubmissions, latest, summary, online, t, lang]);

  if (!regionId || !profile) {
    return (
      <div className="page">
        <h1>{t('clean.title')}</h1>
        <p className="muted">{t(areaMessage(resolution))}</p>
      </div>
    );
  }

  const capturing = capture.state === 'starting' || capture.state === 'capturing';

  return (
    <div className="page">
      <h1>{t('clean.title')}</h1>
      <p className="muted">{t('clean.intro')}</p>
      {/* Real camera but no real model: results would not reflect the photos. */}
      {!simulatedCamera && config?.vision.provider === 'mock' && <p className="banner">{t('clean.mockVision')}</p>}

      {/* Step 1: arrival check-in */}
      {!checkin ? (
        <section className="card">
          <h2>{t('clean.checkinTitle')}</h2>
          <p>{t('clean.checkinHint')}</p>
          {fix && weakFix && <WeakGpsNotice fix={fix} onUseAnyway={() => setCheckinAnyway(true)} />}
          <button
            className="btn primary big"
            disabled={!fix || weakFix}
            onClick={() => fix && void checkIn(fix.position, fix.old ? Math.max(fix.accuracy, OLD_FIX_ACCURACY_M) : fix.accuracy).then(() => notify({ tone: 'ok', key: 'clean.checkedIn' }))}
          >
            {fix ? t('clean.checkinButton') : t('status.locating')}
          </button>
          {!fix && !navigator.onLine && <p className="muted small">{t('status.locatingOffline')}</p>}
        </section>
      ) : (
        <>
          {/* Stays for the whole visit, so it is a quiet status line rather than a card. */}
          <p className="checkin-line">
            <svg viewBox="0 0 20 20" width="20" height="20" aria-hidden="true">
              <circle cx="10" cy="10" r="10" fill="currentColor" />
              <path d="m5.8 10.3 2.8 2.8 5.6-6" fill="none" stroke="var(--bg)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
            <span>
              <strong>{t('clean.checkedInAt', { time: formatRelativeTime(checkin.checkedInAt, lang) })}</strong>
              {distance !== null && ` · ${t('clean.fromCheckin', { distance: formatDistance(distance, lang) })}`}
            </span>
          </p>
          {tooFar && <p className="banner">{t('clean.tooFar')}</p>}
        </>
      )}

      {statusBlock}

      {/* Step 2: departure scan */}
      {checkin && (
        <section className="card">
          <h2>{t('clean.scanTitle')}</h2>

          {simulatedCamera && capture.state === 'idle' && (
            <div className="sim-controls">
              <fieldset className="choice">
                <legend>{t('clean.simScenario')}</legend>
                <div className="seg wrap">
                  {SIM_SCENARIOS.map((s) => (
                    <button key={s} type="button" aria-pressed={scenario === s} onClick={() => setScenario(s)}>
                      {t(`clean.scenario.${s}`)}
                    </button>
                  ))}
                </div>
              </fieldset>
              <fieldset className="choice">
                <legend>{t('clean.simSweep')}</legend>
                <div className="seg wrap">
                  {SIM_SWEEPS.map((s) => (
                    <button key={s} type="button" aria-pressed={sweep === s} onClick={() => setSweep(s)}>
                      {t(`clean.sweep.${s}`)}
                    </button>
                  ))}
                </div>
              </fieldset>
            </div>
          )}

          <div className={`capture ${capturing ? '' : 'hidden'}`}>
            <div className="viewfinder portrait">
              {simulatedCamera ? <canvas ref={capture.canvasRef} width={SIM_CANVAS.width} height={SIM_CANVAS.height} /> : <video ref={capture.videoRef} playsInline muted />}
              {capture.status && capture.captureMode !== 'timed' && <ScanGuide status={capture.status} settings={guided} compassOnly={capture.captureMode === 'compass'} />}
            </div>
            <p className="capture-hint" aria-live="polite">
              {capture.state === 'starting' || !capture.captureMode
                ? t('clean.guide.starting')
                : capture.captureMode === 'timed'
                  ? `${t('clean.noCompass')} · ${t('clean.framesTaken', { n: capture.frames.length })}`
                  : t(`clean.guide.${capture.status?.hint ?? 'aim'}`)}
            </p>
            {capture.captureMode === 'compass' && <p className="muted small capture-note">{t('clean.guide.compassOnly')}</p>}
            <div className="row">
              <button className="btn ghost" onClick={capture.reset}>
                {t('common.cancel')}
              </button>
              {capture.captureMode === 'timed' && (
                <button className="btn primary" disabled={capture.frames.length < minFrames} onClick={capture.finish}>
                  {t('clean.finish')}
                </button>
              )}
            </div>
          </div>

          {profile.debugPanel && capture.status && (capturing || capture.state === 'failed') && (
            <ScanReadout status={capture.status} settings={guided} mode={capture.captureMode} source={capture.turnSource} />
          )}

          {capture.state === 'idle' && (
            <>
              <p>{t('clean.scanHint')}</p>
              <fieldset className="choice">
                <legend>{t('clean.anchor.title')}</legend>
                <div className="seg">
                  {START_ANCHORS.map((a) => (
                    <button key={a} type="button" aria-pressed={anchor === a} onClick={() => setAnchor(a)}>
                      {t(`clean.anchor.${a}`)}
                    </button>
                  ))}
                </div>
                <p className="muted small">{t(`clean.anchor.hint_${anchor}`)}</p>
              </fieldset>
              {waitMs > 0 && <p className="banner">{t('clean.minStay', { minutes: waitMinutes })}</p>}
              <button className="btn primary big" disabled={waitMs > 0} onClick={() => void capture.start()}>
                {t('clean.startScan')}
              </button>
              <p className="muted small">{t('clean.privacy')}</p>
            </>
          )}

          {capture.state === 'failed' && (
            <>
              <p className="banner banner-error" role="alert">
                {t(`clean.restart.${capture.failReason ?? 'stalled'}`, { seconds: guided.maxDurationSec })}
              </p>
              {capture.restarts >= 3 && <p className="muted small">{t('clean.restartTips')}</p>}
              <div className="row">
                <button className="btn ghost" onClick={capture.reset}>
                  {t('common.cancel')}
                </button>
                <button className="btn primary" onClick={() => void capture.start()}>
                  {t('clean.startAgain')}
                </button>
              </div>
            </>
          )}

          {capture.state === 'error' && (
            <>
              <p className="banner banner-error">{t(`scanner.${capture.error ?? 'unavailable'}`)}</p>
              <button className="btn" onClick={capture.reset}>
                {t('common.back')}
              </button>
            </>
          )}

          {capture.state === 'review' && (
            <>
              {privacy.status === 'checking' && <p className="banner">{t('clean.people.checking', { done: privacy.done, total: capture.frames.length })}</p>}
              {privacy.status === 'unavailable' && <p className="banner">{t('clean.people.later')}</p>}
              {privacy.status === 'done' && privacy.peopleFrames > 0 && (
                <div className="banner people-banner" role="status">
                  <strong>{t('clean.people.foundTitle')}</strong>
                  <p>{t('clean.people.found', { count: privacy.peopleFrames, total: capture.frames.length })}</p>
                </div>
              )}
              <div className="thumbs">
                {reviewFrames.map((f, i) => (
                  <figure key={i}>
                    <img src={f.previewUrl} alt={t('clean.frameAlt', { n: i + 1 })} />
                    <figcaption dir="ltr">{typeof f.turnDeg === 'number' ? `${Math.round(f.turnDeg)}°` : f.heading === null ? '–' : `${Math.round(f.heading)}°`}</figcaption>
                  </figure>
                ))}
              </div>
              {capture.frames.length < minFrames && <p className="banner">{t('clean.tooFewFrames', { n: minFrames })}</p>}
              <div className="row">
                <button className={peopleFound ? 'btn primary' : 'btn ghost'} onClick={capture.reset}>
                  {t(peopleFound ? 'clean.people.rescan' : 'clean.retake')}
                </button>
                <button
                  className={peopleFound ? 'btn' : 'btn primary'}
                  disabled={submitting || privacy.status === 'checking' || (!profile.debugPanel && capture.frames.length < minFrames)}
                  onClick={() => void submit()}
                >
                  {t(peopleFound ? 'clean.people.sendBlurred' : 'clean.submit')}
                </button>
              </div>
            </>
          )}
        </section>
      )}
    </div>
  );
}
