import { useState } from 'react';
import { useSize } from './useSize';
import type { GeometryResult } from '../physics/geometry';
import type { EngineSolution } from '../physics/engine';

const P = 10, AXIS = 14; // AXIS: room for x labels

interface LineProps {
  xs: Float64Array; ys: Float64Array; color: string; label: string;
  fmt(v: number): string;
  marks?: { x: number; label: string }[];
  hover: number | null;                 // shared cursor, index into xs
  onHover?(i: number | null): void;
}

function LineChart({ xs, ys, color, label, fmt, marks = [], hover, onHover }: LineProps) {
  const { ref, w: W, h: H } = useSize<HTMLDivElement>(120, 70);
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
    <div className="strip">
      <div className="strip-head">
        <span>{label}</span><strong>{hi === null ? `max ${fmt(yMax)}` : fmt(ys[hi])}</strong>
      </div>
      <div className="strip-plot" ref={ref}><svg
        width={W} height={H} role="img" aria-label={`${label}, maximum ${fmt(yMax)}`}
        onPointerMove={pick} onPointerLeave={() => onHover?.(null)}
      >
        <line x1={P} x2={W - P} y1={plotH - P} y2={plotH - P} stroke="var(--edge)" />
        {marks.map((m) => (
          <g key={m.label}>
            <line x1={px(m.x)} x2={px(m.x)} y1={P} y2={plotH - P}
              stroke="var(--edge)" strokeDasharray="3 3" />
            <text x={px(m.x)} y={H - 4} className="axis"
              textAnchor={m.x === x0 ? 'start' : m.x === x1 ? 'end' : 'middle'}>{m.label}</text>
          </g>
        ))}
        <path d={area} fill={color} opacity="0.12" />
        <path d={d} fill="none" stroke={color} strokeWidth="2" strokeLinejoin="round" />
        {hi !== null && (
          <g>
            <line x1={px(xs[hi])} x2={px(xs[hi])} y1={P} y2={plotH - P}
              stroke="var(--ink)" strokeOpacity="0.5" />
            <circle cx={px(xs[hi])} cy={py(ys[hi])} r="4.5" fill={color} stroke="var(--field)" strokeWidth="2" />
          </g>
        )}
      </svg></div>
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
    { x: x[0], label: 'Injector' },
    { x: xThroat, label: 'Throat' },
    { x: x[x.length - 1], label: 'Exit' },
  ];
  const station = { marks, hover, onHover: setHover };
  const tx = Float64Array.from(trace.map((p) => p.t));
  return (
    <div className="charts" data-tour="charts">
      <LineChart xs={x} ys={solution.M} color="var(--s2)" label="Mach"
        fmt={(v) => v.toFixed(2)} {...station} />
      <LineChart xs={x} ys={solution.P} color="var(--s1)" label="Pressure"
        fmt={(v) => (v >= 1e6 ? `${(v / 1e6).toFixed(2)} MPa` : `${(v / 1e3).toFixed(1)} kPa`)}
        {...station} />
      <LineChart xs={x} ys={solution.T} color="var(--s3)" label="Temperature"
        fmt={(v) => `${v.toFixed(0)} K`} {...station} />
      {trace.length > 1 ? (
        <LineChart
          xs={tx}
          ys={Float64Array.from(trace.map((p) => p.F))}
          color="var(--s4)" label={firing ? 'Thrust, live' : 'Thrust, last firing'}
          fmt={(v) => `${(v / 1e3).toFixed(1)} kN`}
          marks={[{ x: tx[0], label: `${tx[0].toFixed(0)} s` },
            { x: tx[tx.length - 1], label: `${tx[tx.length - 1].toFixed(1)} s` }]}
          hover={traceHover} onHover={setTraceHover}
        />
      ) : (
        <div className="strip">
          <div className="strip-head"><span>Thrust</span></div>
          <div className="strip-plot"><div className="chart-empty">Press Fire to record a thrust trace.</div></div>
        </div>
      )}
    </div>
  );
}
