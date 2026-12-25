import { describe, it, expect } from 'vitest';
import {
  DEFAULT_CASE, resolveCase, simConfigOf, solveHash, parseCase, parseProject, projectFile,
  meshSpecOf, runLimits, type CaseSpec, firingAreaOf, upgradeArea } from './case';
import { pickGas } from '../physics/combustion';
import { studyCases, DEFAULT_STUDY } from './studies/study';
import { screenSeparation, separationThreshold } from '../physics/separation';

const withCase = (patch: (c: CaseSpec) => void): CaseSpec => {
  const c = structuredClone(DEFAULT_CASE);
  patch(c);
  return c;
};

describe('case resolution and sizing', () => {
  it('default case resolves to a valid bell with a 1D solution', () => {
    const r = resolveCase(DEFAULT_CASE);
    expect(r.geometry.ok).toBe(true);
    expect(r.oneD!.thrust).toBeGreaterThan(0);
    expect(r.info!.epsilon).toBeCloseTo(12, 0);
  });

  it('thrust sizing hits the target thrust', () => {
    const c = withCase((c) => { c.sizing = { ...c.sizing, mode: 'thrust', thrust: 40000 }; });
    const r = resolveCase(c);
    expect(Math.abs(r.oneD!.thrust - 40000) / 40000).toBeLessThan(1e-6);
  });

  it('mass-flow sizing hits the target mass flow', () => {
    const c = withCase((c) => { c.sizing = { ...c.sizing, mode: 'mdot', mdot: 3.5 }; });
    const r = resolveCase(c);
    expect(Math.abs(r.oneD!.mdot - 3.5) / 3.5).toBeLessThan(1e-6);
  });

  it('throttle scales the operating point but not the sizing basis', () => {
    const c = withCase((c) => { c.operating.throttle = 0.5; c.sizing = { ...c.sizing, mode: 'thrust', thrust: 20000 }; });
    const r = resolveCase(c);
    expect(Math.abs(r.oneDDesign!.thrust - 20000) / 20000).toBeLessThan(1e-6);
    expect(r.oneD!.thrust).toBeLessThan(r.oneDDesign!.thrust * 0.6);
    expect(simConfigOf(c).P0).toBeCloseTo(c.operating.P0 * 0.5, 6);
  });

  it('a big vacuum bell at sea level trips separation screening', () => {
    const c = withCase((c) => { c.geometry.expansionRatio = 60; c.operating.P0 = 3e6; });
    const r = resolveCase(c);
    expect(r.separation!.summerfield.separates).toBe(true);
    expect(r.separation!.schmucker.separates).toBe(true);
  });

  it('the default sea-level bell stays attached', () => {
    const r = resolveCase(DEFAULT_CASE);
    expect(r.separation!.summerfield.separates).toBe(false);
  });

  it('mesh preset sets the resolution', () => {
    const c = withCase((c) => { c.mesh.preset = 'fine'; });
    expect(meshSpecOf(c).cellsPerThroatRadius).toBe(14);
  });
});

describe('solver config and hashing', () => {
  it('ramp only applies to transient runs', () => {
    expect(simConfigOf(DEFAULT_CASE).startRamp).toBeGreaterThan(0);
    const steady = withCase((c) => { c.solver.mode = 'steady'; });
    expect(simConfigOf(steady).startRamp).toBe(0);
  });

  it('the solve hash ignores name and throttle but tracks everything else', () => {
    const h = solveHash(DEFAULT_CASE);
    expect(solveHash(withCase((c) => { c.name = 'other'; c.operating.throttle = 0.6; }))).toBe(h);
    expect(solveHash(withCase((c) => { c.operating.Pa = 5000; }))).not.toBe(h);
    expect(solveHash(withCase((c) => { c.geometry.expansionRatio = 20; }))).not.toBe(h);
  });

  it('stopping criteria do not invalidate a solution', () => {
    const h = solveHash(DEFAULT_CASE);
    expect(solveHash(withCase((c) => { c.solver.maxIters = 99; c.solver.endTime = 0.2; c.solver.tolOrders = 6; }))).toBe(h);
  });

  it('transient runs stop on simulated time, steady runs on iterations', () => {
    const t = runLimits(withCase((c) => { c.solver.mode = 'transient'; c.solver.endTime = 0.05; c.solver.maxIters = 10; }));
    expect(t).toEqual({ maxIters: Infinity, endTime: 0.05 });
    expect(runLimits(withCase((c) => { c.solver.mode = 'transient'; c.solver.endTime = 0; })).endTime).toBe(Infinity);
    const s = runLimits(withCase((c) => { c.solver.mode = 'steady'; c.solver.maxIters = 7000; c.solver.endTime = 0.05; }));
    expect(s).toEqual({ maxIters: 7000, endTime: Infinity });
  });

  it('old saved cases get a default end time', () => {
    const old = parseCase({ name: 'old', solver: { mode: 'transient', maxIters: 20000 } });
    expect(old!.solver.endTime).toBe(DEFAULT_CASE.solver.endTime);
  });
});

