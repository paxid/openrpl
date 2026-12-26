import { describe, it, expect } from 'vitest';
import { Sim, type SimConfig } from './euler2d';
import { buildMesh, DEFAULT_MESH, meshFromFaces } from './mesh';
import { computeField, makeScaler, fieldRange, FIELDS, type FlowState } from './fields';
import {
  exitPlaneIntegrals, centerlineProfile, wallProfile, exitPlaneProfile,
  classifyConvergence, massFlowAt,
} from './analysis';
import { buildProfile, conicalPreset } from '../physics/geometry';
import { solveEngine } from '../physics/engine';
import { RU } from '../physics/gas';

function stateOf(sim: Sim): FlowState {
  return {
    mesh: sim.grid, rho: sim.rho, mu: sim.mu, mv: sim.mv, E: sim.E,
    gamma: sim.cfg.gamma, R: sim.cfg.R, Pa: sim.ambientPressure, Ta: sim.cfg.Ta,
    P0: sim.cfg.P0, T0: sim.cfg.T0, t: sim.t, steps: sim.steps,
  };
}

describe('derived fields on a quiescent ambient', () => {
  const zf = Float64Array.from({ length: 21 }, (_, i) => i * 0.05);
  const rf = Float64Array.from({ length: 11 }, (_, j) => j * 0.05);
  const sim = new Sim(meshFromFaces(zf, rf, new Uint8Array(200), new Uint8Array(200)),
    { gamma: 1.4, R: 287, P0: 2e5, T0: 300, Pa: 101325, Ta: 300 });
  const s = stateOf(sim);
  it('every registered field is finite', () => {
    for (const f of FIELDS) {
      const v = computeField(f.id, s);
      for (let k = 0; k < v.length; k++) expect(Number.isFinite(v[k])).toBe(true);
    }
  });
  it('values match the ambient state', () => {
    expect(computeField('mach', s)[57]).toBeCloseTo(0, 9);
    expect(computeField('pratio', s)[57]).toBeCloseTo(1, 9);
    expect(computeField('temperature', s)[57]).toBeCloseTo(300, 3);
    expect(computeField('schlieren', s)[57]).toBeCloseTo(0, 9);
    expect(computeField('vorticity', s)[57]).toBeCloseTo(0, 9);
  });
  it('scalers map ranges to [0, 1]', () => {
    expect(makeScaler('linear', [2, 4])(3)).toBeCloseTo(0.5, 12);
    expect(makeScaler('log', [1, 100])(10)).toBeCloseTo(0.5, 12);
    expect(makeScaler('diverging', [0, 1], 2)(1)).toBeCloseTo(0.5, 12);
    expect(makeScaler('diverging', [0, 1], 2)(100)).toBeCloseTo(1, 12);
    expect(makeScaler('schlieren', [0, 10])(0)).toBe(0);
    const [a, b] = fieldRange(Float32Array.from([NaN, 1, 2, 3, 4, 5]), 0, 1);
    expect([a, b]).toEqual([1, 5]);
  });
});

describe('verification against quasi-1D theory (steady, sea level)', () => {
  const geo = buildProfile(conicalPreset());
  if (!geo.ok) throw new Error('preset must build');
  const profile = geo.profile;
  const gas = { gamma: 1.2, R: RU / 22, P0: 7e6, T0: 3500, Pa: 101325, Ta: 300 };
  const mesh = buildMesh(profile, {
    ...DEFAULT_MESH, cellsPerThroatRadius: 6, plumeLength: 0.15, radialExtent: 1.6,
    fineDownstream: 0.1, fineRadial: 1.3,
  });
  const sim = new Sim(mesh, { ...gas, mode: 'steady' } as SimConfig);
  sim.step(4000, 0.6);
  const s = stateOf(sim);
  const oneD = solveEngine(profile, { P0: gas.P0, T0: gas.T0, gamma: gas.gamma, mw: 22, Pa: gas.Pa });

  it('exit-plane mass flow matches 1D within 1 %', () => {
    const ex = exitPlaneIntegrals(s)!;
    expect(Math.abs(ex.mdot - oneD.mdot) / oneD.mdot).toBeLessThan(0.01);
    expect(Math.abs(massFlowAt(s, profile.xThroat) - oneD.mdot) / oneD.mdot).toBeLessThan(0.01);
  });

  it('exit-plane thrust sits just below 1D, by about the conical divergence loss', () => {
    const ex = exitPlaneIntegrals(s)!;
    const ratio = ex.thrust / oneD.thrust;
    expect(ratio).toBeLessThan(1.0);
    expect(ratio).toBeGreaterThan(0.95);
  });

  it('counts only the gas inside a free nozzle, not the air moving around it', () => {
    const shell = buildMesh(profile, { ...DEFAULT_MESH, cellsPerThroatRadius: 6, plumeLength: 0.15, radialExtent: 1.6, body: 'thin' });
    const wind = stateOf(new Sim(shell, { ...gas, mode: 'steady' } as SimConfig));
    for (let k = 0; k < wind.mu.length; k++) {
      const outside = Math.floor(k / shell.nx) > shell.nozzleRows!;
      wind.mu[k] = outside ? 500 * wind.rho[k] : 0;
    }
    expect(massFlowAt(wind, profile.xThroat)).toBe(0);
  });

  it('profiles have the right shapes', () => {
    const cl = centerlineProfile(s, 'mach');
    const iT = cl.x.findIndex((z) => z >= profile.xThroat);
    expect(cl.values[2]).toBeLessThan(0.3);                 // chamber
    expect(cl.values[iT]).toBeGreaterThan(0.7);             // near sonic
    expect(cl.values[iT]).toBeLessThan(1.4);
    const exitM = cl.values[mesh.exitColumn! - 1];
    expect(Math.abs(exitM - oneD.Me) / oneD.Me).toBeLessThan(0.08);
    const wall = wallProfile(s, 'pressure')!;
    expect(wall.values[0]).toBeGreaterThan(wall.values[wall.values.length - 1] * 10);
    const ep = exitPlaneProfile(s, 'mach')!;
    expect(ep.values.length).toBe(mesh.nozzleRows);
  });
});

describe('convergence classification', () => {
  const ramp = (n: number, from: number, to: number) =>
    Array.from({ length: n }, (_, i) => from + ((to - from) * i) / (n - 1));
  it('recognizes each state', () => {
    expect(classifyConvergence([0, -0.1], 'steady').state).toBe('starting');
    expect(classifyConvergence(ramp(500, 0, -3.5), 'steady').state).toBe('converged');
    expect(classifyConvergence(ramp(500, 0, -2), 'steady').state).toBe('converging');
    expect(classifyConvergence([...ramp(200, 0, -1.6), ...Array(800).fill(-1.6)], 'steady').state).toBe('stalled');
    expect(classifyConvergence(ramp(300, 0, 1.5), 'steady').state).toBe('diverging');
    expect(classifyConvergence(ramp(300, 0, -1), 'transient').state).toBe('unsteady');
    // startup transients grow the time-derivative residual: physical, not divergence
    expect(classifyConvergence(ramp(300, 0, 1.5), 'transient').state).toBe('unsteady');
    expect(classifyConvergence([...ramp(300, 0, 1), NaN], 'transient').state).toBe('diverging');
  });
});
