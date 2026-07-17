export interface ControlPoint { x: number; r: number }

export interface Profile {
  x: Float64Array; r: Float64Array; A: Float64Array;
  n: number;
  throatIndex: number; xThroat: number;
  Astar: number; Ae: number; epsilon: number;
}

export type GeometryResult =
  | { ok: true; profile: Profile }
  | { ok: false; error: string };

/** Fritsch-Carlson monotone cubic interpolant: no overshoot between knots. */
function monotoneCubic(xs: number[], ys: number[]): (x: number) => number {
  const n = xs.length;
  const h: number[] = [], d: number[] = [];
  for (let i = 0; i < n - 1; i++) {
    h.push(xs[i + 1] - xs[i]);
    d.push((ys[i + 1] - ys[i]) / h[i]);
  }
  const m: number[] = new Array(n);
  m[0] = d[0];
  m[n - 1] = d[n - 2];
  for (let i = 1; i < n - 1; i++) m[i] = d[i - 1] * d[i] <= 0 ? 0 : (d[i - 1] + d[i]) / 2;
  for (let i = 0; i < n - 1; i++) {
    if (d[i] === 0) { m[i] = 0; m[i + 1] = 0; continue; }
    const a = m[i] / d[i], b = m[i + 1] / d[i];
    const s = a * a + b * b;
    if (s > 9) {
      const t = 3 / Math.sqrt(s);
      m[i] = t * a * d[i];
      m[i + 1] = t * b * d[i];
    }
  }
  return (x: number): number => {
    if (x <= xs[0]) return ys[0];
    if (x >= xs[n - 1]) return ys[n - 1];
    let lo = 0, hi = n - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (xs[mid] <= x) lo = mid; else hi = mid;
    }
    const t = (x - xs[lo]) / h[lo];
    const t2 = t * t, t3 = t2 * t;
    return (
      ys[lo] * (2 * t3 - 3 * t2 + 1) +
      m[lo] * h[lo] * (t3 - 2 * t2 + t) +
      ys[lo + 1] * (-2 * t3 + 3 * t2) +
      m[lo + 1] * h[lo] * (t3 - t2)
    );
  };
}

export function buildProfile(points: ControlPoint[], n = 300): GeometryResult {
  if (points.length < 4) return { ok: false, error: 'Need at least 4 control points.' };
  const sorted = [...points].sort((a, b) => a.x - b.x);
  for (let i = 0; i < sorted.length - 1; i++) {
    if (sorted[i + 1].x - sorted[i].x < 1e-6) {
      return { ok: false, error: 'Control points must have distinct x positions.' };
    }
  }
  if (sorted.some((p) => p.r <= 0)) {
    return { ok: false, error: 'Wall radius must be positive everywhere.' };
  }

  const f = monotoneCubic(sorted.map((p) => p.x), sorted.map((p) => p.r));
  const x0 = sorted[0].x, x1 = sorted[sorted.length - 1].x;
  const x = new Float64Array(n), r = new Float64Array(n), A = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    x[i] = x0 + ((x1 - x0) * i) / (n - 1);
    r[i] = f(x[i]);
    A[i] = Math.PI * r[i] * r[i];
  }

  // Throat: global minimum of A. Must be interior.
  let throatIndex = 0;
  for (let i = 1; i < n; i++) if (A[i] < A[throatIndex]) throatIndex = i;
  if (throatIndex === 0 || throatIndex === n - 1) {
    return { ok: false, error: 'Contour must converge to an interior throat and re-expand.' };
  }

  // Exactly one valley: count descending->ascending transitions with tolerance.
  const rMax = Math.max(...Array.from(r));
  const tol = 1e-9 * rMax;
  let valleys = 0;
  let state: -1 | 0 | 1 = 0; // last non-flat direction
  for (let i = 1; i < n; i++) {
    const dr = r[i] - r[i - 1];
    const dir: -1 | 0 | 1 = dr > tol ? 1 : dr < -tol ? -1 : 0;
    if (dir === 0) continue;
    if (state === -1 && dir === 1) valleys++;
    state = dir;
  }
  if (valleys !== 1) {
    return {
      ok: false,
      error: `Contour has ${valleys} throats; quasi-1D flow needs exactly one.`,
    };
  }

  const Astar = A[throatIndex];
  const Ae = A[n - 1];
  return {
    ok: true,
    profile: {
      x, r, A, n, throatIndex, xThroat: x[throatIndex],
      Astar, Ae, epsilon: Ae / Astar,
    },
  };
}

