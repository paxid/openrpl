import { describe, it, expect } from 'vitest';
import { Sim, prim2cons, type SimConfig, type Limiter } from './euler2d';
import { meshFromFaces, buildMesh, DEFAULT_MESH, columnAt } from './mesh';
import { buildProfile, conicalPreset } from '../physics/geometry';
import { chokedMassFlow, RU } from '../physics/gas';
import { isaAtmosphere } from '../physics/atmosphere';
import { DEFAULT_CASE, meshSpecOf, resolveCase, simConfigOf } from '../studio/case';

const SOD: SimConfig = {
  gamma: 1.4, R: 287, P0: 1, T0: 1, Pa: 0.1, Ta: 1, farField: 'transmissive',
};

/** 1-D problem on a 2-row mesh with the given axial faces. */
function tube(zf: number[]) {
  const nx = zf.length - 1, ny = 2;
  return meshFromFaces(Float64Array.from(zf), Float64Array.from([0, 0.01, 0.02]),
    new Uint8Array(nx * ny), new Uint8Array(nx * ny));
}

function setSod(sim: Sim, split = 0.5) {
  const { nx, ny, zc } = sim.grid;
  for (let j = 0; j < ny; j++) {
    for (let i = 0; i < nx; i++) {
      const [rho, p] = zc[i] < split ? [1, 1] : [0.125, 0.1];
      prim2cons(rho, 0, 0, p, 1.4, sim.rho, sim.mu, sim.mv, sim.E, j * nx + i);
    }
  }
}

function sampleAt(sim: Sim, z: number): number {
  return sim.rho[columnAt(sim.grid, z)];
}

const uniform = (n: number) => Array.from({ length: n + 1 }, (_, i) => i / n);

describe('Sod accuracy across schemes (exact: ρ*L 0.42632, ρ2 0.26557)', () => {
  const cases: [string, Partial<SimConfig>][] = [
    ['HLLC + van Leer + RK2', { flux: 'hllc', limiter: 'vanleer', rk: 2 }],
    ['HLLC + MC + RK3', { flux: 'hllc', limiter: 'mc', rk: 3 }],
    ['HLLC + superbee', { flux: 'hllc', limiter: 'superbee' }],
    ['Rusanov + minmod', { flux: 'rusanov', limiter: 'minmod' }],
  ];
  for (const [label, opts] of cases) {
    it(label, () => {
      const sim = new Sim(tube(uniform(400)), { ...SOD, ...opts });
      setSod(sim);
      while (sim.t < 0.15) sim.step(10, 0.4);
      expect(Math.abs(sampleAt(sim, 0.55) - 0.42632)).toBeLessThan(0.03);
      expect(Math.abs(sampleAt(sim, 0.70) - 0.26557)).toBeLessThan(0.025);
    });
  }

  it('limiters all stay bounded (no new extrema)', () => {
    for (const limiter of ['minmod', 'vanleer', 'mc', 'superbee'] as Limiter[]) {
      const sim = new Sim(tube(uniform(200)), { ...SOD, limiter });
      setSod(sim);
      while (sim.t < 0.15) sim.step(10, 0.4);
      for (let i = 0; i < 200; i++) {
        expect(sim.rho[i]).toBeLessThanOrEqual(1.0 + 1e-3);
        expect(sim.rho[i]).toBeGreaterThanOrEqual(0.125 - 1e-3);
      }
    }
  });
});

describe('non-uniform mesh', () => {
  it('Sod on a smoothly stretched mesh keeps the star states', () => {
    // spacing varies ±40% sinusoidally along the tube
    const n = 400, faces = [0];
    const w = Array.from({ length: n }, (_, i) => 1 + 0.4 * Math.sin((2 * Math.PI * i) / n * 3));
    const sum = w.reduce((a, b) => a + b, 0);
    for (let i = 0; i < n; i++) faces.push(faces[i] + w[i] / sum);
    faces[n] = 1;
    const sim = new Sim(tube(faces), SOD);
    setSod(sim);
    while (sim.t < 0.15) sim.step(10, 0.4);
    expect(Math.abs(sampleAt(sim, 0.55) - 0.42632)).toBeLessThan(0.035);
    expect(Math.abs(sampleAt(sim, 0.70) - 0.26557)).toBeLessThan(0.03);
  });

  it('preserves a quiescent ambient with axisymmetric sources on a stretched mesh', () => {
    const zf = Float64Array.from({ length: 41 }, (_, i) => Math.pow(i / 40, 1.4));
    const rf = Float64Array.from({ length: 21 }, (_, j) => 0.5 * Math.pow(j / 20, 1.6));
    const mesh = meshFromFaces(zf, rf, new Uint8Array(800), new Uint8Array(800));
    const sim = new Sim(mesh, { gamma: 1.22, R: 356, P0: 7e6, T0: 3500, Pa: 101325, Ta: 300 });
    const rho0 = sim.rho[0];
    sim.step(200, 0.5);
    for (let k = 0; k < 800; k++) {
      expect(Math.abs(sim.rho[k] - rho0) / rho0).toBeLessThan(1e-4);
      expect(Math.abs(sim.mu[k])).toBeLessThan(1e-2);
      expect(Math.abs(sim.mv[k])).toBeLessThan(1e-2);
    }
  });
});

