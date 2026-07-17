/**
 * Axisymmetric compressible Euler solver (finite volume).
 *
 * Conserved state U = [rho, rho·u, rho·v, E] on a uniform z–r grid (u axial,
 * v radial), ideal gas. Cylindrical geometry enters through the standard
 * source-term form S = −(1/r)·[rho·v, rho·u·v, rho·v², v·(E+p)], so fluxes use
 * plain Cartesian face areas. MUSCL (minmod) reconstruction of primitives,
 * Rusanov flux, Heun RK2 in time, CFL-limited global dt, positivity floors.
 *
 * Boundaries: axis mirror at r=0 (v sign flip), stair-step slip walls from the
 * `solid` mask, reservoir cells (`inflow`) held at chamber stagnation state —
 * mass flow is NOT imposed, it self-selects by choking. Far-field edges use
 * zero-gradient extrapolation for outflow and ambient ghost for inflow.
 *
 * Pure TypeScript + typed arrays; no DOM. The Euler equations need finite
 * back-pressure, so callers should clamp hard vacuum (see MIN_AMBIENT_P).
 */

export const MIN_AMBIENT_P = 100; // Pa

export interface Grid2D {
  nx: number; ny: number;
  dz: number; dr: number;
  z0: number;                 // world z of the left face (for overlays)
  solid: Uint8Array;          // 1 = wall cell (excluded from the fluid)
  inflow: Uint8Array;         // 1 = reservoir cell held at stagnation state
}

export interface SimConfig {
  gamma: number; R: number;
  P0: number; T0: number;     // reservoir (chamber) stagnation state
  Pa: number; Ta: number;     // ambient
  viscous?: boolean;          // operator-split effective-viscosity model
  kinematicViscosity?: number;// effective nu, m^2/s (physical + unresolved mixing)
  prandtl?: number;           // momentum/thermal diffusivity ratio
}

const RHO_FLOOR = 1e-5;
const P_FLOOR = 1e-2;

export function prim2cons(
  rho: number, u: number, v: number, p: number, gamma: number,
  R: Float32Array, MU: Float32Array, MV: Float32Array, E: Float32Array, k: number,
): void {
  R[k] = rho;
  MU[k] = rho * u;
  MV[k] = rho * v;
  E[k] = p / (gamma - 1) + 0.5 * rho * (u * u + v * v);
}

const minmod = (a: number, b: number): number =>
  a * b <= 0 ? 0 : (Math.abs(a) < Math.abs(b) ? a : b);

export class Sim {
  readonly grid: Grid2D;
  readonly cfg: SimConfig;
  t = 0;
  steps = 0;

  // conserved
  rho: Float32Array; mu: Float32Array; mv: Float32Array; E: Float32Array;
  // primitives (scratch, refreshed per stage)
  private pr: Float32Array; private pu: Float32Array;
  private pv: Float32Array; private pp: Float32Array;
  // minmod slopes per primitive per direction
  private szr: Float32Array; private szu: Float32Array; private szv: Float32Array; private szp: Float32Array;
  private srr: Float32Array; private sru: Float32Array; private srv: Float32Array; private srp: Float32Array;
  // RK stage storage
  private r0: Float32Array; private mu0: Float32Array; private mv0: Float32Array; private E0: Float32Array;
  private dR: Float32Array; private dMU: Float32Array; private dMV: Float32Array; private dE: Float32Array;

  private maxWave = 1;
  private readonly paEff: number;
  private readonly rhoAmb: number;

  constructor(grid: Grid2D, cfg: SimConfig) {
    this.grid = grid;
    this.cfg = cfg;
    const n = grid.nx * grid.ny;
    const f = () => new Float32Array(n);
    this.rho = f(); this.mu = f(); this.mv = f(); this.E = f();
    this.pr = f(); this.pu = f(); this.pv = f(); this.pp = f();
    this.szr = f(); this.szu = f(); this.szv = f(); this.szp = f();
    this.srr = f(); this.sru = f(); this.srv = f(); this.srp = f();
    this.r0 = f(); this.mu0 = f(); this.mv0 = f(); this.E0 = f();
    this.dR = f(); this.dMU = f(); this.dMV = f(); this.dE = f();

    this.paEff = Math.max(cfg.Pa, MIN_AMBIENT_P);
    this.rhoAmb = this.paEff / (cfg.R * cfg.Ta);

    for (let k = 0; k < n; k++) {
      prim2cons(this.rhoAmb, 0, 0, this.paEff, cfg.gamma, this.rho, this.mu, this.mv, this.E, k);
    }
    this.imposeInflow();
  }

