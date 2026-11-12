import type { Mesh } from './mesh';

/** Everything needed to derive display fields from a conserved-state snapshot. */
export interface FlowState {
  mesh: Mesh;
  rho: Float32Array; mu: Float32Array; mv: Float32Array; E: Float32Array;
  gamma: number; R: number;
  Pa: number; Ta: number;       // ambient (Pa already clamped as the solver used it)
  P0: number; T0: number;       // reservoir stagnation state
  t: number; steps: number;
}

export type FieldId =
  | 'mach' | 'pressure' | 'pratio' | 'temperature' | 'density' | 'speed'
  | 'u' | 'v' | 'schlieren' | 'vorticity' | 'ptotal' | 'ttotal' | 'entropy';

export type ScaleKind = 'linear' | 'log' | 'diverging' | 'schlieren';
export type ColormapId =
  | 'turbo' | 'inferno' | 'magma' | 'viridis' | 'shockxray' | 'schlieren' | 'diverging' | 'coolwarm';

export interface FieldDef {
  id: FieldId;
  label: string;
  short: string;
  unit: string;
  scale: ScaleKind;
  colormap: ColormapId;
  describe: string;
}

export const FIELDS: FieldDef[] = [
  { id: 'mach', label: 'Mach number', short: 'MACH', unit: '', scale: 'linear', colormap: 'turbo',
    describe: 'Local flow speed over local speed of sound. 1 at the throat when choked.' },
  { id: 'pressure', label: 'Static pressure', short: 'PRESSURE', unit: 'Pa', scale: 'log', colormap: 'inferno',
    describe: 'Static pressure on a log scale: chamber, expansion, and shock compressions.' },
  { id: 'pratio', label: 'Pressure / ambient', short: 'P/Pa', unit: '', scale: 'diverging', colormap: 'diverging',
    describe: 'Static pressure relative to ambient: warm = compressed, blue = expanded.' },
  { id: 'temperature', label: 'Static temperature', short: 'TEMP', unit: 'K', scale: 'linear', colormap: 'inferno',
    describe: 'Static temperature; drops as the gas expands through the nozzle.' },
  { id: 'density', label: 'Density', short: 'DENSITY', unit: 'kg/m³', scale: 'log', colormap: 'shockxray',
    describe: 'Density on a log scale — the classic shock-diamond view.' },
  { id: 'speed', label: 'Velocity magnitude', short: '|V|', unit: 'm/s', scale: 'linear', colormap: 'viridis',
    describe: 'Speed of the gas.' },
  { id: 'u', label: 'Axial velocity', short: 'U', unit: 'm/s', scale: 'linear', colormap: 'coolwarm',
    describe: 'Velocity along the axis; negative values mark recirculation.' },
  { id: 'v', label: 'Radial velocity', short: 'V', unit: 'm/s', scale: 'linear', colormap: 'coolwarm',
    describe: 'Velocity away from (+) or toward (−) the axis.' },
  { id: 'schlieren', label: 'Density gradient (schlieren)', short: 'SCHLIEREN', unit: 'kg/m⁴', scale: 'schlieren', colormap: 'schlieren',
    describe: 'Numerical schlieren |∇ρ|: shocks, expansion fans, and shear layers stand out.' },
  { id: 'vorticity', label: 'Vorticity', short: 'VORTICITY', unit: '1/s', scale: 'linear', colormap: 'coolwarm',
    describe: 'Local rotation ∂v/∂z − ∂u/∂r: shear layers and the startup vortex ring.' },
  { id: 'ptotal', label: 'Total pressure', short: 'P0', unit: 'Pa', scale: 'log', colormap: 'magma',
    describe: 'Stagnation pressure; it drops across shocks, so losses show up here.' },
  { id: 'ttotal', label: 'Total temperature', short: 'T0', unit: 'K', scale: 'linear', colormap: 'inferno',
    describe: 'Stagnation temperature: hot exhaust vs entrained ambient air.' },
  { id: 'entropy', label: 'Entropy (relative)', short: 'ENTROPY', unit: 'J/(kg·K)', scale: 'linear', colormap: 'magma',
    describe: 'Entropy relative to the chamber gas: rises across shocks and in mixing.' },
];

export const fieldDef = (id: FieldId): FieldDef => FIELDS.find((f) => f.id === id)!;

const RHO_FLOOR = 1e-5;
const P_FLOOR = 1e-2;

export interface Primitives { r: Float32Array; u: Float32Array; v: Float32Array; p: Float32Array }

/** Primitive variables (ρ, u, v, p) for every cell. */
export function primitives(s: FlowState): Primitives {
  const n = s.rho.length;
  const r = new Float32Array(n), u = new Float32Array(n), v = new Float32Array(n), p = new Float32Array(n);
  const g1 = s.gamma - 1;
  for (let k = 0; k < n; k++) {
    const rho = Math.max(s.rho[k], RHO_FLOOR);
    const uu = s.mu[k] / rho, vv = s.mv[k] / rho;
    r[k] = rho; u[k] = uu; v[k] = vv;
    p[k] = Math.max(g1 * (s.E[k] - 0.5 * rho * (uu * uu + vv * vv)), P_FLOOR);
  }
  return { r, u, v, p };
}

