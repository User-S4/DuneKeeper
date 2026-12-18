import { useMemo, useState, type CSSProperties } from 'react';
import { useTranslation } from 'react-i18next';
import { useSearchParams } from 'react-router';
import { camelDays, camelsSince, testAreaAt, type CamelSighting, type LngLat, type PoiType } from '@app/shared';
import { AddPointForm } from '../components/AddPointForm';
import { CamelForm } from '../components/CamelForm';
import { CamelSheet } from '../components/CamelSheet';
import { PoiSheet } from '../components/PoiSheet';
import { formatRelativeTime } from '../lib/format';
import { CamelSeenIcon, GlyphIcon } from '../components/PoiIcon';
import { CAMEL_BUTTON_COLOR, CAMEL_GLYPH, POI_GLYPHS } from '../map/poiIcons';
import { MapView } from '../map/MapView';
import { POI_COLORS, POI_ORDER } from '../map/poiStyle';
import { useDevSettings } from '../dev/settings';
import { areaMessage, useRuntime } from '../profile/RuntimeContext';

const NO_CAMELS: CamelSighting[] = [];

export function MapPage() {
  const { t, i18n } = useTranslation();
  const { config, fix, locationError, resolution, pois, camels, simMoveTo } = useRuntime();
  const [visible, setVisible] = useState<Set<PoiType>>(() => new Set(POI_ORDER));
  // Other screens can open the map on one point: /?point=<id>.
  const [params, setParams] = useSearchParams();
  const linked = params.get('point');
  const [selectedId, setSelectedId] = useState<string | null>(linked);
  const [adding, setAdding] = useState(false);
  const [showCamels, setShowCamels] = useState(true);
  /** Reporting camels, or looking at sightings (their ids). */
  const [spotting, setSpotting] = useState(false);
  const [camelIds, setCamelIds] = useState<string[]>([]);
  const days = camelDays(config?.settings);
  // Checked here too: a phone without signal keeps showing what it saved earlier.
  const recentCamels = useMemo(() => camels.filter((s) => s.seenAt >= camelsSince(days)).sort((a, b) => b.seenAt.localeCompare(a.seenAt)), [camels, days]);
  const tappedCamels = useMemo(() => (showCamels ? recentCamels.filter((s) => camelIds.includes(s.id)) : NO_CAMELS), [showCamels, recentCamels, camelIds]);
  // Dev mode places points anywhere on the map; campers add them where they stand.
  const anywhere = useDevSettings().mode === 'dev' && !!config?.devAllowed;
  const [pin, setPin] = useState<LngLat | null>(null);
  /** Goes up whenever the map should move to the pin. */
  const [showPin, setShowPin] = useState(0);
  const selected = useMemo(() => pois.find((p) => p.id === selectedId) ?? null, [pois, selectedId]);
  const regionId = resolution?.region?.id ?? null;
  const focus = useMemo(() => pois.find((p) => p.id === linked)?.location ?? null, [pois, linked]);
  const select = (id: string | null) => {
    setSelectedId(id);
    setCamelIds([]);
    if (linked && id !== linked) setParams({}, { replace: true });
  };

  const toggle = (type: PoiType) =>
    setVisible((prev) => {
      const next = new Set(prev);
      if (next.has(type)) next.delete(type);
      else next.add(type);
      return next;
    });

  let banner: string | null = null;
  if (locationError === 'denied') banner = t('status.locationDenied');
  else if (locationError && navigator.onLine && !fix) banner = t('status.locationUnavailable');
  else if (config && !fix) banner = t(navigator.onLine ? 'status.locating' : 'status.locatingOffline');
  else if (fix?.old) banner = t('status.lastPosition', { time: formatRelativeTime(new Date(fix.timestamp).toISOString(), i18n.language) });
  else if (resolution && !resolution.region) banner = t(areaMessage(resolution));
  // For testers only: production preview looks the way it will for campers.
  else if (resolution?.match === 'adhoc' && anywhere) banner = t('region.adhoc');

  const canAdd = !!config?.profile.allowCommunityPoiCreation && (anywhere || !!(fix && regionId));
  const startAdding = () => {
    setPin(anywhere ? (fix?.position ?? null) : null);
    setShowPin((n) => n + 1);
    setAdding(true);
  };

  let bottom: React.ReactNode;
  if (adding && anywhere)
    bottom = (
      <AddPointForm
        // Before the first position there is no area yet: the pin's own test area will do.
        regionId={regionId ?? (pin ? testAreaAt(pin).id : null)}
        fix={fix}
        pin={pin}
        onPin={(pt) => {
          setPin(pt);
          setShowPin((n) => n + 1);
        }}
        onDone={() => setAdding(false)}
      />
    );
  else if (adding && fix && regionId) bottom = <AddPointForm regionId={regionId} fix={fix} onDone={() => setAdding(false)} />;
  else if (spotting && fix && regionId) bottom = <CamelForm regionId={regionId} fix={fix} onDone={() => setSpotting(false)} />;
  else if (tappedCamels.length) bottom = <CamelSheet sightings={tappedCamels} onClose={() => setCamelIds([])} />;
  else if (selected && regionId) bottom = <PoiSheet poi={selected} regionId={regionId} fix={fix} onClose={() => select(null)} />;
  else
    bottom = (
      // At the left, in Arabic too: the map's info button has the right corner.
      <div className="fab-stack">
        {/* Developer mode adds camels through the + button, anywhere on the map. */}
        {fix && regionId && !anywhere && (
          <button className="fab-round" onClick={() => setSpotting(true)} aria-label={t('camel.button')} title={t('camel.button')}>
            <CamelSeenIcon />
          </button>
        )}
        {canAdd && (
          <button className="fab-round" onClick={startAdding} aria-label={t('addPoint.button')} title={t('addPoint.button')}>
            <svg viewBox="0 0 24 24" width="26" height="26" aria-hidden="true">
              <path d="M12 5v14M5 12h14" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" />
            </svg>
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
          setSpotting(false);
          select(id);
        }}
        camels={showCamels ? recentCamels : NO_CAMELS}
        camelDays={days}
        onSelectCamels={(ids) => {
          setAdding(false);
          setSpotting(false);
          select(null);
          setCamelIds(ids);
        }}
        focus={focus}
        onMapTap={simMoveTo ?? undefined}
        placing={adding && anywhere ? { at: pin, onMove: setPin, show: showPin } : undefined}
      />

      <div className="overlay-top">
        {banner && (
          <div className="banner" role="status">
            {banner}
          </div>
        )}
        {/* Compact layer switches: one round button per layer, filled in its colour while shown. */}
        <div className="layer-bar" role="group" aria-label={t('layers.title')}>
          {POI_ORDER.map((type) => (
            <button
              key={type}
              className="layer-btn"
              style={{ '--layer': POI_COLORS[type] } as CSSProperties}
              aria-pressed={visible.has(type)}
              aria-label={t(`layers.${type}`)}
              title={t(`layers.${type}`)}
              onClick={() => toggle(type)}
            >
              <GlyphIcon glyph={POI_GLYPHS[type]} size={19} />
            </button>
          ))}
          <span className="layer-sep" aria-hidden />
          <button
            className="layer-btn"
            style={{ '--layer': CAMEL_BUTTON_COLOR } as CSSProperties}
            aria-pressed={showCamels}
            aria-label={t('camel.layer')}
            title={t('camel.layer')}
            onClick={() => setShowCamels((on) => !on)}
          >
            <GlyphIcon glyph={CAMEL_GLYPH} size={21} />
          </button>
        </div>
      </div>

      <div className="overlay-bottom">{bottom}</div>
    </div>
  );
}
