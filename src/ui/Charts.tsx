import { useState } from 'react';
import type { GeometryResult } from '../physics/geometry';
import type { EngineSolution } from '../physics/engine';

const W = 300, H = 120, P = 8, AXIS = 14; // AXIS: room for x labels

interface LineProps {
  xs: Float64Array; ys: Float64Array; color: string; label: string;
  fmt(v: number): string;
  marks?: { x: number; label: string }[];
  hover: number | null;                 // shared cursor, index into xs
  onHover?(i: number | null): void;
}

function LineChart({ xs, ys, color, label, fmt, marks = [], hover, onHover }: LineProps) {
  const n = xs.length;
  let yMax = -Infinity, yMin = Infinity;
  for (let i = 0; i < n; i++) {
    if (ys[i] > yMax) yMax = ys[i];
    if (ys[i] < yMin) yMin = ys[i];
  }
  if (!(yMax > yMin)) { yMax = yMin + 1; }
  const x0 = xs[0], x1 = xs[n - 1];
  const plotH = H - AXIS;
  const px = (x: number) => P + ((x - x0) / (x1 - x0 || 1)) * (W - 2 * P);
  const py = (y: number) => plotH - P - ((y - yMin) / (yMax - yMin)) * (plotH - 2 * P);
  const d = Array.from({ length: n }, (_, i) =>
    `${i ? 'L' : 'M'}${px(xs[i]).toFixed(1)},${py(ys[i]).toFixed(1)}`).join(' ');
  const area = `${d} L${px(xs[n - 1]).toFixed(1)},${plotH - P} L${px(xs[0]).toFixed(1)},${plotH - P} Z`;

  const pick = (e: React.PointerEvent<SVGSVGElement>) => {
    if (!onHover) return;
    const r = e.currentTarget.getBoundingClientRect();
    const xv = ((e.clientX - r.left) / r.width) * W;
    const xw = x0 + ((xv - P) / (W - 2 * P)) * (x1 - x0);
    let lo = 0, hi = n - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (xs[mid] <= xw) lo = mid; else hi = mid;
    }
    onHover(Math.abs(xs[lo] - xw) < Math.abs(xs[hi] - xw) ? lo : hi);
  };

  const hi = hover !== null && hover < n ? hover : null;
  return (
    <div className="chart-cell">
      <div className="k">
        {label} · {hi === null ? `max ${fmt(yMax)}` : <span className="chart-read">{fmt(ys[hi])}</span>}
      </div>
      <svg
        viewBox={`0 0 ${W} ${H}`} style={{ width: '100%', display: 'block' }}
        onPointerMove={pick} onPointerLeave={() => onHover?.(null)}
      >
        <line x1={P} x2={W - P} y1={plotH - P} y2={plotH - P} stroke="#232b47" />
        {marks.map((m) => (
          <g key={m.label}>
            <line x1={px(m.x)} x2={px(m.x)} y1={P} y2={plotH - P}
              stroke="#3d4566" strokeDasharray="3 3" />
            <text x={px(m.x)} y={H - 3} textAnchor="middle" className="chart-axis">{m.label}</text>
          </g>
        ))}
        <path d={area} fill={color} opacity="0.12" />
        <path d={d} fill="none" stroke={color} strokeWidth="1.5" />
        {hi !== null && (
          <g>
            <line x1={px(xs[hi])} x2={px(xs[hi])} y1={P} y2={plotH - P}
              stroke="#dce3f5" strokeOpacity="0.35" />
            <circle cx={px(xs[hi])} cy={py(ys[hi])} r="3" fill={color} stroke="#0b0e1a" />
          </g>
        )}
      </svg>
    </div>
  );
}

interface ChartsProps {
  geometry: GeometryResult;
  solution: EngineSolution | null;
  trace: { t: number; F: number }[];
  firing: boolean;
}

export function Charts({ geometry, solution, trace, firing }: ChartsProps) {
  const [hover, setHover] = useState<number | null>(null);
  const [traceHover, setTraceHover] = useState<number | null>(null);
  if (!geometry.ok || !solution) return <div className="charts" data-tour="charts" />;
  const { x, xThroat } = geometry.profile;
  const marks = [
    { x: x[0], label: 'INJ' },
    { x: xThroat, label: 'THROAT' },
    { x: x[x.length - 1], label: 'EXIT' },
  ];
  const station = { marks, hover, onHover: setHover };
  const tx = Float64Array.from(trace.map((p) => p.t));
  return (
    <div className="charts" data-tour="charts">
      <LineChart xs={x} ys={solution.M} color="#58a6ff" label="Mach"
        fmt={(v) => v.toFixed(2)} {...station} />
      <LineChart xs={x} ys={solution.P} color="#ffa02e" label="Pressure"
        fmt={(v) => (v >= 1e6 ? `${(v / 1e6).toFixed(2)} MPa` : `${(v / 1e3).toFixed(1)} kPa`)}
        {...station} />
      <LineChart xs={x} ys={solution.T} color="#f85149" label="Temperature"
        fmt={(v) => `${v.toFixed(0)} K`} {...station} />
      {trace.length > 1 ? (
        <LineChart
          xs={tx}
          ys={Float64Array.from(trace.map((p) => p.F))}
          color="#3fb950" label={firing ? 'Thrust · live' : 'Thrust · last firing'}
          fmt={(v) => `${(v / 1e3).toFixed(1)} kN`}
          marks={[{ x: tx[0], label: `${tx[0].toFixed(0)} s` },
            { x: tx[tx.length - 1], label: `${tx[tx.length - 1].toFixed(1)} s` }]}
          hover={traceHover} onHover={setTraceHover}
        />
      ) : (
        <div className="chart-cell">
          <div className="k">Thrust · press FIRE</div>
        </div>
      )}
    </div>
  );
}
