import { useTranslation } from 'react-i18next';
import type { CaptureMode, GuidedScanSettings, SweepStatus } from '@app/shared';
import type { TurnSource } from '../capture/orientation';

/**
 * Field-test readout under the camera view (only on profiles with the debug panel). Shows what
 * the scan measured, so a tester can check that one full turn reads about 360° and see why a
 * photo spot was skipped.
 */
export function ScanReadout({
  status,
  settings,
  mode,
  source,
}: {
  status: SweepStatus;
  settings: GuidedScanSettings;
  mode: CaptureMode | null;
  source: TurnSource | null;
}) {
  const { t } = useTranslation();
  const via = mode === 'compass' ? 'compass' : (source ?? 'gyro');
  const filled = status.filled.filter(Boolean).length;
  const skipped = status.filled
    .map((on, i) => ({ i, on, why: status.skips[i] }))
    .filter((s) => !s.on && s.why);

  return (
    <dl className="scan-readout" dir="ltr">
      <dt>{t('debug.scan.turn')}</dt>
      <dd>
        {Math.round(status.progressDeg)}° · {t(`debug.scan.source.${via}`)}
      </dd>
      <dt>{t('debug.scan.speed')}</dt>
      <dd>{Math.round(Math.abs(status.rate))}°/s</dd>
      <dt>{t('debug.scan.tilt')}</dt>
      <dd>
        {status.pitchDeg === null ? '–' : `${Math.round(status.pitchDeg)}°`} ({t('debug.scan.target')} {settings.targetPitchDeg}°)
      </dd>
      <dt>{t('debug.scan.photos')}</dt>
      <dd>
        {filled}/{status.filled.length}
      </dd>
      <dt>{t('debug.scan.skipped')}</dt>
      <dd>
        {skipped.length === 0
          ? t('debug.scan.none')
          : skipped.map((s) => `${t('debug.scan.spot', { n: s.i + 1 })}: ${t(`debug.scan.skip.${s.why}`)}`).join(' · ')}
      </dd>
    </dl>
  );
}
