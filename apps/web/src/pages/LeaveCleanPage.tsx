import { useEffect, useMemo, useRef, useState } from 'react';
import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import { SIM_SCENARIOS, haversineMeters, type SimScenario, type SubmissionSummary } from '@app/shared';
import { paths } from '../api/client';
import { useActivity } from '../activity/ActivityContext';
import { useCampsiteCapture, type SimSweep } from '../capture/useCampsiteCapture';
import { CoverageRing } from '../components/CoverageRing';
import { formatDistance, formatRelativeTime } from '../lib/format';
import { useRuntime } from '../profile/RuntimeContext';
import { outbox } from '../sync/outbox';
import { useOutbox } from '../sync/useOutbox';
import type { Fix } from '../location/sources';

const SIM_SWEEPS: SimSweep[] = ['full', 'narrow', 'none'];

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
    fixRef.current = fix;
  }, [fix]);

  const [scenario, setScenario] = useState<SimScenario>('clean');
  const [sweep, setSweep] = useState<SimSweep>('full');
  const capture = useCampsiteCapture({
    mode: simulatedCamera ? 'simulated' : 'device',
    fixRef,
    maxDurationSec: profile?.verification.maxCaptureDurationSec ?? 90,
    sim: simulatedCamera ? { scenario, sweep } : undefined,
  });

  const pendingSubmissions = items.filter((i) => i.kind === 'submission');
  const latest: SubmissionSummary | undefined = summary?.submissions[0];
  const minFrames = profile?.verification.minFrames ?? 4;
  const minStay = profile?.verification.minCheckinAgeMinutes ?? 0;
  const stayMinutes = checkin ? Math.floor((Date.now() - new Date(checkin.checkedInAt).getTime()) / 60_000) : 0;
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
        frames: capture.frames.map(({ previewUrl: _p, bytes: _b, ...f }) => f),
      });
      if (!navigator.onLine) notify({ tone: 'ok', key: 'clean.queuedOffline' });
      capture.reset();
    } finally {
      setSubmitting(false);
    }
  }

  const statusBlock = useMemo(() => {
    if (pendingSubmissions.length > 0) {
      const failed = pendingSubmissions.find((p) => p.state === 'failed');
      return (
        <section className="card">
          <h2>{t('clean.statusTitle')}</h2>
          <p>{failed ? t('clean.uploadFailed', { error: failed.lastError ?? '' }) : t('clean.waitingUpload')}</p>
          {failed && (
            <div className="row">
              <button className="btn small" onClick={() => void outbox.retry(failed.id)}>
                {t('common.retry')}
              </button>
              <button className="btn small ghost" onClick={() => void outbox.discard(failed.id)}>
                {t('common.discard')}
              </button>
            </div>
          )}
        </section>
      );
    }
    if (!latest) return null;
    return (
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
    );
  }, [pendingSubmissions, latest, t, lang]);

  if (!regionId || !profile) {
    return (
      <div className="page">
        <h1>{t('clean.title')}</h1>
        <p className="muted">{t('status.outsideArea')}</p>
      </div>
    );
  }

  const capturing = capture.state === 'starting' || capture.state === 'capturing';

  return (
    <div className="page">
      <h1>{t('clean.title')}</h1>
      <p className="muted">{t('clean.intro')}</p>

      {/* Step 1: arrival check-in */}
      {!checkin ? (
        <section className="card">
          <h2>{t('clean.checkinTitle')}</h2>
          <p>{t('clean.checkinHint')}</p>
          <button
            className="btn primary big"
            disabled={!fix}
            onClick={() => fix && void checkIn(fix.position, fix.accuracy).then(() => notify({ tone: 'ok', key: 'clean.checkedIn' }))}
          >
            {fix ? t('clean.checkinButton') : t('status.locating')}
          </button>
        </section>
      ) : (
        <section className="card">
          <h2>{t('clean.checkedInTitle')}</h2>
          <p className="muted">
            {t('clean.checkedInAt', { time: formatRelativeTime(checkin.checkedInAt, lang) })}
            {distance !== null && ` · ${t('clean.fromCheckin', { distance: formatDistance(distance, lang) })}`}
          </p>
          {stayMinutes < minStay && <p className="banner">{t('clean.minStay', { minutes: minStay - stayMinutes })}</p>}
          {tooFar && <p className="banner">{t('clean.tooFar')}</p>}
        </section>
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
                <div className="seg">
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
            <div className="viewfinder">
              {simulatedCamera ? <canvas ref={capture.canvasRef} width={960} height={540} /> : <video ref={capture.videoRef} playsInline muted />}
              <div className="capture-overlay">
                <CoverageRing covered={capture.covered} heading={capture.heading} />
              </div>
            </div>
            <p className="capture-hint">
              {capture.compass === 'no' ? t('clean.noCompass') : t('clean.turnSlowly')} · {t('clean.framesTaken', { n: capture.frames.length })}
            </p>
            <div className="row">
              <button className="btn ghost" onClick={capture.reset}>
                {t('common.cancel')}
              </button>
              <button className="btn primary" disabled={capture.frames.length < minFrames} onClick={capture.finish}>
                {t('clean.finish')}
              </button>
            </div>
          </div>

          {capture.state === 'idle' && (
            <>
              <p>{t('clean.scanHint')}</p>
              <button className="btn primary big" onClick={() => void capture.start()}>
                {t('clean.startScan')}
              </button>
              <p className="muted small">{t('clean.privacy')}</p>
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
              <div className="thumbs">
                {capture.frames.map((f, i) => (
                  <figure key={i}>
                    <img src={f.previewUrl} alt={t('clean.frameAlt', { n: i + 1 })} />
                    <figcaption dir="ltr">{f.heading === null ? '–' : `${Math.round(f.heading)}°`}</figcaption>
                  </figure>
                ))}
              </div>
              {capture.frames.length < minFrames && <p className="banner">{t('clean.tooFewFrames', { n: minFrames })}</p>}
              <div className="row">
                <button className="btn ghost" onClick={capture.reset}>
                  {t('clean.retake')}
                </button>
                <button className="btn primary" disabled={submitting || (!profile.debugPanel && capture.frames.length < minFrames)} onClick={() => void submit()}>
                  {t('clean.submit')}
                </button>
              </div>
            </>
          )}
        </section>
      )}
    </div>
  );
}
