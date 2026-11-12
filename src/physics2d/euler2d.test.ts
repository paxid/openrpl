import { describe, it, expect } from 'vitest';
import { Sim, prim2cons, type Grid2D, type SimConfig } from './euler2d';

function openGrid(nx: number, ny: number, dz: number, dr: number): Grid2D {
  return {
    nx, ny, dz, dr, z0: 0,
    solid: new Uint8Array(nx * ny),
    inflow: new Uint8Array(nx * ny),
  };
}

describe('Sod shock tube (exact Riemann validation, gamma=1.4)', () => {
  // Planar problem: uniform in r, v=0 — the axisymmetric source vanishes and the
  // scheme must reproduce the classic solution: rarefaction, contact, shock.
  const nx = 400, ny = 4;
  const grid = openGrid(nx, ny, 1 / nx, 0.01);
  const cfg: SimConfig = { gamma: 1.4, R: 287, P0: 1, T0: 1, Pa: 0.1, Ta: 1, farField: 'transmissive' };
  const sim = new Sim(grid, cfg);
  for (let j = 0; j < ny; j++) {
    for (let i = 0; i < nx; i++) {
      const x = (i + 0.5) / nx;
      const [rho, p] = x < 0.5 ? [1.0, 1.0] : [0.125, 0.1];
      prim2cons(rho, 0, 0, p, cfg.gamma, sim.rho, sim.mu, sim.mv, sim.E, j * nx + i);
    }
  }
  while (sim.t < 0.15) sim.step(10, 0.4);
  const rowAt = (x: number) => sim.rho[1 * nx + Math.round(x * nx - 0.5)];

  it('leaves the far field untouched', () => {
    expect(rowAt(0.15)).toBeCloseTo(1.0, 2);
    expect(rowAt(0.9)).toBeCloseTo(0.125, 2);
  });
  it('gets the star-region density left of the contact (exact 0.42632)', () => {
    expect(Math.abs(rowAt(0.55) - 0.42632)).toBeLessThan(0.03);
  });
  it('gets the post-shock density (exact 0.26557)', () => {
    expect(Math.abs(rowAt(0.70) - 0.26557)).toBeLessThan(0.025);
  });
  it('gets the star-region velocity (exact 0.92745)', () => {
    const idx = 1 * nx + Math.round(0.70 * nx - 0.5);
    const u = sim.mu[idx] / sim.rho[idx];
    expect(Math.abs(u - 0.92745)).toBeLessThan(0.06);
  });
  it('shock has propagated to ~0.763 (speed 1.7522)', () => {
    // density halfway between post-shock and ambient marks the front
    let front = 0;
    for (let i = nx - 1; i > 0; i--) {
      if (sim.rho[1 * nx + i] > 0.19) { front = (i + 0.5) / nx; break; }
    }
    expect(Math.abs(front - 0.7628)).toBeLessThan(0.02);
  });
});

describe('freestream preservation (axisymmetric sources active)', () => {
  it('uniform quiescent ambient stays uniform', () => {
    const grid = openGrid(60, 20, 0.01, 0.005);
    const cfg: SimConfig = { gamma: 1.22, R: 356, P0: 7e6, T0: 3500, Pa: 101325, Ta: 300 };
    const sim = new Sim(grid, cfg); // initializes to ambient everywhere (no inflow cells)
    const rho0 = sim.rho[0];
    sim.step(100, 0.4);
    for (let k = 0; k < grid.nx * grid.ny; k++) {
      expect(Math.abs(sim.rho[k] - rho0) / rho0).toBeLessThan(1e-3);
      expect(Math.abs(sim.mu[k])).toBeLessThan(1e-1);
      expect(Math.abs(sim.mv[k])).toBeLessThan(1e-1);
    }
  });

  it('lets upstream-moving exterior flow leave without a reflected wall impulse', () => {
    const grid = openGrid(40, 4, 0.01, 0.01);
    const cfg: SimConfig = {
      gamma: 1.4, R: 287, P0: 103320, T0: 300, Pa: 103320, Ta: 300,
    };
    const sim = new Sim(grid, cfg);
    for (let k = 0; k < grid.nx * grid.ny; k++) {
      prim2cons(1.2, -100, 0, 103320, cfg.gamma, sim.rho, sim.mu, sim.mv, sim.E, k);
    }
    sim.step(1, 0.4);
    expect(Math.abs(sim.rho[grid.nx] - 1.2)).toBeLessThan(1e-4);
    expect(sim.mu[grid.nx]).toBeLessThan(-119.9);
  });
});

describe('viscous-lite transport', () => {
  it('adds momentum diffusion to a shear layer without destabilizing density', () => {
    const grid = openGrid(48, 24, 0.01, 0.01);
    const base: SimConfig = { gamma: 1.4, R: 287, P0: 1e5, T0: 300, Pa: 1e5, Ta: 300 };
    const euler = new Sim(grid, base);
    const viscous = new Sim(grid, {
      ...base, viscous: true, kinematicViscosity: 0.02, prandtl: 0.72,
    });
    for (const sim of [euler, viscous]) {
      for (let j = 0; j < grid.ny; j++) {
        for (let i = 0; i < grid.nx; i++) {
          const velocity = j < grid.ny / 2 ? 120 : -120;
          prim2cons(1.2, velocity, 0, 1e5, base.gamma,
            sim.rho, sim.mu, sim.mv, sim.E, j * grid.nx + i);
        }
      }
    }
    euler.step(12, 0.35);
    viscous.step(12, 0.35);
    const kinetic = (sim: Sim) => {
      let total = 0;
      for (let k = 0; k < grid.nx * grid.ny; k++) total += sim.mu[k] * sim.mu[k] / sim.rho[k];
      return total;
    };
    expect(kinetic(viscous)).toBeLessThan(kinetic(euler));
    for (const rho of viscous.rho) expect(Number.isFinite(rho) && rho > 0).toBe(true);
  });
});
