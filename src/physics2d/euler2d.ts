/**
 * Axisymmetric compressible Euler solver (finite volume), CPU reference path.
 *
 * Conserved state U = [ρ, ρu, ρv, E] (u axial, v radial), ideal gas, on the
 * column-wise body-fitted mesh in ./mesh. Conservative axisymmetric form:
 *
 *   d(U·V)/dt = −Σ_faces F·n A + (0, 0, p·A_rz, 0)
 *
 * with exact per-radian volumes V and face areas A = ∫ r ds, so mass, axial
 * momentum and energy are conserved to round-off and a uniform-pressure field
 * is preserved exactly. Sloped faces evaluate the flux in face-normal
 * coordinates; walls are exact slip faces along the contour.
 *
 * Scheme: MUSCL reconstruction of primitives (selectable limiter, first-order
 * fallback when a face state loses positivity), HLLC or Rusanov flux,
 * SSP-RK2/RK3, global (transient) or local (steady) time stepping. Optionally
 * the wall layer stalls where a real boundary layer would separate.
 *
 * Boundaries: axis (zero-area faces), slip walls, reservoir cells (inflow
 * mask) acting as a total-pressure inlet, far field (supersonic outflow
 * extrapolates, subsonic outflow holds p = Pa, inflow enters as quiescent
 * ambient). Pure TypeScript + typed arrays; no DOM.
 */
import { separationThreshold } from '../physics/separation';
import { toMesh, type Grid2D, type Mesh } from './mesh';

export type { Grid2D, Mesh } from './mesh';

export const MIN_AMBIENT_P = 100; // Pa
export const SOLVER_VERSION = '2.3';

export type FluxScheme = 'hllc' | 'rusanov';
export type Limiter = 'minmod' | 'vanleer' | 'mc' | 'superbee';
export type RunMode = 'transient' | 'steady';

export interface SimConfig {
  gamma: number; R: number;
  P0: number; T0: number;     // reservoir (chamber) stagnation state
  Pa: number; Ta: number;     // ambient
  viscous?: boolean;          // operator-split effective-viscosity model
  kinematicViscosity?: number;// effective nu, m^2/s (physical + unresolved mixing)
  prandtl?: number;           // momentum/thermal diffusivity ratio
  flux?: FluxScheme;          // default 'hllc'
  order?: 1 | 2;              // default 2
  limiter?: Limiter;          // default 'vanleer'
  rk?: 2 | 3;                 // default 2
  mode?: RunMode;             // default 'transient'
  startRamp?: number;         // s; reservoir ramps Pa→P0 (transient only); 0 = impulsive
  farField?: 'pressure' | 'transmissive'; // default 'pressure'
  separation?: boolean;       // stall the wall layer where the flow would leave the wall
}

const RHO_FLOOR = 1e-5;
const P_FLOOR = 1e-2;

/**
 * Separation model, both per wave crossing of a wall cell: share of momentum the
 * stalled layer loses, and most cells its front moves. Set against the wall
 * pressures in NASA TM X-83; a stronger stall adds a false pressure spike.
 */
export const STALL_RATE = 0.045;
export const STALL_TRACK = 0.1;

export function prim2cons(
  rho: number, u: number, v: number, p: number, gamma: number,
  R: Float32Array, MU: Float32Array, MV: Float32Array, E: Float32Array, k: number,
): void {
  R[k] = rho;
  MU[k] = rho * u;
  MV[k] = rho * v;
  E[k] = p / (gamma - 1) + 0.5 * rho * (u * u + v * v);
}

// Slope limiters on left/right one-sided derivatives.
export const LIMITERS: Record<Limiter, (a: number, b: number) => number> = {
  minmod: (a, b) => (a * b <= 0 ? 0 : Math.abs(a) < Math.abs(b) ? a : b),
  vanleer: (a, b) => (a * b <= 0 ? 0 : (2 * a * b) / (a + b)),
  mc: (a, b) => {
    if (a * b <= 0) return 0;
    const m = Math.min(2 * Math.abs(a), 2 * Math.abs(b), 0.5 * Math.abs(a + b));
    return a > 0 ? m : -m;
  },
  superbee: (a, b) => {
    if (a * b <= 0) return 0;
    const aa = Math.abs(a), bb = Math.abs(b);
    const m = Math.max(Math.min(2 * aa, bb), Math.min(aa, 2 * bb));
    return a > 0 ? m : -m;
  },
};

const smoothstep = (x: number): number => {
  const t = Math.min(1, Math.max(0, x));
  return t * t * (3 - 2 * t);
};

export class Sim {
  readonly grid: Mesh;
  readonly cfg: SimConfig;
  t = 0;
  steps = 0;
  /** RMS of ∂ρ/∂t over fluid cells at the last step, and its log10 history. */
  residual = 0;
  residualRef = 0;
  readonly residualHistory: number[] = [];
  residualStride = 1;