/** Cylindrical chamber, circular-arc convergence, 15deg conical divergent, eps=16. */
export function conicalPreset(): ControlPoint[] {
  return [
    { x: 0.0, r: 0.06 }, { x: 0.10, r: 0.06 }, { x: 0.14, r: 0.048 },
    { x: 0.17, r: 0.028 }, { x: 0.19, r: 0.025 }, { x: 0.21, r: 0.028 },
    { x: 0.30, r: 0.052 }, { x: 0.40, r: 0.078 }, { x: 0.47, r: 0.10 },
  ];
}

/** ~80% bell: fast initial expansion, flattening toward exit, eps=16. */
export function bellPreset(): ControlPoint[] {
  return [
    { x: 0.0, r: 0.06 }, { x: 0.10, r: 0.06 }, { x: 0.14, r: 0.046 },
    { x: 0.175, r: 0.027 }, { x: 0.19, r: 0.025 }, { x: 0.205, r: 0.029 },
    { x: 0.25, r: 0.052 }, { x: 0.32, r: 0.078 }, { x: 0.38, r: 0.093 },
    { x: 0.42, r: 0.10 },
  ];
}

/** Long vacuum bell, eps~40 (upper-stage style). */
export function vacuumBellPreset(): ControlPoint[] {
  return [
    { x: 0.0, r: 0.06 }, { x: 0.10, r: 0.06 }, { x: 0.14, r: 0.046 },
    { x: 0.175, r: 0.027 }, { x: 0.19, r: 0.025 }, { x: 0.205, r: 0.029 },
    { x: 0.26, r: 0.06 }, { x: 0.34, r: 0.10 }, { x: 0.44, r: 0.135 },
    { x: 0.55, r: 0.158 },
  ];
}

/** Short sea-level/hobby motor, eps~4. */
export function compactPreset(): ControlPoint[] {
  return [
    { x: 0.0, r: 0.045 }, { x: 0.07, r: 0.045 }, { x: 0.10, r: 0.035 },
    { x: 0.125, r: 0.026 }, { x: 0.14, r: 0.025 }, { x: 0.155, r: 0.028 },
    { x: 0.21, r: 0.04 }, { x: 0.26, r: 0.05 },
  ];
}

/** Dual bell, eps~25: steep inner bell, inflection shelf, shallow outer bell
 *  (sea-level attachment on the inner contour, altitude use of the outer). */
export function dualBellPreset(): ControlPoint[] {
  return [
    { x: 0.0, r: 0.06 }, { x: 0.10, r: 0.06 }, { x: 0.14, r: 0.046 },
    { x: 0.175, r: 0.027 }, { x: 0.19, r: 0.025 }, { x: 0.205, r: 0.029 },
    { x: 0.25, r: 0.055 }, { x: 0.30, r: 0.075 }, { x: 0.33, r: 0.082 },
    { x: 0.40, r: 0.105 }, { x: 0.47, r: 0.125 },
  ];
}

/** Long 18deg conical, eps~25 (sounding-rocket style). */
export function longConicalPreset(): ControlPoint[] {
  return [
    { x: 0.0, r: 0.06 }, { x: 0.10, r: 0.06 }, { x: 0.14, r: 0.048 },
    { x: 0.17, r: 0.028 }, { x: 0.19, r: 0.025 }, { x: 0.21, r: 0.029 },
    { x: 0.30, r: 0.06 }, { x: 0.40, r: 0.093 }, { x: 0.50, r: 0.125 },
  ];
}

/** Micro thruster: 8mm throat, eps~9 (RCS scale). */
export function microPreset(): ControlPoint[] {
  return [
    { x: 0.0, r: 0.011 }, { x: 0.018, r: 0.011 }, { x: 0.026, r: 0.0075 },
    { x: 0.032, r: 0.004 }, { x: 0.036, r: 0.004 }, { x: 0.042, r: 0.0055 },
    { x: 0.05, r: 0.008 }, { x: 0.062, r: 0.012 },
  ];
}
