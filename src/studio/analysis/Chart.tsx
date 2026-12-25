import { useState } from 'react';
import { useSize } from '../../ui/useSize';

export interface Series {
  label: string;
  color: string;
  x: ArrayLike<number>;
  y: ArrayLike<number>;
  dash?: string;
}

function niceTicks(a: number, b: number, n = 5): number[] {
  if (!(b > a)) return [a];
  const step0 = (b - a) / n;
  const p = Math.pow(10, Math.floor(Math.log10(step0)));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * p).find((s) => s >= step0) ?? step0;
  const out: number[] = [];
  for (let v = Math.ceil(a / step) * step; v <= b + 1e-9 * step; v += step) out.push(Number(v.toPrecision(12)));
  return out;
}

const defaultFmt = (v: number) => {
  if (v === 0) return '0';
  const a = Math.abs(v);
  if (a !== 0 && (a < 1e-3 || a >= 1e6)) return v.toExponential(1);
  return a >= 100 ? v.toFixed(0) : a >= 1 ? v.toFixed(2).replace(/\.?0+$/, '') : v.toPrecision(2);
};

/** Multi-series line chart sized to its container (text never stretches). */
export function Chart(
  { series, xLabel, yLabel, logY = false, xFmt = defaultFmt, yFmt = defaultFmt, empty }:
  {
    series: Series[]; xLabel: string; yLabel: string; logY?: boolean;
    xFmt?(v: number): string; yFmt?(v: number): string; empty?: string;
  },
) {
  const { ref, w, h } = useSize<HTMLDivElement>(120, 100);
  const [hover, setHover] = useState<number | null>(null);

  const ty = (v: number) => (logY ? Math.log10(Math.max(v, 1e-300)) : v);
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (const s of series) {
    for (let i = 0; i < s.x.length; i++) {
      const x = s.x[i], y = ty(s.y[i]);
      if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
      if (x < x0) x0 = x; if (x > x1) x1 = x;
      if (y < y0) y0 = y; if (y > y1) y1 = y;
    }
  }
  const has = Number.isFinite(x0) && Number.isFinite(y0);
  if (has && !(y1 > y0)) { y0 -= 0.5; y1 += 0.5; }
  if (has && !(x1 > x0)) { x1 = x0 + 1; }
  const pad = (y1 - y0) * 0.06;
  y0 -= pad; y1 += pad;

  const L = 52, R = 14, T = 24, B = 24;
  const X = (x: number) => L + ((x - x0) / (x1 - x0)) * (w - L - R);
  const Y = (y: number) => h - B - ((y - y0) / (y1 - y0)) * (h - T - B);

  const xt = has ? niceTicks(x0, x1, Math.max(2, Math.floor((w - L) / 90))) : [];
  const yt = has ? niceTicks(y0, y1, 4) : [];
  const hoverX = hover !== null && has ? x0 + ((hover - L) / (w - L - R)) * (x1 - x0) : null;

  const valueAt = (s: Series, x: number): number | null => {
    const n = s.x.length;
    if (n === 0) return null;
    let best = 0, bd = Infinity;
    for (let i = 0; i < n; i++) {
      const d = Math.abs(s.x[i] - x);
      if (d < bd) { bd = d; best = i; }
    }
    return s.y[best];
  };

  return (
    <div className="chart" ref={ref}>
      <svg width={w} height={h} role="img" aria-label={`${yLabel} against ${xLabel}`}
        onPointerMove={(e) => {
          const r = (e.currentTarget as SVGSVGElement).getBoundingClientRect();
          const xx = e.clientX - r.left;
          setHover(xx >= L && xx <= w - R ? xx : null);
        }}
        onPointerLeave={() => setHover(null)}>
        {yt.map((v) => (
          <g key={`y${v}`}>
            <line className="grid" x1={L} x2={w - R} y1={Y(v)} y2={Y(v)} />
            <text className="axis" x={L - 6} y={Y(v) + 4} textAnchor="end">{!logY ? yFmt(v) : Number.isInteger(v) ? `1e${v}` : yFmt(10 ** v)}</text>
          </g>
        ))}
        {xt.map((v) => (
          <text key={`x${v}`} className="axis" x={X(v)} y={h - 7} textAnchor="middle">{xFmt(v)}</text>
        ))}
        <text className="axis" x={w - R} y={14} textAnchor="end">against {xLabel}</text>
        <text className="axis name" x={8} y={14}>{yLabel}</text>
        {series.map((s) => {
          let d = '';
          let pen = false;
          for (let i = 0; i < s.x.length; i++) {
            const y = ty(s.y[i]);
            if (!Number.isFinite(y) || !Number.isFinite(s.x[i])) { pen = false; continue; }
            d += `${pen ? 'L' : 'M'}${X(s.x[i]).toFixed(1)},${Y(y).toFixed(1)}`;
            pen = true;
          }
          // sampled series (a study's cases) mark each case; a lone point has no line to show it
          const dots = s.x.length <= 12 && !s.dash ? Array.from(s.x, (x, i) => [x, ty(s.y[i])]).filter(([x, y]) => Number.isFinite(x) && Number.isFinite(y)) : [];
          return (
            <g key={s.label}>
              <path d={d} fill="none" stroke={s.color} strokeWidth={2} strokeLinejoin="round" strokeDasharray={s.dash} />
              {dots.map(([x, y]) => <circle key={x} className="dot" cx={X(x)} cy={Y(y)} r={4.5} fill={s.color} />)}
            </g>
          );
        })}
        {hover !== null && <line x1={hover} x2={hover} y1={T} y2={h - B} className="cursor" />}
      </svg>
      {!has && empty && <div className="chart-empty">{empty}</div>}
      {hoverX !== null && (
        <div className="chart-tip" style={{ left: Math.min(hover! + 10, w - 180) }}>
          <div>{xLabel} {xFmt(hoverX)}</div>
          {series.map((s) => {
            const v = valueAt(s, hoverX);
            return v === null || !Number.isFinite(v) ? null
              : <div key={s.label}><i style={{ background: s.color }} /><strong>{yFmt(v)}</strong> {s.label}</div>;
          })}
        </div>
      )}
    </div>
  );
}

export function ChartLegend({ series }: { series: { label: string; color: string; dash?: string }[] }) {
  return (
    <div className="chart-legend">
      {series.map((s) => <span key={s.label} className={s.dash ? 'dash' : undefined} style={{ ['--c' as string]: s.color }}>{s.label}</span>)}
    </div>
  );
}
