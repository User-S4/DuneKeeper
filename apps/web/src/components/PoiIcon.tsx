import { CAMEL_GLYPH, type Glyph } from '../map/poiIcons';

/** A layer's picture as SVG, in the current text colour. */
export function GlyphIcon({ glyph, size = 20 }: { glyph: Glyph; size?: number }) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} aria-hidden="true" focusable="false">
      {glyph.fill ? (
        <path d={glyph.d} fill="currentColor" />
      ) : (
        <path d={glyph.d} fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" />
      )}
    </svg>
  );
}

/** A round badge in a layer's colour with its picture in white, like the map marker. */
export function GlyphBadge({ glyph, color, size = 30 }: { glyph: Glyph; color: string; size?: number }) {
  return (
    <span className="glyph-badge" style={{ background: color, width: size, height: size }} aria-hidden="true">
      <GlyphIcon glyph={glyph} size={Math.round(size * 0.58)} />
    </span>
  );
}

/** A magnifying glass with a camel in its lens: "report camels you've spotted". */
export function CamelSpotIcon({ size = 32 }: { size?: number }) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} aria-hidden="true" focusable="false">
      <circle cx="10.2" cy="10.2" r="7.2" fill="none" stroke="currentColor" strokeWidth="1.9" />
      <path d="M15.4 15.4 21 21" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" />
      <path d={CAMEL_GLYPH.d} fill="currentColor" transform="translate(3.6 3.9) scale(0.52)" />
    </svg>
  );
}
