import type { GeometryResult } from '../physics/geometry';
import type { EngineSolution } from '../physics/engine';

interface LineProps {
  xs: Float64Array; ys: Float64Array; color: string; label: string;
  fmt(v: number): string;
}

function LineChart({ xs, ys, color, label, fmt }: LineProps) {
  const W = 300, H = 120, P = 8;
  const n = xs.length;
  let yMax = -Infinity, yMin = Infinity;
  for (let i = 0; i < n; i++) {
    if (ys[i] > yMax) yMax = ys[i];
    if (ys[i] < yMin) yMin = ys[i];
  }
  if (!(yMax > yMin)) { yMax = yMin + 1; }
  const x0 = xs[0], x1 = xs[n - 1];
  const px = (x: number) => P + ((x - x0) / (x1 - x0)) * (W - 2 * P);
  const py = (y: number) => H - P - ((y - yMin) / (yMax - yMin)) * (H - 2 * P);
  const d = Array.from({ length: n }, (_, i) =>
    `${i ? 'L' : 'M'}${px(xs[i]).toFixed(1)},${py(ys[i]).toFixed(1)}`).join(' ');
  const area = `${d} L${px(xs[n - 1]).toFixed(1)},${H - P} L${px(xs[0]).toFixed(1)},${H - P} Z`;
  return (
    <div className="chart-cell">
      <div className="k">{label} · max {fmt(yMax)}</div>
      <svg viewBox={`0 0 ${W} ${H}`} style={{ width: '100%', display: 'block' }}>
        <path d={area} fill={color} opacity="0.12" />
        <path d={d} fill="none" stroke={color} strokeWidth="1.5" />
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
  if (!geometry.ok || !solution) return <div className="charts" data-tour="charts" />;
  const { x } = geometry.profile;
  return (
    <div className="charts" data-tour="charts">
      <LineChart xs={x} ys={solution.M} color="#58a6ff" label="Mach"
        fmt={(v) => v.toFixed(2)} />
      <LineChart xs={x} ys={solution.P} color="#ffa02e" label="Pressure"
        fmt={(v) => `${(v / 1e6).toFixed(2)} MPa`} />
      <LineChart xs={x} ys={solution.T} color="#f85149" label="Temperature"
        fmt={(v) => `${v.toFixed(0)} K`} />
      {trace.length > 1 ? (
        <LineChart
          xs={Float64Array.from(trace.map((p) => p.t))}
          ys={Float64Array.from(trace.map((p) => p.F))}
          color="#3fb950" label={firing ? 'Thrust · live' : 'Thrust · last firing'}
          fmt={(v) => `${(v / 1e3).toFixed(1)} kN`}
        />
      ) : (
        <div className="chart-cell">
          <div className="k">Thrust · press FIRE</div>
        </div>
      )}
    </div>
  );
}
