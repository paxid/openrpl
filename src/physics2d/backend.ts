import { Sim, type SimConfig } from './euler2d';
import type { Mesh } from './mesh';

/**
 * A solver the worker can drive: the CPU reference (Sim) or the WebGPU path.
 * Both advance the same scheme on the same mesh; the GPU path may be async.
 */
export interface SolverBackend {
  readonly kind: 'cpu' | 'gpu';
  readonly t: number;
  readonly steps: number;
  readonly residualNormalized: number;
  readonly residualHistory: number[];
  readonly residualStride: number;
  readonly ambientPressure: number;
  /** GPU path: scaled max difference from the CPU reference at startup. */
  readonly selfCheckError?: number;
  /** Advance for roughly budgetMs of wall time (or at most maxSteps). Returns steps taken. */
  advance(budgetMs: number, cfl: number, maxSteps: number): number | Promise<number>;
  /** Copy the conserved state into the given arrays. */
  readState(rho: Float32Array, mu: Float32Array, mv: Float32Array, E: Float32Array): void | Promise<void>;
  /** Live throttle: reservoir stagnation pressure. */
  setP0(p0: number): void;
  dispose(): void;
}

export class CpuBackend implements SolverBackend {
  readonly kind = 'cpu' as const;
  private readonly sim: Sim;

  constructor(mesh: Mesh, cfg: SimConfig) {
    this.sim = new Sim(mesh, { ...cfg });
  }

  get t() { return this.sim.t; }
  get steps() { return this.sim.steps; }
  get residualNormalized() { return this.sim.residualNormalized; }
  get residualHistory() { return this.sim.residualHistory; }
  get residualStride() { return this.sim.residualStride; }
  get ambientPressure() { return this.sim.ambientPressure; }

  advance(budgetMs: number, cfl: number, maxSteps: number): number {
    const t0 = performance.now();
    let n = 0;
    while (n < maxSteps && performance.now() - t0 < budgetMs) {
      this.sim.step(1, cfl);
      n++;
    }
    return n;
  }

  readState(rho: Float32Array, mu: Float32Array, mv: Float32Array, E: Float32Array): void {
    rho.set(this.sim.rho); mu.set(this.sim.mu); mv.set(this.sim.mv); E.set(this.sim.E);
  }

  setP0(p0: number): void { this.sim.cfg.P0 = p0; }

  dispose(): void { /* nothing to release */ }
}
