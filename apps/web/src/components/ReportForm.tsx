import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { BIN_FILL, QUEUE_LENGTHS, WATER_LEVELS, WATER_TEMPS, type PoiView } from '@app/shared';
import { paths } from '../api/client';
import { useActivity } from '../activity/ActivityContext';
import type { Fix } from '../location/sources';
import { outbox } from '../sync/outbox';

interface Props {
  poi: PoiView;
  regionId: string;
  fix: Fix | null;
  onDone: () => void;
}

export function Choice<T extends string>({ label, options, value, onChange, tKey }: { label: string; options: readonly T[]; value: T | undefined; onChange: (v: T | undefined) => void; tKey: string }) {
  const { t } = useTranslation();
  return (
    <fieldset className="choice">
      <legend>{label}</legend>
      <div className="seg">
        {options.map((o) => (
          <button type="button" key={o} aria-pressed={value === o} onClick={() => onChange(value === o ? undefined : o)}>
            {t(`${tKey}.${o}` as string)}
          </button>
        ))}
      </div>
    </fieldset>
  );
}

/** Quick crowdsourced status report. Queued in the outbox, so it works without signal. */
export function ReportForm({ poi, regionId, fix, onDone }: Props) {
  const { t } = useTranslation();
  const { notify } = useActivity();
  const [water, setWater] = useState<(typeof WATER_LEVELS)[number]>();
  const [temperature, setTemperature] = useState<(typeof WATER_TEMPS)[number]>();
  const [queue, setQueue] = useState<(typeof QUEUE_LENGTHS)[number]>();
  const [binFill, setBinFill] = useState<(typeof BIN_FILL)[number]>();
  const isRefill = poi.type === 'refill_station';
  const hasAny = isRefill ? !!(water || temperature || queue) : !!binFill;

  async function submit() {
    const clientId = crypto.randomUUID();
    await outbox.enqueue('poi_report', regionId, paths.reports(regionId), {
      clientId,
      poiId: poi.id,
      ...(isRefill ? { water, temperature, queue } : { binFill }),
      reportedAt: new Date().toISOString(),
      location: fix?.position,
    });
    notify({ tone: 'ok', key: navigator.onLine ? 'report.sent' : 'report.queued' });
    onDone();
  }

  return (
    <form
      className="report-form"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      {isRefill ? (
        <>
          <Choice label={t('report.water')} options={WATER_LEVELS} value={water} onChange={setWater} tKey="poi.water" />
          <Choice label={t('report.temperature')} options={WATER_TEMPS} value={temperature} onChange={setTemperature} tKey="poi.temperature" />
          <Choice label={t('report.queue')} options={QUEUE_LENGTHS} value={queue} onChange={setQueue} tKey="poi.queue" />
        </>
      ) : (
        <Choice label={t('report.binFill')} options={BIN_FILL} value={binFill} onChange={setBinFill} tKey="poi.binFill" />
      )}
      <div className="row">
        <button type="button" className="btn ghost" onClick={onDone}>
          {t('common.cancel')}
        </button>
        <button type="submit" className="btn primary" disabled={!hasAny}>
          {t('report.submit')}
        </button>
      </div>
    </form>
  );
}
