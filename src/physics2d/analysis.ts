import { columnAt, cellAt, lineRadius, type Mesh } from './mesh';
import { computeField, primitives, type FieldId, type FlowState } from './fields';
import { wallTrack } from './euler2d';

export interface Profile1D { x: Float64Array; values: Float64Array; label: string }

/** Field along the axis (row 0), cell centres. */
export function centerlineProfile(s: FlowState, field: FieldId): Profile1D {
  const m = s.mesh;
  const f = computeField(field, s);
  const x = new Float64Array(m.nx), values = new Float64Array(m.nx);
  for (let i = 0; i < m.nx; i++) { x[i] = m.zc[i]; values[i] = f[i]; }
  return { x, values, label: 'Centerline' };
}

/** Field in the wall-adjacent row along the nozzle (body-fitted meshes). */
export function wallProfile(s: FlowState, field: FieldId): Profile1D | null {
  const m = s.mesh;
  if (m.nozzleRows === undefined || m.exitColumn === undefined) return null;
  const f = computeField(field, s);
  const j = m.nozzleRows - 1, n = m.exitColumn;
  const x = new Float64Array(n), values = new Float64Array(n);
  for (let i = 0; i < n; i++) { x[i] = m.zc[i]; values[i] = f[j * m.nx + i]; }
  return { x, values, label: 'Wall' };
}

/** Field across the last nozzle column (just inside the exit plane), vs radius. */
export function exitPlaneProfile(s: FlowState, field: FieldId): Profile1D | null {
  const m = s.mesh;
  if (m.nozzleRows === undefined || m.exitColumn === undefined) return null;
  const f = computeField(field, s);
  const i = m.exitColumn - 1, n = m.nozzleRows;
  const x = new Float64Array(n), values = new Float64Array(n);
  for (let j = 0; j < n; j++) { x[j] = m.rc[j * m.nx + i]; values[j] = f[j * m.nx + i]; }
  return { x, values, label: 'Exit plane' };
}

/** Field sampled along a segment (nearest cell), parameterized by distance from p0. */
export function lineProfile(
  s: FlowState, field: FieldId, p0: [number, number], p1: [number, number], n = 200,
): Profile1D {
  const f = computeField(field, s);
  const x = new Float64Array(n), values = new Float64Array(n);
  const L = Math.hypot(p1[0] - p0[0], p1[1] - p0[1]);
  for (let q = 0; q < n; q++) {
    const t = q / (n - 1);
    const z = p0[0] + t * (p1[0] - p0[0]), r = p0[1] + t * (p1[1] - p0[1]);
    const k = cellAt(s.mesh, z, r);
    x[q] = t * L;
    values[q] = k >= 0 ? f[k] : NaN;
  }
  return { x, values, label: 'Line' };
}

export interface PlaneIntegrals {
  mdot: number;          // kg/s
  momentum: number;      // Σ ρu²·A, N
  pressure: number;      // Σ (p − Pa)·A, N
  thrust: number;        // momentum + pressure, N
  area: number;          // m²
}

/** Mass, momentum, and pressure integrals over the fluid cells of one column. */
export function columnIntegrals(s: FlowState, i: number, maxRow = Infinity): PlaneIntegrals {
  const m = s.mesh;
  const { r, u, p } = primitives(s);
  let mdot = 0, mom = 0, pr = 0, area = 0;
  for (let j = 0; j < Math.min(m.ny, maxRow); j++) {
    const k = j * m.nx + i;
    if (m.solid[k]) continue;
    const A = m.csArea[k];
    mdot += r[k] * u[k] * A;
    mom += r[k] * u[k] * u[k] * A;
    pr += (p[k] - s.Pa) * A;
    area += A;
  }
  return { mdot, momentum: mom, pressure: pr, thrust: mom + pr, area };
}

export interface WallSeparation { column: number; z: number; areaRatio: number }

/** Where the supersonic wall flow starts the pressure rise that ends it; null if it reaches the exit intact. */
export function wallSeparation(s: FlowState): WallSeparation | null {
  const m = s.mesh, w = wallTrack(m);
  if (!w) return null;
  const { r, u, v, p } = primitives(s);
  let started = false;
  for (let i = w.throat; i < w.exit; i++) {
    const k = w.row * m.nx + i;
    const supersonic = (u[k] * u[k] + v[k] * v[k]) * r[k] > s.gamma * p[k];
    if (supersonic) started = true;
    else if (started) {
      let c = w.throat; // the rise starts at the lowest wall pressure ahead of here
      for (let q = c; q < i; q++) if (p[w.row * m.nx + q] < p[w.row * m.nx + c]) c = q;
      const wall = (col: number) => lineRadius(m, col, w.row + 1, m.zc[col]);
      return { column: c, z: m.zc[c], areaRatio: (wall(c) / wall(w.throat)) ** 2 };
    } else if (i > w.throat + 3) return null;
  }
  return null;
}

