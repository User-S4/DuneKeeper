import { useTranslation } from 'react-i18next';
import type { GuidedScanSettings, SweepStatus } from '@app/shared';
import { CoverageRing } from './CoverageRing';

/**
 * Overlay drawn on the camera view during a guided scan. Laid out left-to-right on purpose
 * (`dir="ltr"`): the arrow shows a physical direction, so it must not flip in Arabic.
 */
export function ScanGuide({ status, settings, compassOnly }: { status: SweepStatus; settings: GuidedScanSettings; compassOnly: boolean }) {
  const { t } = useTranslation();
  const sweeping = status.phase === 'sweep';
  const done = status.filled.filter(Boolean).length;

  // Speed gauge spans 0 … 1.4 × the red limit.
  const gaugeMax = settings.rateAmberMax * 1.4;
  const pct = (v: number) => `${Math.min(100, (v / gaugeMax) * 100)}%`;
  const speed = Math.abs(status.rate);

  // Tilt guide: centre = target, ends = restart limit. Up on the guide = camera aimed too high.
  const range = settings.pitchRestartDeg + 5;
  const dev = status.pitchDeg === null ? null : Math.max(-range, Math.min(range, status.pitchDeg - settings.targetPitchDeg));
  const tiltPos = (d: number) => `${50 - (d / range) * 50}%`;
  const band = (d: number) => `${(d / range) * 50}%`;

  return (
    <div className="guide" dir="ltr">
      {/* Re-mounted for every captured spot, so the flash plays once per photo. */}
      {done > 0 && <span key={done} className="capture-flash" aria-hidden="true" />}
      {sweeping && (
        <div className={`guide-arrow ${status.arrow === 'back' ? 'back' : ''} speed-${status.speed}`} aria-hidden="true">
          <svg viewBox="0 0 120 60" width="120" height="60">
            <path d="M8 22 H76 V6 L114 30 L76 54 V38 H8 Z" />
          </svg>
        </div>
      )}

      {!compassOnly && sweeping && (
        <div className="guide-speed" role="meter" aria-label={t('clean.guide.speed')} aria-valuemin={0} aria-valuemax={Math.round(gaugeMax)} aria-valuenow={Math.round(speed)}>
          <span className="zone slow" style={{ left: 0, width: pct(settings.rateMin) }} />
          <span className="zone ok" style={{ left: pct(settings.rateMin), width: `calc(${pct(settings.rateGreenMax)} - ${pct(settings.rateMin)})` }} />
          <span className="zone warn" style={{ left: pct(settings.rateGreenMax), width: `calc(${pct(settings.rateAmberMax)} - ${pct(settings.rateGreenMax)})` }} />
          <span className="zone bad" style={{ left: pct(settings.rateAmberMax), right: 0 }} />
          <span className="marker" style={{ left: pct(speed) }} />
        </div>
      )}

      {dev !== null && (
        <div className={`guide-tilt tilt-${status.tilt}`} role="meter" aria-label={t('clean.guide.tilt')} aria-valuemin={-range} aria-valuemax={range} aria-valuenow={Math.round(dev)}>
          <span className="zone warn" style={{ top: `calc(50% - ${band(settings.pitchAmberDeg)})`, height: `calc(2 * ${band(settings.pitchAmberDeg)})` }} />
          <span className="zone ok" style={{ top: `calc(50% - ${band(settings.pitchGreenDeg)})`, height: `calc(2 * ${band(settings.pitchGreenDeg)})` }} />
          <span className="target" />
          <span className="marker" style={{ top: tiltPos(dev) }} />
        </div>
      )}

      <div className="guide-ring">
        <CoverageRing filled={status.filled} missed={status.missed} needleDeg={sweeping ? ((status.progressDeg % 360) + 360) % 360 : null} />
      </div>
    </div>
  );
}
