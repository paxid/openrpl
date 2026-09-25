import { describe, it, expect } from 'vitest';
import { buildGrid } from './nozzleGrid';
import { Sim, type SimConfig } from './euler2d';
import { buildProfile, conicalPreset } from '../physics/geometry';
import { chokedMassFlow, RU } from '../physics/gas';

const geo = buildProfile(conicalPreset());
if (!geo.ok) throw new Error('preset must build');
const profile = geo.profile;

describe('grid construction from the drawn contour', () => {
  const grid = buildGrid(profile, { nx: 120, ny: 40, plumeFraction: 0.6 });

  it('has solid walls, open channel, and reservoir cells', () => {
    let solids = 0, inflows = 0;
    for (let k = 0; k < grid.nx * grid.ny; k++) {
      solids += grid.solid[k];
      inflows += grid.inflow[k];
    }
    expect(solids).toBeGreaterThan(100);
    expect(inflows).toBeGreaterThan(5);
    // the body sits upstream of the exit plane; most of the domain is fluid
    expect(solids).toBeLessThan(0.5 * grid.nx * grid.ny);
  });

  it('channel opening at the throat column matches the throat radius', () => {
    const zLen = grid.nx * grid.dz;
    const iThroat = Math.round(((profile.xThroat - grid.z0) / zLen) * grid.nx);
    // channel height = open cells from the axis up to the first wall cell
    let openCells = 0;
    for (let j = 0; j < grid.ny; j++) {
      if (grid.solid[j * grid.nx + iThroat]) break;
      openCells++;
    }
    const openR = openCells * grid.dr;
    const rThroat = profile.r[profile.throatIndex];
    expect(Math.abs(openR - rThroat) / rThroat).toBeLessThan(0.25);
  });

  it('engine is a solid body: everything outside the gas path upstream of the exit is wall', () => {
    const ze = profile.x[profile.n - 1];
    for (let i = 0; i < grid.nx; i++) {
      const zc = grid.z0 + (i + 0.5) * grid.dz;
      if (zc > ze) break;
      // find the first wall cell in this column; nothing above it may be fluid
      let j = 0;
      while (j < grid.ny && !grid.solid[j * grid.nx + i]) j++;
      for (; j < grid.ny; j++) expect(grid.solid[j * grid.nx + i]).toBe(1);
    }
  });

  it('no fluid face connects the nozzle interior to the outside upstream of the exit', () => {
    // with a solid body there is no outside upstream of the exit plane at all:
    // every fluid cell there must lie inside the gas-side contour
    const ze = profile.x[profile.n - 1];
    const z0 = profile.x[0];
    const wallR = (z: number) => {
      const t = ((z - z0) / (ze - z0)) * (profile.n - 1);
      const i = Math.max(0, Math.min(profile.n - 2, Math.floor(t)));
      const f = Math.max(0, Math.min(1, t - i));
      return profile.r[i] * (1 - f) + profile.r[i + 1] * f;
    };
    for (let i = 0; i < grid.nx; i++) {
      const zc = grid.z0 + (i + 0.5) * grid.dz;
      if (zc > ze) break;
      for (let j = 0; j < grid.ny; j++) {
        if (!grid.solid[j * grid.nx + i]) expect((j + 0.5) * grid.dr).toBeLessThan(wallR(zc));
      }
    }
  });

  it("'thin' body keeps open air outside the wall (free test-stand nozzle)", () => {
    const thin = buildGrid(profile, { nx: 120, ny: 40, plumeFraction: 0.6, body: 'thin' });
    const zLen = thin.nx * thin.dz;
    const iThroat = Math.round(((profile.xThroat - thin.z0) / zLen) * thin.nx);
    expect(thin.solid[(thin.ny - 1) * thin.nx + iThroat]).toBe(0);
  });

  it('plume region (beyond the exit) is fully open', () => {
    const iPlume = grid.nx - 2;
    for (let j = 0; j < grid.ny; j++) {
      expect(grid.solid[j * grid.nx + iPlume]).toBe(0);
    }
  });
});

describe('2D nozzle run cross-checked against 1D theory', () => {
  it('chokes, goes supersonic, and passes ~the 1D choked mass flow', { timeout: 60000 }, () => {
    const grid = buildGrid(profile, { nx: 96, ny: 32, plumeFraction: 0.45 });
    const cfg: SimConfig = {
      gamma: 1.2, R: RU / 22, P0: 7e6, T0: 3500, Pa: 101325, Ta: 300,
    };
    const sim = new Sim(grid, cfg);
    sim.step(2500, 0.4);

    // finite everywhere
    for (let k = 0; k < grid.nx * grid.ny; k++) {
      expect(Number.isFinite(sim.rho[k])).toBe(true);
      expect(Number.isFinite(sim.E[k])).toBe(true);
    }

    const mach = sim.mach();
    let maxM = 0;
    for (let k = 0; k < mach.length; k++) if (mach[k] > maxM) maxM = mach[k];
    expect(maxM).toBeGreaterThan(2); // supersonic expansion developed

    // sonic transition near the throat column (axis row)
    const zLen = grid.nx * grid.dz;
    const iThroat = Math.round(((profile.xThroat - grid.z0) / zLen) * grid.nx);
    const mThroat = mach[0 * grid.nx + iThroat];
    expect(mThroat).toBeGreaterThan(0.6);
    expect(mThroat).toBeLessThan(1.5);

    // mass flow at a mid-divergent column vs 1D closed form (coarse grid: 25%)
    const mdot1D = chokedMassFlow(cfg.P0, cfg.T0, cfg.gamma, cfg.R, profile.Astar);
    const iDiv = Math.round(iThroat + 0.55 * (grid.nx * ((profile.x[profile.n - 1] - grid.z0) / zLen) - iThroat));
    const mdot2D = sim.massFlowAtColumn(iDiv);
    expect(Math.abs(mdot2D - mdot1D) / mdot1D).toBeLessThan(0.25);
  });
});
