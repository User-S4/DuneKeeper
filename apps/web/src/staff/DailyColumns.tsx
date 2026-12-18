import { useState } from 'react';
import { Chevron } from '../components/Chevron';

export interface Series {
  key: string;
  label: string;
  /** CSS variable holding the series colour, e.g. `var(--series-1)`. */
  color: string;
}

interface Props {
  title: string;
  /** One row per day; `date` is YYYY-MM-DD. */
  rows: Array<{ date: string } & Record<string, number | string>>;
  series: Series[];
  lang: string;
  tableLabel: string;
}

const W = 560;
const H = 180;
const PAD = { top: 18, right: 8, bottom: 26, left: 32 };
const MAX_BAR = 24;
const GAP = 2;

function niceMax(v: number): number {
  if (v <= 4) return 4;
  const pow = 10 ** Math.floor(Math.log10(v));
  const n = v / pow;
  return (n <= 2 ? 2 : n <= 5 ? 5 : 10) * pow;
}

/**
 * Daily column chart. One series renders plain columns; several stack with a 2px surface
 * gap. Columns are ≤24px with a 4px rounded top, a legend appears for 2+ series, every
 * day has a hover/focus tooltip, and a table view carries the exact values.
 */
export function DailyColumns({ title, rows, series, lang, tableLabel }: Props) {
  const [hover, setHover] = useState<number | null>(null);
  const totals = rows.map((r) => series.reduce((s, x) => s + Number(r[x.key] ?? 0), 0));
  const max = niceMax(Math.max(1, ...totals));
  const innerW = W - PAD.left - PAD.right;
  const innerH = H - PAD.top - PAD.bottom;
  const band = innerW / rows.length;
  const barW = Math.min(MAX_BAR, band * 0.6);
  const y = (v: number) => PAD.top + innerH - (v / max) * innerH;
  const ticks = [0, max / 2, max];
  const fmtDay = (d: string) => new Intl.DateTimeFormat(lang, { day: 'numeric', month: 'short', timeZone: 'UTC' }).format(new Date(`${d}T00:00:00Z`));
  const peak = totals.indexOf(Math.max(...totals));

  return (
    <figure className="viz">
      <figcaption className="viz-title">{title}</figcaption>
      {/* One series needs no legend, but keeps its row: charts side by side then line up exactly. */}
      <ul className={`viz-legend ${series.length > 1 ? '' : 'viz-legend-empty'}`} aria-hidden={series.length > 1 ? undefined : true}>
        {series.length > 1 &&
          series.map((s) => (
            <li key={s.key}>
              <span className="viz-swatch" style={{ background: s.color }} aria-hidden />
              {s.label}
            </li>
          ))}
      </ul>
      <div className="viz-plot">
        <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={title} preserveAspectRatio="none">
          {ticks.map((tk) => (
            <g key={tk}>
              <line x1={PAD.left} x2={W - PAD.right} y1={y(tk)} y2={y(tk)} className="viz-grid" />
              <text x={PAD.left - 6} y={y(tk) + 4} textAnchor="end" className="viz-axis">
                {tk.toLocaleString(lang)}
              </text>
            </g>
          ))}
          {rows.map((r, i) => {
            const cx = PAD.left + band * i + band / 2;
            let base = 0;
            const segs = series
              .map((s) => ({ s, v: Number(r[s.key] ?? 0) }))
              .filter((x) => x.v > 0)
              .map((x, j, arr) => {
                const y0 = y(base);
                base += x.v;
                const y1 = y(base);
                const top = j === arr.length - 1;
                const h = Math.max(0, y0 - y1 - (j > 0 ? GAP : 0));
                const yTop = y1;
                const rr = top ? Math.min(4, h) : 0;
                const x0 = cx - barW / 2;
                // Rounded top on the last segment only, square at the baseline.
                const d = `M ${x0} ${yTop + h} V ${yTop + rr} Q ${x0} ${yTop} ${x0 + rr} ${yTop} H ${x0 + barW - rr} Q ${x0 + barW} ${yTop} ${x0 + barW} ${yTop + rr} V ${yTop + h} Z`;
                return <path key={x.s.key} d={d} style={{ fill: x.s.color }} />;
              });
            return (
              <g key={r.date}>
                {segs}
                {i === peak && totals[i]! > 0 && (
                  <text x={cx} y={y(totals[i]!) - 5} textAnchor="middle" className="viz-value">
                    {totals[i]!.toLocaleString(lang)}
                  </text>
                )}
                {/* Every fourth day, counted back from today, so the last labels never run into each other. */}
                {(rows.length - 1 - i) % 4 === 0 && (
                  <text x={cx} y={H - 8} textAnchor="middle" className="viz-axis">
                    {fmtDay(r.date)}
                  </text>
                )}
                <rect
                  x={PAD.left + band * i}
                  y={PAD.top}
                  width={band}
                  height={innerH}
                  className="viz-hit"
                  tabIndex={0}
                  onMouseEnter={() => setHover(i)}
                  onMouseLeave={() => setHover(null)}
                  onFocus={() => setHover(i)}
                  onBlur={() => setHover(null)}
                />
              </g>
            );
          })}
        </svg>
        {hover !== null && rows[hover] && (
          <div className="viz-tooltip" style={{ left: `${((PAD.left + band * hover + band / 2) / W) * 100}%` }} role="status">
            <strong>{fmtDay(rows[hover].date)}</strong>
            {series.map((s) => (
              <span key={s.key}>
                <span className="viz-swatch" style={{ background: s.color }} aria-hidden /> {s.label}: {Number(rows[hover]![s.key] ?? 0).toLocaleString(lang)}
              </span>
            ))}
          </div>
        )}
      </div>
      <details className="viz-table">
        <summary>
          <svg className="viz-table-icon" viewBox="0 0 24 24" width="15" height="15" aria-hidden="true">
            <path d="M4 5.5h16v13H4zM4 10h16M4 14.5h16M10 5.5v13" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" />
          </svg>
          {tableLabel}
          <Chevron />
        </summary>
        <div className="viz-table-scroll">
          <table>
            <thead>
              <tr>
                <th scope="col" />
                {series.map((s) => (
                  <th key={s.key} scope="col">
                    {s.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.date}>
                  <th scope="row">{fmtDay(r.date)}</th>
                  {series.map((s) => {
                    const v = Number(r[s.key] ?? 0);
                    return (
                      <td key={s.key} className={v ? undefined : 'zero'}>
                        {v.toLocaleString(lang)}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </figure>
  );
}
