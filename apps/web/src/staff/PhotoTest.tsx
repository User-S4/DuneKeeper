import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { LAB_MAX_FRAMES, type LabProviderOption, type LabResult, type VisionProviderId } from '@app/shared';
import { ApiError, NetworkError, staffApi } from '../api/client';
import { frameFromImage, framesFromVideo, prepareErrorCode, type PreparedFrame } from '../capture/fromFiles';
import { reasonText } from '../components/ScanStatus';

const VIDEO_FRAME_OPTIONS = [4, 6, 8, 12];

/**
 * Staff tool: run real photos, or frames pulled from a video, through the vision model and the
 * live decision rules. The photos are judged together as one campsite, like the frames of a scan.
 */
export function PhotoTest() {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  const fileRef = useRef<HTMLInputElement>(null);

  const [providers, setProviders] = useState<LabProviderOption[]>([]);
  const [provider, setProvider] = useState<VisionProviderId | null>(null);
  const [frames, setFrames] = useState<PreparedFrame[]>([]);
  const [videoFrames, setVideoFrames] = useState(8);
  const [preparing, setPreparing] = useState<string | null>(null);
  const [problems, setProblems] = useState<string[]>([]);
  const [running, setRunning] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [result, setResult] = useState<LabResult | null>(null);
  const [resultFrames, setResultFrames] = useState<PreparedFrame[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);

  useEffect(() => {
    staffApi
      .labProviders()
      .then((r) => {
        setProviders(r.providers);
        setProvider(r.providers.find((p) => p.isDefault)?.id ?? r.providers[0]?.id ?? null);
      })
      .catch(() => setError('providers'));
  }, []);

  useEffect(() => {
    if (!running) return;
    const started = Date.now();
    setElapsed(0);
    const id = window.setInterval(() => setElapsed(Math.round((Date.now() - started) / 1000)), 1000);
    return () => window.clearInterval(id);
  }, [running]);

  async function addFiles(list: FileList | File[]) {
    const files = [...list];
    const issues: string[] = [];
    let added: PreparedFrame[] = [];
    for (const file of files) {
      try {
        if (file.type.startsWith('video/')) {
          setPreparing(t('lab.extracting', { name: file.name, done: 0, total: videoFrames }));
          added = added.concat(
            await framesFromVideo(file, videoFrames, (done) => setPreparing(t('lab.extracting', { name: file.name, done, total: videoFrames }))),
          );
        } else {
          setPreparing(t('lab.preparing', { name: file.name }));
          added.push(await frameFromImage(file));
        }
      } catch (err) {
        issues.push(t(`lab.error.${prepareErrorCode(err)}`, { name: file.name }));
      }
    }
    setPreparing(null);
    setFrames((prev) => {
      const next = [...prev, ...added];
      if (next.length > LAB_MAX_FRAMES) issues.push(t('lab.tooMany', { max: LAB_MAX_FRAMES }));
      return next.slice(0, LAB_MAX_FRAMES);
    });
    setProblems(issues);
  }

  async function run() {
    if (frames.length === 0) return;
    setRunning(true);
    setError(null);
    try {
      const r = await staffApi.labAnalyze({
        provider: provider ?? undefined,
        frames: frames.map((f) => ({ imageBase64: f.base64, mimeType: 'image/jpeg', label: f.label })),
      });
      setResult(r);
      setResultFrames(frames);
    } catch (err) {
      setError(err instanceof ApiError ? err.code : err instanceof NetworkError ? err.code : 'unreachable');
    } finally {
      setRunning(false);
    }
  }

  const current = providers.find((p) => p.id === provider);

  return (
    <div className="photo-test">
      <section className="card">
        <h2>{t('lab.title')}</h2>
        <p className="muted">{t('lab.intro')}</p>

        {providers.length > 0 && (
          <label className="field">
            <span>{t('lab.provider')}</span>
            <select value={provider ?? ''} onChange={(e) => setProvider(e.target.value as VisionProviderId)} disabled={running}>
              {providers.map((p) => (
                <option key={p.id} value={p.id}>
                  {t(`lab.providerName.${p.id}`)} · {p.model}
                  {p.isDefault ? ` (${t('lab.default')})` : ''}
                </option>
              ))}
            </select>
          </label>
        )}
        {current?.id === 'mock' && <p className="banner">{t('lab.mockWarning')}</p>}

        <div
          className={`dropzone ${dragging ? 'over' : ''}`}
          onDragOver={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragging(false);
            void addFiles(e.dataTransfer.files);
          }}
        >
          <p>{t('lab.drop')}</p>
          <button className="btn" type="button" onClick={() => fileRef.current?.click()} disabled={running || !!preparing}>
            {t('lab.choose')}
          </button>
          <input
            ref={fileRef}
            type="file"
            accept="image/*,video/*"
            multiple
            hidden
            onChange={(e) => {
              if (e.target.files) void addFiles(e.target.files);
              e.target.value = '';
            }}
          />
          <label className="field inline">
            <span>{t('lab.videoFrames')}</span>
            <select value={videoFrames} onChange={(e) => setVideoFrames(Number(e.target.value))}>
              {VIDEO_FRAME_OPTIONS.map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </select>
          </label>
        </div>

        {preparing && <p className="muted">{preparing}</p>}
        {problems.map((p) => (
          <p key={p} className="banner">
            {p}
          </p>
        ))}

        {frames.length > 0 && (
          <>
            <div className="thumbs">
              {frames.map((f) => (
                <figure key={f.id}>
                  <img src={f.previewUrl} alt={f.label} />
                  <figcaption title={f.label}>{f.label}</figcaption>
                  <button
                    className="thumb-remove"
                    type="button"
                    aria-label={t('lab.remove', { name: f.label })}
                    disabled={running}
                    onClick={() => setFrames((prev) => prev.filter((x) => x.id !== f.id))}
                  >
                    ×
                  </button>
                </figure>
              ))}
            </div>
            <p className="muted small">{t('lab.together')}</p>
            <div className="row">
              <button className="btn ghost" type="button" disabled={running} onClick={() => setFrames([])}>
                {t('lab.clear')}
              </button>
              <button className="btn primary" type="button" disabled={running || !!preparing || !provider} onClick={() => void run()}>
                {running ? t('lab.running', { seconds: elapsed }) : t('lab.analyse', { count: frames.length })}
              </button>
            </div>
          </>
        )}
        {error && <p className="banner banner-error">{t('lab.failed', { error })}</p>}
      </section>

      {result && <LabVerdict result={result} frames={resultFrames} lang={lang} />}
    </div>
  );
}

