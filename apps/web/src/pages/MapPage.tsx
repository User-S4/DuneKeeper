import { useCallback, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { PoiType } from '@app/shared';
import { AddPointForm } from '../components/AddPointForm';
import { DebugPanel } from '../components/DebugPanel';
import { PoiSheet } from '../components/PoiSheet';
import { MapView } from '../map/MapView';
import { POI_COLORS, POI_ORDER } from '../map/poiStyle';
import { useRuntime } from '../profile/RuntimeContext';
import type { SyncResult } from '../sync/outbox';
import { useSyncResults } from '../sync/useOutbox';

export function MapPage() {
  const { t } = useTranslation();
  const { config, fix, locationError, resolution, pois, simMoveTo, refreshPois } = useRuntime();
  const [visible, setVisible] = useState<Set<PoiType>>(() => new Set(POI_ORDER));
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const selected = useMemo(() => pois.find((p) => p.id === selectedId) ?? null, [pois, selectedId]);
  const regionId = resolution?.region?.id ?? null;

  // New points and reports change what the map shows once they reach the server.
  const onResult = useCallback(
    (r: SyncResult) => {
      if (r.ok && (r.item.kind === 'poi_report' || r.item.kind === 'community_poi')) refreshPois();
    },
    [refreshPois],
  );
  useSyncResults(onResult);

  const toggle = (type: PoiType) =>
    setVisible((prev) => {
      const next = new Set(prev);
      if (next.has(type)) next.delete(type);
      else next.add(type);
      return next;
    });

  let banner: string | null = null;
  if (locationError === 'denied') banner = t('status.locationDenied');
  else if (locationError) banner = t('status.locationUnavailable');
  else if (config && !fix) banner = t('status.locating');
  else if (resolution?.match === 'none') banner = t('status.outsideArea');
  else if (resolution?.match === 'adhoc') banner = t('region.adhoc');

  const canAdd = !!(config?.profile.allowCommunityPoiCreation && fix && regionId);

  let bottom: React.ReactNode;
  if (adding && fix && regionId) bottom = <AddPointForm regionId={regionId} fix={fix} onDone={() => setAdding(false)} />;
  else if (selected && regionId) bottom = <PoiSheet poi={selected} regionId={regionId} fix={fix} onClose={() => setSelectedId(null)} />;
  else
    bottom = (
      <div className="bottom-row">
        <DebugPanel />
        {canAdd && (
          <button className="btn primary fab" onClick={() => setAdding(true)}>
            + {t('addPoint.button')}
          </button>
        )}
      </div>
    );

  return (
    <div className="map-page">
      <MapView
        region={resolution?.region ?? null}
        pois={pois}
        fix={fix}
        visibleTypes={visible}
        onSelectPoi={(id) => {
          setAdding(false);
          setSelectedId(id);
        }}
        onMapTap={simMoveTo ?? undefined}
      />

      <div className="overlay-top">
        {banner && (
          <div className="banner" role="status">
            {banner}
          </div>
        )}
        <div className="chips" role="group" aria-label={t('layers.title')}>
          {POI_ORDER.map((type) => (
            <button key={type} className="chip" aria-pressed={visible.has(type)} onClick={() => toggle(type)}>
              <span className="type-dot" style={{ background: POI_COLORS[type] }} aria-hidden />
              {t(`layers.${type}`)}
            </button>
          ))}
        </div>
      </div>

      <div className="overlay-bottom">{bottom}</div>
    </div>
  );
}
