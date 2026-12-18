import { useId } from 'react';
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

/** An eye with a camel cut out of its solid iris: "camels seen here". */
export function CamelSeenIcon({ size = 44 }: { size?: number }) {
  const cutOut = useId();
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} aria-hidden="true" focusable="false">
      <mask id={cutOut} maskUnits="userSpaceOnUse" x="0" y="0" width="24" height="24">
        <rect width="24" height="24" fill="#fff" />
        <path d={CAMEL_GLYPH.d} fill="#000" transform="translate(5.22 5.6) scale(0.53)" />
      </mask>
      <path d="M1.2 12C4 6.6 7.7 3.9 12 3.9S20 6.6 22.8 12C20 17.4 16.3 20.1 12 20.1S4 17.4 1.2 12Z" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" />
      <circle cx="12" cy="12" r="6.5" fill="currentColor" mask={`url(#${cutOut})`} />
    </svg>
  );
}
