/** Progress ring for the guided scan: one segment per target angle, filled once its frame is taken. */
export function CoverageRing({ filled, needleDeg, missed = [], size = 112 }: { filled: boolean[]; needleDeg: number | null; missed?: number[]; size?: number }) {
  const slots = filled.length || 1;
  const step = 360 / slots;
  const gap = Math.min(6, step / 4);
  const r = size / 2 - 9;
  const c = size / 2;
  const arc = (i: number) => {
    // Centre each segment on its target angle; 0° (where the turn started) is at the top.
    const a0 = ((i * step - step / 2 + gap / 2 - 90) * Math.PI) / 180;
    const a1 = ((i * step + step / 2 - gap / 2 - 90) * Math.PI) / 180;
    return `M ${c + r * Math.cos(a0)} ${c + r * Math.sin(a0)} A ${r} ${r} 0 0 1 ${c + r * Math.cos(a1)} ${c + r * Math.sin(a1)}`;
  };
  const done = filled.filter(Boolean).length;
  return (
    <svg className="ring" width={size} height={size} viewBox={`0 0 ${size} ${size}`} role="img" aria-label={`${done}/${slots}`}>
      {filled.map((on, i) => (
        <path key={i} d={arc(i)} fill="none" strokeWidth={9} strokeLinecap="round" className={on ? 'ring-on' : missed.includes(i) ? 'ring-missed' : 'ring-off'} />
      ))}
      {needleDeg !== null && (
        <g transform={`rotate(${needleDeg} ${c} ${c})`}>
          <path d={`M ${c} ${c - r + 14} L ${c - 6} ${c - r + 26} L ${c + 6} ${c - r + 26} Z`} className="ring-needle" />
        </g>
      )}
      <text x={c} y={c + 6} textAnchor="middle" className="ring-text">
        {done}/{slots}
      </text>
    </svg>
  );
}