  // conserved
  rho: Float32Array; mu: Float32Array; mv: Float32Array; E: Float32Array;
  // primitives (scratch, refreshed per stage)
  private pr: Float32Array; private pu: Float32Array;
  private pv: Float32Array; private pp: Float32Array;
  // half-cell reconstruction increments, i (axial) and j (radial) directions
  private szr: Float32Array; private szu: Float32Array; private szv: Float32Array; private szp: Float32Array;
  private srr: Float32Array; private sru: Float32Array; private srv: Float32Array; private srp: Float32Array;
  // RK storage
  private r0: Float32Array; private mu0: Float32Array; private mv0: Float32Array; private E0: Float32Array;
  private r1: Float32Array; private mu1: Float32Array; private mv1: Float32Array; private E1: Float32Array;
  private dR: Float32Array; private dMU: Float32Array; private dMV: Float32Array; private dE: Float32Array;
  private dtLocal: Float32Array;
  private waveZ: Float32Array;
  private waveR: Float32Array;

  private readonly invVol: Float64Array;
  private readonly invDz: Float64Array;
  private readonly invHr: Float64Array;
  private readonly hzc: Float64Array;   // centre spacing to the next column
  private readonly fluidCount: number;
  private readonly lim: (a: number, b: number) => number;
  private readonly inflowCells: Int32Array;
  private readonly inflowDonor: Int32Array;

  private readonly paEff: number;
  private readonly rhoAmb: number;
  private readonly F = new Float64Array(4);
  private readonly ghost = new Float64Array(4);
  private cflNow = 0.4;
  private readonly wall: WallTrack | null;
  /** Column (fractional) where the wall layer starts to stall; the exit column when attached. */
  separation = Infinity;

  constructor(grid: Grid2D | Mesh, cfg: SimConfig) {
    this.grid = toMesh(grid);
    this.cfg = cfg;
    const g = this.grid;
    const { nx, ny } = g;
    const n = nx * ny;
    const f = () => new Float32Array(n);
    this.rho = f(); this.mu = f(); this.mv = f(); this.E = f();
    this.pr = f(); this.pu = f(); this.pv = f(); this.pp = f();
    this.szr = f(); this.szu = f(); this.szv = f(); this.szp = f();
    this.srr = f(); this.sru = f(); this.srv = f(); this.srp = f();
    this.r0 = f(); this.mu0 = f(); this.mv0 = f(); this.E0 = f();
    this.r1 = f(); this.mu1 = f(); this.mv1 = f(); this.E1 = f();
    this.dR = f(); this.dMU = f(); this.dMV = f(); this.dE = f();
    this.dtLocal = f(); this.waveZ = f(); this.waveR = f();

    this.invVol = g.vol.map((v) => (v > 0 ? 1 / v : 0));
    this.invDz = g.dz.map((d) => 1 / d);
    this.invHr = g.hr.map((h) => (h > 0 ? 1 / h : 0));
    this.hzc = new Float64Array(nx);
    for (let i = 0; i < nx - 1; i++) this.hzc[i] = g.zc[i + 1] - g.zc[i];

    let fluid = 0;
    for (let k = 0; k < n; k++) if (!g.solid[k] && !g.inflow[k]) fluid++;
    this.fluidCount = Math.max(1, fluid);
    const cells: number[] = [], donors: number[] = [];
    for (let j = 0; j < ny; j++) {
      let donor = -1;
      for (let i = 0; i < nx; i++) {
        const k = j * nx + i;
        if (!g.solid[k] && !g.inflow[k]) { donor = k; break; }
      }
      for (let i = 0; i < nx; i++) {
        const k = j * nx + i;
        if (g.inflow[k]) { cells.push(k); donors.push(donor); }
      }
    }
    this.inflowCells = Int32Array.from(cells);
    this.inflowDonor = Int32Array.from(donors);
    this.lim = LIMITERS[cfg.limiter ?? 'vanleer'];

    this.paEff = Math.max(cfg.Pa, MIN_AMBIENT_P);
    this.rhoAmb = this.paEff / (cfg.R * cfg.Ta);
    for (let k = 0; k < n; k++) {
      prim2cons(this.rhoAmb, 0, 0, this.paEff, cfg.gamma, this.rho, this.mu, this.mv, this.E, k);
    }
    this.imposeInflow();
    this.wall = cfg.separation ? wallTrack(g) : null;
    if (this.wall) this.separation = this.wall.exit;
  }

  /** Ambient pressure actually used (vacuum is clamped to MIN_AMBIENT_P). */
  get ambientPressure(): number { return this.paEff; }

  /** Reservoir stagnation pressure now, including the start ramp. */
  inflowPressure(): number {
    const { P0, startRamp, mode } = this.cfg;
    if (mode === 'steady' || !startRamp || startRamp <= 0) return P0;
    return this.paEff + (P0 - this.paEff) * smoothstep(this.t / startRamp);
  }