describe('HLLC resolves contacts', () => {
  function contactWidth(flux: 'hllc' | 'rusanov') {
    const sim = new Sim(tube(uniform(100)), { ...SOD, flux, order: 1 });
    const { nx, ny, zc } = sim.grid;
    for (let j = 0; j < ny; j++) {
      for (let i = 0; i < nx; i++) {
        prim2cons(zc[i] < 0.5 ? 1 : 0.125, 0, 0, 1, 1.4, sim.rho, sim.mu, sim.mv, sim.E, j * nx + i);
      }
    }
    sim.step(200, 0.4);
    let smeared = 0;
    for (let i = 0; i < nx; i++) if (sim.rho[i] > 0.15 && sim.rho[i] < 0.95) smeared++;
    return smeared;
  }
  it('keeps a stationary contact exact with HLLC, smears it with Rusanov', () => {
    expect(contactWidth('hllc')).toBe(0);
    expect(contactWidth('rusanov')).toBeGreaterThan(5);
  });
});

describe('nozzle: steady mode, start ramp, RK3', () => {
  const geo = buildProfile(conicalPreset());
  if (!geo.ok) throw new Error('preset must build');
  const profile = geo.profile;
  const mesh = buildMesh(profile, {
    ...DEFAULT_MESH, cellsPerThroatRadius: 6, plumeLength: 1.2, radialExtent: 3.5,
    fineDownstream: 0.5, fineRadial: 1.3,
  });
  const base: SimConfig = { gamma: 1.2, R: RU / 22, P0: 7e6, T0: 3500, Pa: 101325, Ta: 300 };
  const mdot1D = chokedMassFlow(base.P0, base.T0, base.gamma, base.R, profile.Astar);

  it('steady local time stepping converges; mass is conserved along the nozzle', { timeout: 120000 }, () => {
    // nozzle-only domain: fully supersonic outflow, so a true steady state exists
    const nozzle = buildMesh(profile, {
      ...DEFAULT_MESH, cellsPerThroatRadius: 6, plumeLength: 0.15, radialExtent: 1.6,
      fineDownstream: 0.1, fineRadial: 1.3,
    });
    const sim = new Sim(nozzle, { ...base, mode: 'steady' });
    sim.step(4000, 0.6);
    expect(sim.residualNormalized).toBeLessThan(10 ** -2.8);
    const z0 = profile.x[0], ze = profile.x[profile.n - 1];
    for (const f of [0.05, 0.25, 0.4, 0.55, 0.75, 0.97]) {
      const m = sim.massFlowAtColumn(columnAt(nozzle, z0 + f * (ze - z0)));
      expect(Math.abs(m - mdot1D) / mdot1D).toBeLessThan(0.01);
    }
    expect(sim.residualHistory.length).toBeGreaterThan(100);
  });

  it('with the plume attached, the nozzle interior still matches 1D choked flow', { timeout: 120000 }, () => {
    const sim = new Sim(mesh, { ...base, mode: 'steady' });
    sim.step(3000, 0.6);
    const iT = columnAt(mesh, profile.xThroat);
    expect(Math.abs(sim.massFlowAtColumn(iT) - mdot1D) / mdot1D).toBeLessThan(0.01);
  });

  it('ramped start holds the reservoir near ambient at t = 0 and reaches P0', () => {
    const sim = new Sim(mesh, { ...base, startRamp: 1e-3 });
    expect(sim.inflowPressure()).toBeCloseTo(101325, 0);
    sim.t = 5e-4;
    expect(sim.inflowPressure()).toBeGreaterThan(101325);
    expect(sim.inflowPressure()).toBeLessThan(base.P0);
    sim.t = 2e-3;
    expect(sim.inflowPressure()).toBe(base.P0);
  });

  it('SSP-RK3 runs the nozzle stably', { timeout: 60000 }, () => {
    const sim = new Sim(mesh, { ...base, rk: 3 });
    sim.step(300, 0.5);
    for (let k = 0; k < sim.rho.length; k++) {
      expect(Number.isFinite(sim.rho[k])).toBe(true);
      expect(Number.isFinite(sim.E[k])).toBe(true);
    }
  });
});

describe('steady start-up at altitude', () => {
  const c = structuredClone(DEFAULT_CASE);
  c.mesh = { ...c.mesh, plumeLength: 1.5, radialExtent: 3 };
  c.solver.mode = 'steady';
  const geo = resolveCase(c).geometry;
  if (!geo.ok) throw new Error('default case must build');
  const mesh = buildMesh(geo.profile, meshSpecOf(c));

  it.each([24, 30, 47])('the default engine survives its start-up blast at %i km', { timeout: 60000 }, (km) => {
    const a = isaAtmosphere(km * 1000);
    const cfg = simConfigOf({ ...c, operating: { ...c.operating, Pa: a.p, Ta: a.T } });
    const sim = new Sim(mesh, cfg);
    sim.step(200, c.solver.cfl);
    for (const f of [sim.rho, sim.mu, sim.mv, sim.E]) expect(f.every(Number.isFinite)).toBe(true);
    expect(sim.temperature().every((T, k) => mesh.solid[k] || T < 3 * cfg.T0)).toBe(true);
  });
});
