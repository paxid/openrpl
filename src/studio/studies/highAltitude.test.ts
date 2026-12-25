import { describe, it, expect } from 'vitest';
import { DEFAULT_CASE, meshSpecOf, resolveCase, simConfigOf } from '../case';
import { DEFAULT_STUDY, plateaued, studyCases, type MonitorSample } from './study';
import { buildMesh } from '../../physics2d/mesh';
import { Sim } from '../../physics2d/euler2d';
import { exitPlaneIntegrals } from '../../physics2d/analysis';

// The default altitude sweep's low-ambient cases (chamber-to-ambient ratio
// 2400 at 24 km, 6000 at 30 km) used to diverge within ~35 steady steps: cells
// at rest ahead of the start-up front took local steps far too long for it.
const cases = studyCases(DEFAULT_CASE, DEFAULT_STUDY);

function setup(altitude: number) {
  const sc = cases.find((s) => s.value === altitude);
  if (!sc) throw new Error(`the default study must keep its ${altitude} km case`);
  const resolved = resolveCase(sc.c);
  if (!resolved.geometry.ok || !resolved.oneD) throw new Error('default geometry must resolve');
  const mesh = buildMesh(resolved.geometry.profile, meshSpecOf(sc.c));
  const cfg = simConfigOf(sc.c);
  const sim = new Sim(mesh, cfg);
  const exit = () => exitPlaneIntegrals({
    mesh, rho: sim.rho, mu: sim.mu, mv: sim.mv, E: sim.E, gamma: cfg.gamma, R: cfg.R,
    Pa: sim.ambientPressure, Ta: cfg.Ta, P0: cfg.P0, T0: cfg.T0, t: sim.t, steps: sim.steps,
  })!;
  return { sim, mesh, cfg, cfl: sc.c.solver.cfl, oneD: resolved.oneD, exit };
}

describe('default altitude study at very low ambient pressure (Fast mesh, steady)', () => {
  for (const altitude of [24, 30]) {
    it(`${altitude} km: the start-up front does not amplify`, { timeout: 60000 }, () => {
      const { sim, mesh, cfg, cfl } = setup(altitude);
      const chamberRho = cfg.P0 / (cfg.R * cfg.T0);
      sim.step(60, cfl);
      let maxRho = 0;
      for (let k = 0; k < sim.rho.length; k++) {
        if (mesh.solid[k]) continue;
        if (!Number.isFinite(sim.rho[k]) || !Number.isFinite(sim.E[k])) throw new Error(`non-finite state in cell ${k}`);
        maxRho = Math.max(maxRho, sim.rho[k]);
      }
      expect(maxRho).toBeLessThan(2 * chamberRho); // was ~1e24
    });
  }

  it('30 km: runs to a plateau or the iteration cap with plausible thrust and mass flow', { timeout: 400000 }, () => {
    const { sim, cfl, oneD, exit } = setup(30);
    // same stopping rule as StudyRunner, sampled every 50 iterations
    const samples: MonitorSample[] = [];
    while (sim.steps < DEFAULT_STUDY.maxIters && !plateaued(samples, 1500, DEFAULT_STUDY.tol, 3000)) {
      sim.step(50, cfl);
      const { thrust, mdot } = exit();
      samples.push({ steps: sim.steps, thrust, mdot });
      if (!Number.isFinite(thrust) || !Number.isFinite(mdot)) break;
    }
    const { thrust, mdot } = exit();
    // 2D thrust sits a little under quasi-1D (divergence and profile losses)
    expect(thrust / oneD.thrust).toBeGreaterThan(0.94);
    expect(thrust / oneD.thrust).toBeLessThan(1.01);
    expect(Math.abs(mdot / oneD.mdot - 1)).toBeLessThan(0.02);
  });
});