  /**
   * Total-pressure inlet: reservoir cells carry the axial velocity of the first
   * interior cell in their row, with static T and p from (P0, T0) along an
   * isentrope. Holding them at rest instead would make the outflow pass through
   * an unsteady rarefaction that loses stagnation pressure (≈10 % here).
   */
  private imposeInflow(): void {
    const { T0, R, gamma } = this.cfg;
    const p0 = Math.max(this.inflowPressure(), this.paEff);
    const cp = (gamma * R) / (gamma - 1);
    const uMax = 0.9 * Math.sqrt((2 * gamma * R * T0) / (gamma + 1)); // M < ~0.9
    const ex = gamma / (gamma - 1);
    for (let n = 0; n < this.inflowCells.length; n++) {
      const k = this.inflowCells[n], d = this.inflowDonor[n];
      let u = d >= 0 ? this.mu[d] / Math.max(this.rho[d], RHO_FLOOR) : 0;
      if (!(u > 0)) u = 0;
      if (u > uMax) u = uMax;
      const T = T0 - (u * u) / (2 * cp);
      const p = p0 * Math.pow(T / T0, ex);
      prim2cons(p / (R * T), u, 0, p, gamma, this.rho, this.mu, this.mv, this.E, k);
    }
  }

  /**
   * Navier–Stokes-lite correction: diffuses velocity and static temperature
   * with no-slip velocity and adiabatic temperature at solid cells. An
   * inexpensive sub-grid model for visualization, not a full stress tensor.
   */
  private applyViscousLite(dtGlobal: number): void {
    if (!this.cfg.viscous) return;
    const nu = Math.max(0, this.cfg.kinematicViscosity ?? 1.5e-3);
    if (nu === 0) return;

    this.toPrim();
    const { nx, ny, solid, inflow, rc, hr, dz } = this.grid;
    const { gamma, R } = this.cfg;
    const prandtl = Math.max(0.2, this.cfg.prandtl ?? 0.72);
    const alpha = nu / prandtl;
    const cv = R / (gamma - 1);
    const steady = this.cfg.mode === 'steady';

    // dR is free after the RK stages; use it as a static-temperature scratch.
    for (let k = 0; k < nx * ny; k++) {
      this.dR[k] = this.pp[k] / (Math.max(this.pr[k], RHO_FLOOR) * R);
      this.dMU[k] = this.mu[k];
      this.dMV[k] = this.mv[k];
      this.dE[k] = this.E[k];
    }

    for (let j = 0; j < ny; j++) {
      for (let i = 0; i < nx; i++) {
        const k = j * nx + i;
        if (solid[k] || inflow[k]) continue;
        const radius = rc[k];
        const hL = i > 0 ? this.hzc[i - 1] : dz[i];
        const hR = i < nx - 1 ? this.hzc[i] : dz[i];
        const hB = j > 0 ? radius - rc[k - nx] : 2 * radius;
        const hT = j < ny - 1 ? rc[k + nx] - radius : hr[k];
        const stable = 0.22 / (Math.max(nu, alpha) * (1 / (hL * hR) + 1 / (hB * hT)));
        const h = Math.min(steady ? this.cflNow * this.dtLocal[k] : dtGlobal, stable);

        const u = this.pu[k], v = this.pv[k], temp = this.dR[k];
        const left = i > 0 ? k - 1 : -1;
        const right = i < nx - 1 ? k + 1 : -1;
        const below = j > 0 ? k - nx : -1;
        const above = j < ny - 1 ? k + nx : -1;

        const uL = left >= 0 && !solid[left] ? this.pu[left] : left >= 0 ? 0 : u;
        const uR = right >= 0 && !solid[right] ? this.pu[right] : right >= 0 ? 0 : u;
        const uB = below >= 0 && !solid[below] ? this.pu[below] : below >= 0 ? 0 : u;
        const uT = above >= 0 && !solid[above] ? this.pu[above] : above >= 0 ? 0 : u;
        const vL = left >= 0 && !solid[left] ? this.pv[left] : left >= 0 ? 0 : v;
        const vR = right >= 0 && !solid[right] ? this.pv[right] : right >= 0 ? 0 : v;
        const vB = below >= 0 && !solid[below] ? this.pv[below] : below >= 0 ? 0 : -v;
        const vT = above >= 0 && !solid[above] ? this.pv[above] : above >= 0 ? 0 : v;
        const tL = left >= 0 && !solid[left] ? this.dR[left] : temp;
        const tR = right >= 0 && !solid[right] ? this.dR[right] : temp;
        const tB = below >= 0 && !solid[below] ? this.dR[below] : temp;
        const tT = above >= 0 && !solid[above] ? this.dR[above] : temp;

        const d2z = (a: number, c: number, b: number) =>
          (2 / (hL + hR)) * ((b - c) / hR - (c - a) / hL);
        const d2r = (a: number, c: number, b: number) =>
          (2 / (hB + hT)) * ((b - c) / hT - (c - a) / hB);
        const d1r = (a: number, b: number) => (b - a) / (hB + hT);

        const lapU = d2z(uL, u, uR) + d2r(uB, u, uT) + d1r(uB, uT) / radius;
        const lapV = d2z(vL, v, vR) + d2r(vB, v, vT) + d1r(vB, vT) / radius - v / (radius * radius);
        const lapT = d2z(tL, temp, tR) + d2r(tB, temp, tT) + d1r(tB, tT) / radius;

        const rho = this.pr[k];
        const nextU = u + h * nu * lapU;
        const nextV = v + h * nu * lapV;
        const nextT = Math.max(1, temp + h * alpha * lapT);
        this.dMU[k] = rho * nextU;
        this.dMV[k] = rho * nextV;
        this.dE[k] = rho * cv * nextT + 0.5 * rho * (nextU * nextU + nextV * nextV);
      }
    }

    this.mu.set(this.dMU);
    this.mv.set(this.dMV);
    this.E.set(this.dE);
  }