/** Central difference of q in the column (axial) direction at cell k. */
function ddz(q: Float32Array, m: Mesh, i: number, j: number): number {
  const { nx, solid, zc } = m;
  const k = j * nx + i;
  const l = i > 0 && !solid[k - 1] ? k - 1 : k;
  const r = i < nx - 1 && !solid[k + 1] ? k + 1 : k;
  if (l === r) return 0;
  const zl = l === k ? zc[i] : zc[i - 1], zr = r === k ? zc[i] : zc[i + 1];
  return (q[r] - q[l]) / (zr - zl);
}

/** Central difference of q in the row (radial) direction at cell k. */
function ddr(q: Float32Array, m: Mesh, i: number, j: number, odd = false): number {
  const { nx, ny, solid, rc } = m;
  const k = j * nx + i;
  const t = j < ny - 1 && !solid[k + nx] ? k + nx : k;
  if (j === 0) {
    // axis: mirror image at −rc (q even, or odd for radial components)
    const qb = odd ? -q[k] : q[k];
    return (q[t] - qb) / (rc[t] + rc[k]);
  }
  const b = !solid[k - nx] ? k - nx : k;
  if (b === t) return 0;
  return (q[t] - q[b]) / (rc[t] - rc[b]);
}

/**
 * Compute a derived field into `out` (solid cells are written as NaN). Pass
 * `prims` to reuse primitives already computed for this state.
 */
export function computeField(id: FieldId, s: FlowState, out?: Float32Array, prims?: Primitives): Float32Array {
  const m = s.mesh;
  const n = m.nx * m.ny;
  const res = out ?? new Float32Array(n);
  const { r, u, v, p } = prims ?? primitives(s);
  const g = s.gamma, g1 = g - 1;
  const cp = (g * s.R) / g1;
  const sRef = Math.log(s.P0 / Math.pow(s.P0 / (s.R * s.T0), g)); // chamber gas
  for (let j = 0; j < m.ny; j++) {
    for (let i = 0; i < m.nx; i++) {
      const k = j * m.nx + i;
      if (m.solid[k]) { res[k] = NaN; continue; }
      const V2 = u[k] * u[k] + v[k] * v[k];
      const c2 = (g * p[k]) / r[k];
      let val: number;
      switch (id) {
        case 'mach': val = Math.sqrt(V2 / c2); break;
        case 'pressure': val = p[k]; break;
        case 'pratio': val = p[k] / s.Pa; break;
        case 'temperature': val = p[k] / (s.R * r[k]); break;
        case 'density': val = r[k]; break;
        case 'speed': val = Math.sqrt(V2); break;
        case 'u': val = u[k]; break;
        case 'v': val = v[k]; break;
        case 'schlieren': {
          const gz = ddz(r, m, i, j), gr = ddr(r, m, i, j);
          val = Math.sqrt(gz * gz + gr * gr);
          break;
        }
        case 'vorticity': val = ddz(v, m, i, j) - ddr(u, m, i, j); break;
        case 'ptotal': val = p[k] * Math.pow(1 + (0.5 * g1 * V2) / c2, g / g1); break;
        case 'ttotal': val = p[k] / (s.R * r[k]) + V2 / (2 * cp); break;
        case 'entropy': val = (s.R / g1) * (Math.log(p[k] / Math.pow(r[k], g)) - sRef); break;
      }
      res[k] = val;
    }
  }
  return res;
}

/** Robust range of a field over fluid cells (finite values), with percentile clipping. */
export function fieldRange(values: Float32Array, lo = 0.002, hi = 0.998): [number, number] {
  const finite: number[] = [];
  const stride = Math.max(1, Math.floor(values.length / 20000));
  for (let k = 0; k < values.length; k += stride) {
    const v = values[k];
    if (Number.isFinite(v)) finite.push(v);
  }
  if (finite.length === 0) return [0, 1];
  finite.sort((a, b) => a - b);
  const a = finite[Math.floor(lo * (finite.length - 1))];
  const b = finite[Math.ceil(hi * (finite.length - 1))];
  return a < b ? [a, b] : [a, a + 1];
}

/**
 * Map a field value to [0, 1] for a colormap. For 'log', the range is in raw
 * units (positive); for 'diverging', the value is a ratio around 1 spanning
 * ±decades; for 'schlieren', 1 − exp(−K·g/gRef) with gRef = range[1].
 */
export function makeScaler(kind: ScaleKind, range: [number, number], decades = 1.5) {
  const [a, b] = range;
  if (kind === 'log') {
    const la = Math.log10(Math.max(a, 1e-30)), lb = Math.log10(Math.max(b, a * 1.0001, 1e-30));
    return (x: number) => (Math.log10(Math.max(x, 1e-30)) - la) / (lb - la);
  }
  if (kind === 'diverging') {
    return (x: number) => 0.5 + 0.5 * Math.max(-1, Math.min(1, Math.log10(Math.max(x, 1e-30)) / decades));
  }
  if (kind === 'schlieren') {
    const K = 4;
    return (x: number) => 1 - Math.exp((-K * x) / Math.max(b, 1e-30));
  }
  return (x: number) => (x - a) / (b - a || 1);
}