function LabVerdict({ result, frames, lang }: { result: LabResult; frames: PreparedFrame[]; lang: string }) {
  const { t } = useTranslation();
  const d = result.decision;
  return (
    <>
      <section className={`card result result-${d.status}`}>
        <p className="eyebrow">{t('lab.testResult')}</p>
        <h2>{t(`clean.status.${d.status}`)}</h2>
        {d.rating && <p className={`rating rating-${d.rating}`}>{t(`clean.rating.${d.rating}`)}</p>}
        {d.litter.length > 0 && (
          <ul className="list">
            {d.litter.map((l) => (
              <li key={l.category}>
                <span>{t(`litter.${l.category}`)}</span>
                <strong>{l.count.toLocaleString(lang)}</strong>
              </li>
            ))}
          </ul>
        )}
        {d.status !== 'verified' && d.reasons.length > 0 && (
          <ul className="reasons">
            {d.reasons.map((r) => (
              <li key={r}>{reasonText(t, r)}</li>
            ))}
          </ul>
        )}
        <p className="muted small">
          {t('lab.meta', {
            provider: t(`lab.providerName.${result.provider}`),
            model: result.model,
            seconds: (result.elapsedMs / 1000).toLocaleString(lang, { maximumFractionDigits: 1 }),
            usable: d.usableFrames,
            total: result.frames.length,
          })}
        </p>
      </section>

      <section className="card">
        <h2>{t('lab.perPhoto')}</h2>
        <div className="lab-frames">
          {result.frames.map((f, i) => {
            const a = f.analysis;
            return (
              <article key={i} className="lab-frame">
                {frames[i] && <img src={frames[i].previewUrl} alt={f.label ?? ''} />}
                <div>
                  <p className="lab-frame-label" title={f.label}>
                    {f.label ?? t('clean.frameAlt', { n: i + 1 })}
                  </p>
                  {a ? (
                    <>
                      <p className="small">
                        <span className={`tag ${a.isCampsiteScene ? 'tag-ok' : 'tag-warn'}`}>{a.isCampsiteScene ? t('lab.campsite') : t('lab.notCampsite')}</span>{' '}
                        <span className={`tag ${a.imageQuality === 'unusable' ? 'tag-warn' : ''}`}>{t(`lab.quality.${a.imageQuality}`)}</span>
                      </p>
                      {a.litter.length > 0 ? (
                        <ul className="lab-litter small">
                          {a.litter.map((l, j) => (
                            <li key={j}>
                              <strong>
                                {l.count.toLocaleString(lang)} × {t(`litter.${l.category}`)}
                              </strong>
                              {l.description && <span className="muted"> — {l.description}</span>}
                            </li>
                          ))}
                        </ul>
                      ) : (
                        <p className="small muted">{t('lab.noLitter')}</p>
                      )}
                      {a.notes && <p className="small muted">{a.notes}</p>}
                    </>
                  ) : (
                    <p className="small banner banner-error">{t('lab.frameFailed', { error: f.error ?? '' })}</p>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      </section>
    </>
  );
}