  /**
   * Inviscid gas clings to an overexpanded wall long after a real boundary
   * layer has let go. This stalls the wall-adjacent row downstream of one
   * moving front, so ambient air can work its way in and lift the jet. The
   * front seeks the station where wall pressure just ahead of it equals the
   * measured separation pressure (Schmucker), and rests at the exit, doing
   * nothing, when no station falls that low.
   */
  private applySeparation(dtGlobal: number): void {
    if (!this.wall) return;
    const { row, throat, exit } = this.wall;
    const { gamma, mode } = this.cfg;
    const { rho, mu, mv, E } = this;
    const base = row * this.grid.nx;
    // this step, in units of the time a wave needs to cross the cell
    const crossing = (k: number) => (mode === 'steady' ? this.cflNow : dtGlobal / this.dtLocal[k]);
    let low = 2; // lowest wall pressure over separation pressure on the attached stretch
    for (let i = throat; i < Math.min(exit, this.separation); i++) {
      const k = base + i, d = Math.max(rho[k], RHO_FLOOR);
      const q2 = (mu[k] * mu[k] + mv[k] * mv[k]) / (d * d);
      const p = Math.max((gamma - 1) * (E[k] - 0.5 * d * q2), P_FLOOR);
      const M = Math.sqrt((q2 * d) / (gamma * p));
      if (M > 1) low = Math.min(low, p / (this.paEff * separationThreshold('schmucker', M)));
      else if (i > throat + 3) break;
    }
    const at = base + Math.min(exit - 1, Math.floor(this.separation));
    const pull = Math.max(-1, Math.min(1, 4 * (low - 1)));
    this.separation = Math.min(exit, Math.max(throat + 2, this.separation + STALL_TRACK * crossing(at) * pull));
    for (let i = Math.floor(this.separation); i < exit; i++) {
      const k = base + i;
      const keep = 1 - STALL_RATE * crossing(k) * Math.min(1, i + 1 - this.separation);
      mu[k] *= keep; mv[k] *= keep;
    }
  }

  /** cons → prim with positivity floors. */
  private toPrim(): void {
    const { gamma } = this.cfg;
    const { nx, ny } = this.grid;
    for (let j = 0; j < ny; j++) {
      for (let i = 0; i < nx; i++) {
        const k = j * nx + i;
        let rho = this.rho[k];
        if (!(rho > RHO_FLOOR)) rho = RHO_FLOOR;
        const u = this.mu[k] / rho, v = this.mv[k] / rho;
        const ke = 0.5 * rho * (u * u + v * v);
        let p = (gamma - 1) * (this.E[k] - ke);
        if (!(p > P_FLOOR)) { p = P_FLOOR; this.E[k] = p / (gamma - 1) + ke; }
        this.rho[k] = rho;
        this.pr[k] = rho; this.pu[k] = u; this.pv[k] = v; this.pp[k] = p;
      }
    }
  }

  /**
   * Each cell's CFL-stable step (without the CFL factor) into dtLocal; returns
   * the global minimum. With local time stepping a cell also heeds the wave
   * speeds of its neighbours: cold gas at rest would otherwise take a step many
   * times too long just as a strong start-up shock arrives through its face.
   */
  private stepSizes(): number {
    const { gamma, mode } = this.cfg;
    const { nx, ny, solid } = this.grid;
    const { pr, pu, pv, pp, waveZ, waveR, dtLocal } = this;
    for (let k = 0; k < nx * ny; k++) {
      const c = solid[k] ? 0 : Math.sqrt((gamma * pp[k]) / pr[k]);
      waveZ[k] = solid[k] ? 0 : Math.abs(pu[k]) + c;
      waveR[k] = solid[k] ? 0 : Math.abs(pv[k]) + c;
    }
    let dtMin = Infinity;
    for (let j = 0; j < ny; j++) {
      for (let i = 0; i < nx; i++) {
        const k = j * nx + i;
        if (solid[k]) continue;
        let a = waveZ[k], b = waveR[k];
        if (mode === 'steady') {
          if (i > 0) a = Math.max(a, waveZ[k - 1]);
          if (i < nx - 1) a = Math.max(a, waveZ[k + 1]);
          if (j > 0) b = Math.max(b, waveR[k - nx]);
          if (j < ny - 1) b = Math.max(b, waveR[k + nx]);
        }
        const dt = 1 / (a * this.invDz[i] + b * this.invHr[k]);
        dtLocal[k] = dt;
        if (dt < dtMin) dtMin = dt;
      }
    }
    return dtMin;
  }

