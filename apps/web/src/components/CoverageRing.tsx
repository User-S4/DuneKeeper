import { SECTORS, SECTOR_DEG } from '../capture/useCampsiteCapture';

/** Compass ring: one segment per 60° sector, filled once a keyframe was taken there. */
export function CoverageRing({ covered, heading, size = 120 }: { covered: Set<number>; heading: number | null; size?: number }) {
  const r = size / 2 - 10;
  const c = size / 2;
  const arc = (i: number) => {
    const a0 = ((i * SECTOR_DEG - 90 + 3) * Math.PI) / 180;
    const a1 = (((i + 1) * SECTOR_DEG - 90 - 3) * Math.PI) / 180;
    return `M ${c + r * Math.cos(a0)} ${c + r * Math.sin(a0)} A ${r} ${r} 0 0 1 ${c + r * Math.cos(a1)} ${c + r * Math.sin(a1)}`;
  };
  return (
    <svg className="ring" width={size} height={size} viewBox={`0 0 ${size} ${size}`} role="img" aria-label={`${covered.size}/${SECTORS}`}>
      {Array.from({ length: SECTORS }, (_, i) => (
        <path key={i} d={arc(i)} fill="none" strokeWidth={10} strokeLinecap="round" className={covered.has(i) ? 'ring-on' : 'ring-off'} />
      ))}
      {heading !== null && (
        <g transform={`rotate(${heading} ${c} ${c})`}>
          <path d={`M ${c} ${c - r + 16} L ${c - 7} ${c - r + 30} L ${c + 7} ${c - r + 30} Z`} className="ring-needle" />
        </g>
      )}
      <text x={c} y={c + 6} textAnchor="middle" className="ring-text">
        {covered.size}/{SECTORS}
      </text>
    </svg>
  );
}