/**
 * Engine thrust and mass flow. Attached flow is read at the exit plane. Once it
 * has left the wall, the exit plane mixes jet and recirculating air, so thrust is
 * the stream just ahead of separation plus the pressure on the wall behind it,
 * the way wind tunnels measure it.
 */
export function engineIntegrals(s: FlowState): PlaneIntegrals | null {
  const m = s.mesh, sep = wallSeparation(s), w = wallTrack(m);
  if (!sep || !w) return exitPlaneIntegrals(s);
  const from = sep.column;
  const out = columnIntegrals(s, from, m.nozzleRows);
  const { p } = primitives(s);
  for (let i = from; i < w.exit; i++) {
    const a = i === from ? m.zc[i] : m.zf[i], b = m.zf[i + 1];
    const ring = Math.PI * (lineRadius(m, i, w.row + 1, b) ** 2 - lineRadius(m, i, w.row + 1, a) ** 2);
    out.pressure += (p[w.row * m.nx + i] - s.Pa) * ring;
  }
  out.thrust = out.momentum + out.pressure;
  return out;
}

/** Mass, momentum and pressure through the exit plane (last nozzle column). */
export function exitPlaneIntegrals(s: FlowState): PlaneIntegrals | null {
  const m = s.mesh;
  if (m.exitColumn === undefined || m.nozzleRows === undefined) return null;
  return columnIntegrals(s, m.exitColumn - 1, m.nozzleRows);
}

/** Mass flow at an axial station. Up to the exit plane, only the gas inside the nozzle counts. */
export function massFlowAt(s: FlowState, z: number): number {
  const m = s.mesh, i = columnAt(m, z);
  const inside = m.exitColumn !== undefined && i < m.exitColumn;
  return columnIntegrals(s, i, inside ? m.nozzleRows : undefined).mdot;
}

export type ConvergenceState =
  | 'starting' | 'converging' | 'converged' | 'stalled' | 'diverging' | 'unsteady';

export interface ConvergenceReport {
  state: ConvergenceState;
  orders: number;        // decades of residual drop from the early peak
  slope: number;         // decades per 1000 samples over the recent window
  label: string;
}

/**
 * Classify a log10 residual history (normalized by the early peak).
 * Steady: converged when the drop reaches `tolOrders`; stalled when the recent
 * trend is flat but above tolerance. Transient: 'unsteady' is the expected
 * state once started (the residual tracks real time variation).
 */
export function classifyConvergence(
  history: number[], mode: 'steady' | 'transient', tolOrders = 3,
): ConvergenceReport {
  const n = history.length;
  if (n < 20) return { state: 'starting', orders: 0, slope: 0, label: 'Starting' };
  const last = history[n - 1];
  if (!Number.isFinite(last)) return { state: 'diverging', orders: 0, slope: 0, label: 'Diverged (non-finite)' };
  const orders = -last;
  const w = Math.max(10, Math.floor(n * 0.2));
  const recent = history.slice(n - w);
  // least-squares slope of the recent window, per 1000 samples
  let sx = 0, sy = 0, sxx = 0, sxy = 0;
  for (let q = 0; q < recent.length; q++) {
    sx += q; sy += recent[q]; sxx += q * q; sxy += q * recent[q];
  }
  const den = recent.length * sxx - sx * sx;
  const slope = den ? ((recent.length * sxy - sx * sy) / den) * 1000 : 0;
  if (mode === 'transient') {
    // the residual is |∂ρ/∂t|: during start-up it grows with the physics
    return { state: 'unsteady', orders, slope, label: 'Time-accurate run' };
  }
  if (last > 0.5) return { state: 'diverging', orders, slope, label: 'Diverging' };
  if (orders >= tolOrders) return { state: 'converged', orders, slope, label: `Converged (${orders.toFixed(1)} decades)` };
  if (slope < -0.2) return { state: 'converging', orders, slope, label: `Converging (${orders.toFixed(1)} decades)` };
  if (slope > 0.5) return { state: 'diverging', orders, slope, label: 'Residual rising' };
  return {
    state: 'stalled', orders, slope,
    label: `Stalled at ${orders.toFixed(1)} decades — unsteady flow (e.g. plume shear layers)`,
  };
}

/** Radius of the wall (node line) at z for body-fitted meshes. */
export function wallRadiusAt(m: Mesh, z: number): number | null {
  if (m.nozzleRows === undefined) return null;
  const i = columnAt(m, z);
  return lineRadius(m, i, m.nozzleRows, z);
}