  /** Limited half-cell increments in index directions; zero next to solids/edges. */
  private slopes(): void {
    const { nx, ny, solid, rc, dz, hr } = this.grid;
    if ((this.cfg.order ?? 2) === 1) {
      this.szr.fill(0); this.szu.fill(0); this.szv.fill(0); this.szp.fill(0);
      this.srr.fill(0); this.sru.fill(0); this.srv.fill(0); this.srp.fill(0);
      return;
    }
    const lim = this.lim;
    const pr = this.pr, pu = this.pu, pv = this.pv, pp = this.pp;
    for (let j = 0; j < ny; j++) {
      for (let i = 0; i < nx; i++) {
        const k = j * nx + i;
        if (solid[k]) continue;
        const zm = i > 0 && !solid[k - 1], zp = i < nx - 1 && !solid[k + 1];
        if (zm && zp) {
          const a = 1 / this.hzc[i - 1], b = 1 / this.hzc[i], half = 0.5 * dz[i];
          this.szr[k] = half * lim((pr[k] - pr[k - 1]) * a, (pr[k + 1] - pr[k]) * b);
          this.szu[k] = half * lim((pu[k] - pu[k - 1]) * a, (pu[k + 1] - pu[k]) * b);
          this.szv[k] = half * lim((pv[k] - pv[k - 1]) * a, (pv[k + 1] - pv[k]) * b);
          this.szp[k] = half * lim((pp[k] - pp[k - 1]) * a, (pp[k + 1] - pp[k]) * b);
        } else {
          this.szr[k] = 0; this.szu[k] = 0; this.szv[k] = 0; this.szp[k] = 0;
        }
        const rm = j > 0 && !solid[k - nx], rp = j < ny - 1 && !solid[k + nx];
        if (rm && rp) {
          const a = 1 / (rc[k] - rc[k - nx]), b = 1 / (rc[k + nx] - rc[k]), half = 0.5 * hr[k];
          this.srr[k] = half * lim((pr[k] - pr[k - nx]) * a, (pr[k + nx] - pr[k]) * b);
          this.sru[k] = half * lim((pu[k] - pu[k - nx]) * a, (pu[k + nx] - pu[k]) * b);
          this.srv[k] = half * lim((pv[k] - pv[k - nx]) * a, (pv[k + nx] - pv[k]) * b);
          this.srp[k] = half * lim((pp[k] - pp[k - nx]) * a, (pp[k + nx] - pp[k]) * b);
        } else {
          this.srr[k] = 0; this.sru[k] = 0; this.srv[k] = 0; this.srp[k] = 0;
        }
      }
    }
  }

  /**
   * Numerical flux through a face, in face coordinates (normal velocity n,
   * tangential t). Writes [mass, normal momentum, tangential momentum, energy].
   */
  private flux(
    rL: number, nL: number, tL: number, pL: number,
    rR: number, nR: number, tR: number, pR: number,
  ): void {
    const g = this.cfg.gamma, g1 = g - 1;
    const F = this.F;
    const EL = pL / g1 + 0.5 * rL * (nL * nL + tL * tL);
    const ER = pR / g1 + 0.5 * rR * (nR * nR + tR * tR);
    const cL = Math.sqrt((g * pL) / rL), cR = Math.sqrt((g * pR) / rR);

    if (this.cfg.flux === 'rusanov') {
      const s = Math.max(Math.abs(nL) + cL, Math.abs(nR) + cR);
      F[0] = 0.5 * (rL * nL + rR * nR) - 0.5 * s * (rR - rL);
      F[1] = 0.5 * (rL * nL * nL + pL + rR * nR * nR + pR) - 0.5 * s * (rR * nR - rL * nL);
      F[2] = 0.5 * (rL * nL * tL + rR * nR * tR) - 0.5 * s * (rR * tR - rL * tL);
      F[3] = 0.5 * (nL * (EL + pL) + nR * (ER + pR)) - 0.5 * s * (ER - EL);
      return;
    }

    // HLLC (Toro) with Davis wave-speed estimates.
    const SL = Math.min(nL - cL, nR - cR);
    const SR = Math.max(nL + cL, nR + cR);
    if (SL >= 0) {
      F[0] = rL * nL; F[1] = rL * nL * nL + pL; F[2] = rL * nL * tL; F[3] = nL * (EL + pL);
      return;
    }
    if (SR <= 0) {
      F[0] = rR * nR; F[1] = rR * nR * nR + pR; F[2] = rR * nR * tR; F[3] = nR * (ER + pR);
      return;
    }
    const mL = rL * (SL - nL), mR = rR * (SR - nR);
    const SM = (pR - pL + nL * mL - nR * mR) / (mL - mR);
    if (SM >= 0) {
      const c = mL / (SL - SM);
      F[0] = rL * nL + SL * (c - rL);
      F[1] = rL * nL * nL + pL + SL * (c * SM - rL * nL);
      F[2] = rL * nL * tL + SL * (c * tL - rL * tL);
      F[3] = nL * (EL + pL) + SL * (c * (EL / rL + (SM - nL) * (SM + pL / mL)) - EL);
    } else {
      const c = mR / (SR - SM);
      F[0] = rR * nR + SR * (c - rR);
      F[1] = rR * nR * nR + pR + SR * (c * SM - rR * nR);
      F[2] = rR * nR * tR + SR * (c * tR - rR * tR);
      F[3] = nR * (ER + pR) + SR * (c * (ER / rR + (SM - nR) * (SM + pR / mR)) - ER);
    }
  }