  private imposeInflow(): void {
    const { inflow } = this.grid;
    const { P0, T0, R, gamma } = this.cfg;
    const rho0 = P0 / (R * T0);
    for (let k = 0; k < inflow.length; k++) {
      if (inflow[k]) prim2cons(rho0, 5, 0, P0, gamma, this.rho, this.mu, this.mv, this.E, k);
    }
  }

  /**
   * Navier-Stokes-lite correction. Diffuses axial/radial velocity and static
   * temperature on the axisymmetric R-Z mesh, with no-slip velocity and
   * adiabatic temperature at solid cells. This intentionally omits the full
   * compressible stress tensor and reacting transport; it is an inexpensive
   * sub-grid model for laptop visualization, not a high-fidelity CFD closure.
   */
  private applyViscousLite(dt: number): void {
    if (!this.cfg.viscous) return;
    const nu = Math.max(0, this.cfg.kinematicViscosity ?? 1.5e-3);
    if (nu === 0) return;

    this.toPrim();
    const { nx, ny, dz, dr, solid, inflow } = this.grid;
    const { gamma, R } = this.cfg;
    const invDz2 = 1 / (dz * dz), invDr2 = 1 / (dr * dr);
    const prandtl = Math.max(0.2, this.cfg.prandtl ?? 0.72);
    const alpha = nu / prandtl;
    const stableDt = 0.22 / (Math.max(nu, alpha) * (invDz2 + invDr2));
    const h = Math.min(dt, stableDt);
    const cv = R / (gamma - 1);

    // dR is free after the RK stage; use it as a static-temperature scratch.
    for (let k = 0; k < nx * ny; k++) {
      this.dR[k] = this.pp[k] / (Math.max(this.pr[k], RHO_FLOOR) * R);
      this.dMU[k] = this.mu[k];
      this.dMV[k] = this.mv[k];
      this.dE[k] = this.E[k];
    }

    for (let j = 0; j < ny; j++) {
      const radius = (j + 0.5) * dr;
      for (let i = 0; i < nx; i++) {
        const k = j * nx + i;
        if (solid[k] || inflow[k]) continue;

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

        const axisU = (uT - uB) / (2 * radius * dr);
        const axisV = (vT - vB) / (2 * radius * dr) - v / (radius * radius);
        const axisT = (tT - tB) / (2 * radius * dr);
        const lapU = (uL - 2 * u + uR) * invDz2 + (uB - 2 * u + uT) * invDr2 + axisU;
        const lapV = (vL - 2 * v + vR) * invDz2 + (vB - 2 * v + vT) * invDr2 + axisV;
        const lapT = (tL - 2 * temp + tR) * invDz2
          + (tB - 2 * temp + tT) * invDr2 + axisT;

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

  /** cons -> prim with positivity floors; tracks max wave speed for the CFL dt. */
  private toPrim(): void {
    const { gamma } = this.cfg;
    const n = this.grid.nx * this.grid.ny;
    let wmax = 1;
    for (let k = 0; k < n; k++) {
      let rho = this.rho[k];
      if (!(rho > RHO_FLOOR)) rho = RHO_FLOOR;
      const u = this.mu[k] / rho, v = this.mv[k] / rho;
      const ke = 0.5 * rho * (u * u + v * v);
      let p = (gamma - 1) * (this.E[k] - ke);
      if (!(p > P_FLOOR)) { p = P_FLOOR; this.E[k] = p / (gamma - 1) + ke; }
      this.rho[k] = rho;
      this.pr[k] = rho; this.pu[k] = u; this.pv[k] = v; this.pp[k] = p;
      const w = Math.sqrt(u * u + v * v) + Math.sqrt(gamma * p / rho);
      if (w > wmax) wmax = w;
    }
    this.maxWave = wmax;
  }

  /** Minmod slopes; zero next to solids/edges (locally first-order, robust). */
  private slopes(): void {
    const { nx, ny, solid } = this.grid;
    const sl = (
      arr: Float32Array, out: Float32Array, k: number, km: number, kp: number,
      okm: boolean, okp: boolean,
    ) => {
      out[k] = okm && okp ? minmod(arr[k] - arr[km], arr[kp] - arr[k]) : 0;
    };
    for (let j = 0; j < ny; j++) {
      for (let i = 0; i < nx; i++) {
        const k = j * nx + i;
        if (solid[k]) continue;
        const zm = i > 0 && !solid[k - 1], zp = i < nx - 1 && !solid[k + 1];
        sl(this.pr, this.szr, k, k - 1, k + 1, zm, zp);
        sl(this.pu, this.szu, k, k - 1, k + 1, zm, zp);
        sl(this.pv, this.szv, k, k - 1, k + 1, zm, zp);
        sl(this.pp, this.szp, k, k - 1, k + 1, zm, zp);
        const rm = j > 0 && !solid[k - nx], rp = j < ny - 1 && !solid[k + nx];
        sl(this.pr, this.srr, k, k - nx, k + nx, rm, rp);
        sl(this.pu, this.sru, k, k - nx, k + nx, rm, rp);
        sl(this.pv, this.srv, k, k - nx, k + nx, rm, rp);
        sl(this.pp, this.srp, k, k - nx, k + nx, rm, rp);
      }
    }
  }

  /** Accumulate −∇·F + S into dR/dMU/dMV/dE (per unit volume). */
  private rhs(): void {
    const { nx, ny, dz, dr, solid } = this.grid;
    const { gamma } = this.cfg;
    const g1 = gamma - 1;
    this.dR.fill(0); this.dMU.fill(0); this.dMV.fill(0); this.dE.fill(0);

    // Rusanov flux for a face with left/right primitive states.
    // dir=0: z-face (normal velocity u); dir=1: r-face (normal velocity v).
    const flux = (
      rL: number, uL: number, vL: number, pL: number,
      rR: number, uR: number, vR: number, pR: number,
      dir: 0 | 1, out: Float64Array,
    ) => {
      const qL = dir === 0 ? uL : vL, qR = dir === 0 ? uR : vR;
      const EL = pL / g1 + 0.5 * rL * (uL * uL + vL * vL);
      const ER = pR / g1 + 0.5 * rR * (uR * uR + vR * vR);
      const s = Math.max(
        Math.abs(qL) + Math.sqrt(gamma * pL / rL),
        Math.abs(qR) + Math.sqrt(gamma * pR / rR),
      );
      // physical fluxes
      const f0L = rL * qL, f0R = rR * qR;
      let f1L, f1R, f2L, f2R;
      if (dir === 0) {
        f1L = rL * uL * uL + pL; f1R = rR * uR * uR + pR;
        f2L = rL * uL * vL;      f2R = rR * uR * vR;
      } else {
        f1L = rL * uL * vL;      f1R = rR * uR * vR;
        f2L = rL * vL * vL + pL; f2R = rR * vR * vR + pR;
      }
      const f3L = qL * (EL + pL), f3R = qR * (ER + pR);
      out[0] = 0.5 * (f0L + f0R) - 0.5 * s * (rR - rL);
      out[1] = 0.5 * (f1L + f1R) - 0.5 * s * (rR * uR - rL * uL);
      out[2] = 0.5 * (f2L + f2R) - 0.5 * s * (rR * vR - rL * vL);
      out[3] = 0.5 * (f3L + f3R) - 0.5 * s * (ER - EL);
    };
    const F = new Float64Array(4);

    // --- z-direction faces ---------------------------------------------------
    for (let j = 0; j < ny; j++) {
      for (let i = 0; i <= nx; i++) {
        const kL = j * nx + (i - 1), kR = j * nx + i;
        const hasL = i > 0 && !solid[kL], hasR = i < nx && !solid[kR];
        if (!hasL && !hasR) continue;
        let rL, uL, vL, pL, rR, uR, vR, pR;
        if (hasL && hasR) {
          rL = this.pr[kL] + 0.5 * this.szr[kL]; uL = this.pu[kL] + 0.5 * this.szu[kL];
          vL = this.pv[kL] + 0.5 * this.szv[kL]; pL = this.pp[kL] + 0.5 * this.szp[kL];
          rR = this.pr[kR] - 0.5 * this.szr[kR]; uR = this.pu[kR] - 0.5 * this.szu[kR];
          vR = this.pv[kR] - 0.5 * this.szv[kR]; pR = this.pp[kR] - 0.5 * this.szp[kR];
        } else if (hasR) {
          // left neighbor is solid or the domain edge
          rR = this.pr[kR]; uR = this.pu[kR]; vR = this.pv[kR]; pR = this.pp[kR];
          if (i === 0) {
            if (this.grid.inflow[kR] || uR <= 1) {
              rL = rR; uL = uR; vL = vR; pL = pR; // reservoir or upstream outflow
            } else {
              rL = this.rhoAmb; uL = 0; vL = 0; pL = this.paEff; // ambient enters
            }
          } else if (solid[kL]) {             // slip wall: mirror, flip normal velocity
            rL = rR; uL = -uR; vL = vR; pL = pR;
          } else { rL = rR; uL = uR; vL = vR; pL = pR; }
        } else {
          rL = this.pr[kL]; uL = this.pu[kL]; vL = this.pv[kL]; pL = this.pp[kL];
          if (i === nx) {                      // right domain edge
            if (uL >= -1) { rR = rL; uR = uL; vR = vL; pR = pL; }        // outflow
            else { rR = this.rhoAmb; uR = 0; vR = 0; pR = this.paEff; } // ambient in
          } else {                             // solid to the right: slip wall
            rR = rL; uR = -uL; vR = vL; pR = pL;
          }
        }
        if (rL < RHO_FLOOR) rL = RHO_FLOOR; if (rR < RHO_FLOOR) rR = RHO_FLOOR;
        if (pL < P_FLOOR) pL = P_FLOOR; if (pR < P_FLOOR) pR = P_FLOOR;
        flux(rL, uL, vL, pL, rR, uR, vR, pR, 0, F);
        if (hasL) {
          this.dR[kL] -= F[0] / dz; this.dMU[kL] -= F[1] / dz;
          this.dMV[kL] -= F[2] / dz; this.dE[kL] -= F[3] / dz;
        }
        if (hasR) {
          this.dR[kR] += F[0] / dz; this.dMU[kR] += F[1] / dz;
          this.dMV[kR] += F[2] / dz; this.dE[kR] += F[3] / dz;
        }
      }
    }

    // --- r-direction faces ---------------------------------------------------
    for (let j = 0; j <= ny; j++) {
      for (let i = 0; i < nx; i++) {
        const kB = (j - 1) * nx + i, kT = j * nx + i;
        const hasB = j > 0 && !solid[kB], hasT = j < ny && !solid[kT];
        if (!hasB && !hasT) continue;
        let rL, uL, vL, pL, rR, uR, vR, pR; // L = below face, R = above face
        if (hasB && hasT) {
          rL = this.pr[kB] + 0.5 * this.srr[kB]; uL = this.pu[kB] + 0.5 * this.sru[kB];
          vL = this.pv[kB] + 0.5 * this.srv[kB]; pL = this.pp[kB] + 0.5 * this.srp[kB];
          rR = this.pr[kT] - 0.5 * this.srr[kT]; uR = this.pu[kT] - 0.5 * this.sru[kT];
          vR = this.pv[kT] - 0.5 * this.srv[kT]; pR = this.pp[kT] - 0.5 * this.srp[kT];
        } else if (hasT) {
          rR = this.pr[kT]; uR = this.pu[kT]; vR = this.pv[kT]; pR = this.pp[kT];
          // axis (j=0): mirror with v flipped — same form as a slip wall
          rL = rR; uL = uR; vL = -vR; pL = pR;
        } else {
          rL = this.pr[kB]; uL = this.pu[kB]; vL = this.pv[kB]; pL = this.pp[kB];
          if (j === ny) {                      // top domain edge
            if (vL >= -1) { rR = rL; uR = uL; vR = vL; pR = pL; }
            else { rR = this.rhoAmb; uR = 0; vR = 0; pR = this.paEff; }
          } else {
            rR = rL; uR = uL; vR = -vL; pR = pL;
          }
        }
        if (rL < RHO_FLOOR) rL = RHO_FLOOR; if (rR < RHO_FLOOR) rR = RHO_FLOOR;
        if (pL < P_FLOOR) pL = P_FLOOR; if (pR < P_FLOOR) pR = P_FLOOR;
        flux(rL, uL, vL, pL, rR, uR, vR, pR, 1, F);
        if (hasB) {
          this.dR[kB] -= F[0] / dr; this.dMU[kB] -= F[1] / dr;
          this.dMV[kB] -= F[2] / dr; this.dE[kB] -= F[3] / dr;
        }
        if (hasT) {
          this.dR[kT] += F[0] / dr; this.dMU[kT] += F[1] / dr;
          this.dMV[kT] += F[2] / dr; this.dE[kT] += F[3] / dr;
        }
      }
    }

    // --- axisymmetric geometric source S = −(1/r)[ρv, ρuv, ρv², v(E+p)] ------
    for (let j = 0; j < ny; j++) {
      const rc = (j + 0.5) * dr;
      for (let i = 0; i < nx; i++) {
        const k = j * nx + i;
        if (solid[k]) continue;
        const rho = this.pr[k], u = this.pu[k], v = this.pv[k], p = this.pp[k];
        const Ek = p / g1 + 0.5 * rho * (u * u + v * v);
        const inv = 1 / rc;
        this.dR[k] -= rho * v * inv;
        this.dMU[k] -= rho * u * v * inv;
        this.dMV[k] -= rho * v * v * inv;
        this.dE[k] -= v * (Ek + p) * inv;
      }
    }
  }

  /** Advance n steps. Returns the last dt. */
  step(n: number, cfl = 0.4): number {
    const { nx, ny, dz, dr } = this.grid;
    const cells = nx * ny;
    let dt = 0;
    for (let s = 0; s < n; s++) {
      this.toPrim();
      dt = (cfl * Math.min(dz, dr)) / this.maxWave;

      this.r0.set(this.rho); this.mu0.set(this.mu);
      this.mv0.set(this.mv); this.E0.set(this.E);

      // stage 1
      this.slopes();
      this.rhs();
      for (let k = 0; k < cells; k++) {
        this.rho[k] += dt * this.dR[k]; this.mu[k] += dt * this.dMU[k];
        this.mv[k] += dt * this.dMV[k]; this.E[k] += dt * this.dE[k];
      }
      this.imposeInflow();

      // stage 2 (Heun average)
      this.toPrim();
      this.slopes();
      this.rhs();
      for (let k = 0; k < cells; k++) {
        this.rho[k] = 0.5 * this.r0[k] + 0.5 * (this.rho[k] + dt * this.dR[k]);
        this.mu[k] = 0.5 * this.mu0[k] + 0.5 * (this.mu[k] + dt * this.dMU[k]);
        this.mv[k] = 0.5 * this.mv0[k] + 0.5 * (this.mv[k] + dt * this.dMV[k]);
        this.E[k] = 0.5 * this.E0[k] + 0.5 * (this.E[k] + dt * this.dE[k]);
      }
      this.imposeInflow();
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
    const n = this.grid.nx * this.grid.ny;
    const m = out ?? new Float32Array(n);
    for (let k = 0; k < n; k++) {
      if (this.grid.solid[k]) { m[k] = 0; continue; }
      const rho = Math.max(this.rho[k], RHO_FLOOR);
      const u = this.mu[k] / rho, v = this.mv[k] / rho;
      const p = Math.max((gamma - 1) * (this.E[k] - 0.5 * rho * (u * u + v * v)), P_FLOOR);
      m[k] = Math.sqrt((u * u + v * v) / (gamma * p / rho));
    }
    return m;
  }

  /** Static pressure field, Pa. */
  pressure(out?: Float32Array): Float32Array {
    const { gamma } = this.cfg;
    const n = this.grid.nx * this.grid.ny;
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
    const n = this.grid.nx * this.grid.ny;
    const m = this.pressure(out);
    for (let k = 0; k < n; k++) {
      m[k] = m[k] / (this.cfg.R * Math.max(this.rho[k], RHO_FLOOR));
    }
    return m;
  }

  /** Mass flow through grid column i: 2π ∫ ρ·u·r dr over fluid cells, kg/s. */
  massFlowAtColumn(i: number): number {
    const { nx, ny, dr, solid } = this.grid;
    let sum = 0;
    for (let j = 0; j < ny; j++) {
      const k = j * nx + i;
      if (solid[k]) continue;
      sum += this.mu[k] * (j + 0.5) * dr * dr;
    }
    return 2 * Math.PI * sum;
  }
}
