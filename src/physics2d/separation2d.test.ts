import { describe, it, expect } from 'vitest';
import { buildProfile, type ControlPoint } from '../physics/geometry';
import { solveEngine } from '../physics/engine';
import { RU } from '../physics/gas';
import { engineIntegrals, exitPlaneIntegrals, wallSeparation } from './analysis';
import { Sim } from './euler2d';
import type { FlowState } from './fields';
import { buildMesh, DEFAULT_MESH } from './mesh';

const G = 1.4, R = 287, T0 = 278, Pa = 18673;

/** Nozzle 2 of Musial & Ward, NASA TM X-83 (1959): 15° cone, area ratio 9, at any size. */
function nasaCone() {
  const rt = 0.05, re = 3 * rt, arc = 2.1 * rt, cone = Math.PI / 12, xt = 4.6 * rt;
  const pts: ControlPoint[] = [
    { x: 0, r: 2.03 * rt }, { x: 1.2 * rt, r: 2.03 * rt }, { x: 2.2 * rt, r: 1.75 * rt }, { x: 3.2 * rt, r: 1.33 * rt },
  ];
  for (const a of [-0.42, -0.2, 0, cone / 2, cone]) pts.push({ x: xt + arc * Math.sin(a), r: rt + arc * (1 - Math.cos(a)) });
  const from = pts[pts.length - 1];
  for (let k = 1; k <= 7; k++) {
    const r = from.r + ((re - from.r) * k) / 7;
    pts.push({ x: from.x + (r - from.r) / Math.tan(cone), r });
  }
  const built = buildProfile(pts);
  if (!built.ok) throw new Error(built.error);
  return built.profile;
}

function run(npr: number, steps: number, separation: boolean) {
  const profile = nasaCone();
  const mesh = buildMesh(profile, { ...DEFAULT_MESH, cellsPerThroatRadius: 5, plumeLength: 3, radialExtent: 5, body: 'thin' });
  const sim = new Sim(mesh, { gamma: G, R, P0: npr * Pa, T0, Pa, Ta: T0, mode: 'steady', separation });
  const state = (): FlowState => ({
    mesh, rho: sim.rho, mu: sim.mu, mv: sim.mv, E: sim.E, gamma: G, R, Pa, Ta: T0, P0: npr * Pa, T0, t: sim.t, steps: sim.steps,
  });
  const oneD = solveEngine(profile, { P0: npr * Pa, T0, gamma: G, mw: RU / R, Pa });
  const ideal = oneD.mdot * Math.sqrt((2 * G / (G - 1)) * R * T0 * (1 - Math.pow(1 / npr, (G - 1) / G)));
  sim.step(steps, 0.45);
  let thrust = 0;
  const N = 40;
  for (let k = 0; k < N; k++) { sim.step(25, 0.45); thrust += engineIntegrals(state())!.thrust / (N * ideal); }
  return { thrust, oneD, ideal, sim, state: state() };
}

describe('wall separation in the 2D flow', () => {
  it('leaves the wall and keeps the thrust NASA TM X-83 measured', () => {
    const { thrust, oneD, ideal, state } = run(11.8, 3000, true);
    const at = wallSeparation(state)!;
    expect(at).not.toBeNull();
    expect(Math.abs(at.areaRatio / 3.85 - 1)).toBeLessThan(0.1);   // figure 4(a)
    expect(Math.abs(thrust / 0.92 - 1)).toBeLessThan(0.08);        // figure 5(a)
    expect(Math.abs(oneD.separated!.thrust / ideal / 0.92 - 1)).toBeLessThan(0.08);
    // the attached solution it replaces is a third too low
    expect(oneD.thrust / ideal).toBeLessThan(0.7);
  }, 120000);

  it('changes nothing in a nozzle that stays attached', () => {
    const on = run(120, 1500, true), off = run(120, 1500, false);
    expect(on.oneD.separated).toBeNull();
    expect(wallSeparation(on.state)).toBeNull();
    expect(on.sim.separation).toBe(on.sim.grid.exitColumn);
    expect(on.thrust).toBeCloseTo(off.thrust, 3);
    expect(exitPlaneIntegrals(on.state)!.thrust).toBe(engineIntegrals(on.state)!.thrust);
  }, 120000);
});