  /** Far-field ghost for an interior state with outward-normal velocity un. */
  private farGhost(r: number, un: number, ut: number, p: number): Float64Array {
    const out = this.ghost;
    if (this.cfg.farField === 'transmissive') {
      out[0] = r; out[1] = un; out[2] = ut; out[3] = p;
      return out;
    }
    if (un >= -1) {
      const c = Math.sqrt((this.cfg.gamma * p) / r);
      out[0] = r; out[1] = un; out[2] = ut;
      out[3] = un >= c ? p : this.paEff; // supersonic: extrapolate; subsonic: p = Pa
    } else {
      out[0] = this.rhoAmb; out[1] = 0; out[2] = 0; out[3] = this.paEff;
    }
    return out;
  }

  /** Accumulate the conservative residual into dR/dMU/dMV/dE (per unit volume). */
  private rhs(): void {
    const g = this.grid;
    const { nx, ny, solid, inflow, axA, rdA, rdNz, rdNr, area } = g;
    this.dR.fill(0); this.dMU.fill(0); this.dMV.fill(0); this.dE.fill(0);
    const F = this.F;
    const pr = this.pr, pu = this.pu, pv = this.pv, pp = this.pp;
    const dR = this.dR, dMU = this.dMU, dMV = this.dMV, dE = this.dE;

    // --- axial faces (normal +z): face (i, j) between columns i−1 and i -------
    for (let j = 0; j < ny; j++) {
      for (let i = 0; i <= nx; i++) {
        const kL = j * nx + (i - 1), kR = j * nx + i;
        const hasL = i > 0 && !solid[kL], hasR = i < nx && !solid[kR];
        if (!hasL && !hasR) continue;
        const A = axA[j * (nx + 1) + i];
        if (A <= 0) continue;
        let rL: number, uL: number, vL: number, pL: number;
        let rR: number, uR: number, vR: number, pR: number;
        if (hasL && hasR) {
          rL = pr[kL] + this.szr[kL]; uL = pu[kL] + this.szu[kL];
          vL = pv[kL] + this.szv[kL]; pL = pp[kL] + this.szp[kL];
          rR = pr[kR] - this.szr[kR]; uR = pu[kR] - this.szu[kR];
          vR = pv[kR] - this.szv[kR]; pR = pp[kR] - this.szp[kR];
          if (!(rL > RHO_FLOOR && pL > P_FLOOR && rR > RHO_FLOOR && pR > P_FLOOR)) {
            rL = pr[kL]; uL = pu[kL]; vL = pv[kL]; pL = pp[kL];
            rR = pr[kR]; uR = pu[kR]; vR = pv[kR]; pR = pp[kR];
          }
        } else if (hasR) {
          rR = pr[kR]; uR = pu[kR]; vR = pv[kR]; pR = pp[kR];
          if (i === 0) {
            if (inflow[kR]) { rL = rR; uL = uR; vL = vR; pL = pR; }
            else {
              const gh = this.farGhost(rR, -uR, vR, pR);
              rL = gh[0]; uL = -gh[1]; vL = gh[2]; pL = gh[3];
            }
          } else { rL = rR; uL = -uR; vL = vR; pL = pR; } // wall (base face)
        } else {
          rL = pr[kL]; uL = pu[kL]; vL = pv[kL]; pL = pp[kL];
          if (i === nx) {
            const gh = this.farGhost(rL, uL, vL, pL);
            rR = gh[0]; uR = gh[1]; vR = gh[2]; pR = gh[3];
          } else { rR = rL; uR = -uL; vR = vL; pR = pL; } // wall
        }
        this.flux(rL, uL, vL, pL, rR, uR, vR, pR);
        const m = F[0] * A, fz = F[1] * A, fr = F[2] * A, e = F[3] * A;
        if (hasL) { dR[kL] -= m; dMU[kL] -= fz; dMV[kL] -= fr; dE[kL] -= e; }
        if (hasR) { dR[kR] += m; dMU[kR] += fz; dMV[kR] += fr; dE[kR] += e; }
      }
    }

    // --- radial faces: face (i, j) below row j, normal toward +j --------------
    for (let j = 1; j <= ny; j++) {           // j = 0 is the axis: zero area
      for (let i = 0; i < nx; i++) {
        const kB = (j - 1) * nx + i, kT = j * nx + i;
        const hasB = !solid[kB], hasT = j < ny && !solid[kT];
        if (!hasB && !hasT) continue;
        const f = j * nx + i;
        const A = rdA[f];
        if (A <= 0) continue;
        const nz = rdNz[f], nr = rdNr[f];
        let rB: number, nB: number, tB: number, pB: number;
        let rT: number, nT: number, tT: number, pT: number;
        if (hasB && hasT) {
          rB = pr[kB] + this.srr[kB]; pB = pp[kB] + this.srp[kB];
          let u = pu[kB] + this.sru[kB], v = pv[kB] + this.srv[kB];
          nB = u * nz + v * nr; tB = -u * nr + v * nz;
          rT = pr[kT] - this.srr[kT]; pT = pp[kT] - this.srp[kT];
          u = pu[kT] - this.sru[kT]; v = pv[kT] - this.srv[kT];
          nT = u * nz + v * nr; tT = -u * nr + v * nz;
          if (!(rB > RHO_FLOOR && pB > P_FLOOR && rT > RHO_FLOOR && pT > P_FLOOR)) {
            rB = pr[kB]; pB = pp[kB];
            nB = pu[kB] * nz + pv[kB] * nr; tB = -pu[kB] * nr + pv[kB] * nz;
            rT = pr[kT]; pT = pp[kT];
            nT = pu[kT] * nz + pv[kT] * nr; tT = -pu[kT] * nr + pv[kT] * nz;
          }
        } else if (hasT) {
          rT = pr[kT]; pT = pp[kT];
          nT = pu[kT] * nz + pv[kT] * nr; tT = -pu[kT] * nr + pv[kT] * nz;
          rB = rT; nB = -nT; tB = tT; pB = pT;     // wall below: slip
        } else {
          rB = pr[kB]; pB = pp[kB];
          nB = pu[kB] * nz + pv[kB] * nr; tB = -pu[kB] * nr + pv[kB] * nz;
          if (j === ny) {
            const gh = this.farGhost(rB, nB, tB, pB);
            rT = gh[0]; nT = gh[1]; tT = gh[2]; pT = gh[3];
          } else { rT = rB; nT = -nB; tT = tB; pT = pB; } // wall above: slip
        }
        this.flux(rB, nB, tB, pB, rT, nT, tT, pT);
        const m = F[0] * A, e = F[3] * A;
        const fz = (F[1] * nz - F[2] * nr) * A, fr = (F[1] * nr + F[2] * nz) * A;
        if (hasB) { dR[kB] -= m; dMU[kB] -= fz; dMV[kB] -= fr; dE[kB] -= e; }
        if (hasT) { dR[kT] += m; dMU[kT] += fz; dMV[kT] += fr; dE[kT] += e; }
      }
    }

    // --- hoop pressure source and volume scaling -----------------------------
    const invVol = this.invVol;
    for (let k = 0; k < nx * ny; k++) {
      if (solid[k]) continue;
      const iv = invVol[k];
      dR[k] *= iv; dMU[k] *= iv; dE[k] *= iv;
      dMV[k] = (dMV[k] + pp[k] * area[k]) * iv;
    }
  }