describe('projects', () => {
  it('round-trips through a project file', () => {
    const c = withCase((c) => { c.name = 'round trip'; c.geometry.family = 'conical'; });
    const back = parseProject(JSON.stringify(projectFile(c)));
    expect(back).toEqual(c);
  });

  it('fills missing sections from defaults and rejects garbage', () => {
    const partial = parseCase({ name: 'old', gas: { gamma: 1.3 } });
    expect(partial!.gas.gamma).toBe(1.3);
    expect(partial!.gas.Tc).toBe(DEFAULT_CASE.gas.Tc);
    expect(parseProject('not json')).toBeNull();
    expect(parseCase({ gas: { gamma: 'x' } })).toBeNull();
  });
});

describe('separation criteria', () => {
  it('thresholds behave as published', () => {
    expect(separationThreshold('summerfield', 3)).toBe(0.4);
    // Schmucker: (1.88·3 − 1)^−0.64 ≈ 0.374
    expect(separationThreshold('schmucker', 3)).toBeCloseTo(Math.pow(4.64, -0.64), 9);
  });
  it('screens a falling wall pressure', () => {
    const x = [0, 1, 2, 3], p = [5e5, 2e5, 5e4, 2e4], M = [1.1, 2, 3, 3.5];
    expect(screenSeparation(x, p, M, 101325, 'summerfield').x).toBe(3);
    expect(screenSeparation(x, p, M, 0, 'summerfield').separates).toBe(false);
  });
});

describe('combustion data in a case', () => {
  const old = { ...structuredClone(DEFAULT_CASE), gas: { propellant: 'lox-rp1', gamma: 1.22, Tc: 3670, mw: 23.3 } };

  it('a case saved before mixture ratios keeps its numbers, results and hash', () => {
    const c = parseCase(JSON.parse(JSON.stringify(old)))!;
    expect(c.gas).toMatchObject(old.gas);
    expect(c.gas.of).toBeUndefined();
    expect(simConfigOf(c).T0).toBe(3670);
    expect(solveHash(c)).toBe(solveHash(old));
    expect(resolveCase(c).oneD!.isp).toBeCloseTo(282.25, 1);
  });

  it('round-trips mixture ratio and efficiency, and rejects nonsense', () => {
    const c = withCase((c) => { c.gas = { ...pickGas('lox-lh2', 7e6)!, efficiency: 0.9 }; });
    expect(parseCase(JSON.parse(JSON.stringify(c)))).toEqual(c);
    expect(parseCase({ ...c, gas: { ...c.gas, efficiency: 0 } })).toBeNull();
    expect(parseCase({ ...c, gas: { ...c.gas, of: 'x' } })).toBeNull();
  });

  it('efficiency scales Isp and leaves thrust alone', () => {
    const at = (efficiency: number) => resolveCase(withCase((c) => { c.gas.efficiency = efficiency; c.operating.Pa = 0; })).oneD!;
    expect(at(0.9).isp / at(1).isp).toBeCloseTo(0.9, 6);
    expect(at(0.9).thrust / at(1).thrust).toBeCloseTo(1, 6);
  });

  it('a chamber-pressure study gives each case its own gas', () => {
    const cs = studyCases(DEFAULT_CASE, { ...DEFAULT_STUDY, param: 'P0', from: 1, to: 20, count: 2 });
    expect(cs[1].c.gas.Tc).toBeGreaterThan(cs[0].c.gas.Tc);
  });
});

describe('firing area', () => {
  it('starts as a free nozzle in the standard area', () => {
    expect(DEFAULT_CASE.mesh.body).toBe('thin');
    expect(firingAreaOf(DEFAULT_CASE.mesh)).toBe('standard');
    expect(firingAreaOf({ ...DEFAULT_CASE.mesh, plumeLength: 11 })).toBe('custom');
  });

  it('moves an untouched older working case to the new defaults, and nothing else', () => {
    const old = withCase((c) => { c.mesh.body = 'base'; c.mesh.plumeLength = 5; c.mesh.radialExtent = 8; c.mesh.preset = 'ultra'; });
    expect(upgradeArea(old).mesh).toEqual({ ...DEFAULT_CASE.mesh, preset: 'ultra' });
    const chosen = withCase((c) => { c.mesh.body = 'base'; c.mesh.plumeLength = 7; });
    expect(upgradeArea(chosen)).toBe(chosen);
  });
});
