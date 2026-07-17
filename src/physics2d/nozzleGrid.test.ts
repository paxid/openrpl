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
    // exterior of the nozzle exists but most of the domain is fluid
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

  it('exterior of the thin wall is open ambient air (not a solid block)', () => {
    const zLen = grid.nx * grid.dz;
    const iThroat = Math.round(((profile.xThroat - grid.z0) / zLen) * grid.nx);
    // top row above the engine at the throat column must be fluid
    expect(grid.solid[(grid.ny - 1) * grid.nx + iThroat]).toBe(0);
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