  private recordResidual(): void {
    const { solid, inflow } = this.grid;
    let sum = 0;
    for (let k = 0; k < this.dR.length; k++) {
      if (solid[k] || inflow[k]) continue;
      const d = this.dR[k];
      sum += d * d;
    }
    const rms = Math.sqrt(sum / this.fluidCount);
    this.residual = rms;
    if (this.steps < 50) this.residualRef = Math.max(this.residualRef, rms);
    if (this.steps % this.residualStride === 0) {
      const ref = this.residualRef || rms || 1;
      this.residualHistory.push(Math.log10(Math.max(rms / ref, 1e-16)));
      if (this.residualHistory.length > 4096) {
        for (let i = 0; i < 2048; i++) this.residualHistory[i] = this.residualHistory[2 * i];
        this.residualHistory.length = 2048;
        this.residualStride *= 2;
      }
    }
  }

  /** Normalized residual (1 = early-run peak). */
  get residualNormalized(): number {
    return this.residualRef > 0 ? this.residual / this.residualRef : 1;
  }

  /** U ← a·U0 + b·(U_in + dt·L), with per-cell dt in steady mode. */
  private combine(
    a: number, b: number, dtGlobal: number, local: boolean,
    inR: Float32Array, inMU: Float32Array, inMV: Float32Array, inE: Float32Array,
  ): void {
    const n = this.rho.length;
    const cfl = this.cflNow;
    for (let k = 0; k < n; k++) {
      const dt = local ? cfl * this.dtLocal[k] : dtGlobal;
      this.rho[k] = a * this.r0[k] + b * (inR[k] + dt * this.dR[k]);
      this.mu[k] = a * this.mu0[k] + b * (inMU[k] + dt * this.dMU[k]);
      this.mv[k] = a * this.mv0[k] + b * (inMV[k] + dt * this.dMV[k]);
      this.E[k] = a * this.E0[k] + b * (inE[k] + dt * this.dE[k]);
    }
  }

  /** Advance n steps. Returns the last (global) dt. */
  step(n: number, cfl = 0.4): number {
    const steady = this.cfg.mode === 'steady';
    const rk = this.cfg.rk ?? 2;
    this.cflNow = cfl;
    let dt = 0;
    for (let s = 0; s < n; s++) {
      this.toPrim();
      dt = cfl * this.stepSizes();
      this.r0.set(this.rho); this.mu0.set(this.mu);
      this.mv0.set(this.mv); this.E0.set(this.E);

      // stage 1: U1 = U0 + dt L(U0)
      this.slopes();
      this.rhs();
      this.recordResidual();
      this.combine(0, 1, dt, steady, this.r0, this.mu0, this.mv0, this.E0);
      this.imposeInflow();

      this.toPrim();
      this.slopes();
      this.rhs();
      this.r1.set(this.rho); this.mu1.set(this.mu); this.mv1.set(this.mv); this.E1.set(this.E);
      if (rk === 2) {
        // U = ½U0 + ½(U1 + dt L(U1))
        this.combine(0.5, 0.5, dt, steady, this.r1, this.mu1, this.mv1, this.E1);
      } else {
        // SSP-RK3 (Shu–Osher)
        this.combine(0.75, 0.25, dt, steady, this.r1, this.mu1, this.mv1, this.E1);
        this.imposeInflow();
        this.toPrim();
        this.slopes();
        this.rhs();
        this.r1.set(this.rho); this.mu1.set(this.mu); this.mv1.set(this.mv); this.E1.set(this.E);
        this.combine(1 / 3, 2 / 3, dt, steady, this.r1, this.mu1, this.mv1, this.E1);
      }
      this.imposeInflow();
      this.applySeparation(dt);
      this.applyViscousLite(dt);
      this.imposeInflow();

      this.t += dt;
      this.steps++;
    }
    return dt;
  }

  /** Local Mach number field (solid cells report 0). */
  mach(out?: Float32Array): Float32Array {
    const { gamma } = this.cfg;
    const n = this.rho.length;
    const m = out ?? new Float32Array(n);
    for (let k = 0; k < n; k++) {
      if (this.grid.solid[k]) { m[k] = 0; continue; }
      const rho = Math.max(this.rho[k], RHO_FLOOR);
      const u = this.mu[k] / rho, v = this.mv[k] / rho;
      const p = Math.max((gamma - 1) * (this.E[k] - 0.5 * rho * (u * u + v * v)), P_FLOOR);
      m[k] = Math.sqrt((u * u + v * v) / ((gamma * p) / rho));
    }
    return m;
  }

  /** Static pressure field, Pa. */
  pressure(out?: Float32Array): Float32Array {
    const { gamma } = this.cfg;
    const n = this.rho.length;
    const m = out ?? new Float32Array(n);
    for (let k = 0; k < n; k++) {
      const rho = Math.max(this.rho[k], RHO_FLOOR);
      const u = this.mu[k] / rho, v = this.mv[k] / rho;
      m[k] = Math.max((gamma - 1) * (this.E[k] - 0.5 * rho * (u * u + v * v)), P_FLOOR);
    }
    return m;
  }

  /** Static temperature field, K. */
  temperature(out?: Float32Array): Float32Array {
    const m = this.pressure(out);
    for (let k = 0; k < m.length; k++) {
      m[k] = m[k] / (this.cfg.R * Math.max(this.rho[k], RHO_FLOOR));
    }
    return m;
  }

  /** Mass flow through cell column i: Σ ρu·(cross-section area), kg/s. */
  massFlowAtColumn(i: number): number {
    const { nx, ny, solid, csArea } = this.grid;
    let sum = 0;
    for (let j = 0; j < ny; j++) {
      const k = j * nx + i;
      if (solid[k]) continue;
      sum += this.mu[k] * csArea[k];
    }
    return sum;
  }
}

export interface WallTrack { row: number; throat: number; exit: number }

/** Wall-adjacent row of the nozzle with its throat and first column past the exit. */
export function wallTrack(m: Mesh): WallTrack | null {
  if (m.nozzleRows === undefined || m.exitColumn === undefined) return null;
  const row = m.nozzleRows - 1;
  let throat = 0;
  for (let i = 1; i < m.exitColumn; i++) if (m.rc[row * m.nx + i] < m.rc[row * m.nx + throat]) throat = i;
  return { row, throat, exit: m.exitColumn };
}
