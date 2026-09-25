import type { Profile } from '../physics/geometry';
import type { Grid2D } from './euler2d';

export type BodyModel = 'base' | 'thin';

export interface GridOptions {
  nx?: number;            // axial cells
  ny?: number;            // radial cells (half-plane; display mirrors)
  plumeFraction?: number; // extra domain beyond the exit, as a fraction of nozzle length
  rMargin?: number;       // radial headroom over the largest radius
  body?: BodyModel;
  wallCells?: number;     // wall band thickness in cells ('thin' body only)
}

/**
 * Build the solver grid from a drawn contour. The first few columns inside the
 * chamber are reservoir cells.
 *
 * body 'base' (default): the engine is a solid body — every cell outside the
 * gas-side contour upstream of the exit plane is wall, ending in a flat base
 * at the exit plane. Exhaust leaving the lip cannot flow back around the
 * nozzle; the fluid domain is the nozzle interior plus the whole box
 * downstream of the base, where the jet entrains ambient air.
 *
 * body 'thin': a thin wall band along the contour with open air outside
 * (a nozzle hanging free on a test stand).
 */
export function buildGrid(profile: Profile, opts: GridOptions = {}): Grid2D {
  const nx = opts.nx ?? 176;
  const ny = opts.ny ?? 56;
  const plumeFraction = opts.plumeFraction ?? 0.8;
  const rMargin = opts.rMargin ?? 2.0;
  const body = opts.body ?? 'base';
  const wallCells = opts.wallCells ?? 2;

  const z0 = profile.x[0];
  const ze = profile.x[profile.n - 1];
  const zLen = (ze - z0) * (1 + plumeFraction);
  const rMaxWall = Math.max(...Array.from(profile.r));
  const rLen = rMaxWall * rMargin;

  const dz = zLen / nx;
  const dr = rLen / ny;
  const solid = new Uint8Array(nx * ny);
  const inflow = new Uint8Array(nx * ny);

  // Piecewise-linear wall radius from the profile samples.
  const wallR = (z: number): number => {
    const t = ((z - z0) / (ze - z0)) * (profile.n - 1);
    const i = Math.max(0, Math.min(profile.n - 2, Math.floor(t)));
    const f = Math.max(0, Math.min(1, t - i));
    return profile.r[i] * (1 - f) + profile.r[i + 1] * f;
  };

  const tWall = body === 'base' ? Infinity : wallCells * dr;
  for (let i = 0; i < nx; i++) {
    const zc = z0 + (i + 0.5) * dz;
    if (zc > ze) continue; // downstream of the exit plane: open fluid
    const rw = wallR(zc);
    for (let j = 0; j < ny; j++) {
      const rc = (j + 0.5) * dr;
      if (rc >= rw && rc <= rw + tWall) solid[j * nx + i] = 1;
    }
  }

  // Reservoir: first 3 columns of the chamber, safely inside the wall.
  const rIn = wallR(z0 + 1.5 * dz) * 0.96;
  for (let i = 0; i < 3; i++) {
    for (let j = 0; j < ny; j++) {
      const k = j * nx + i;
      if (!solid[k] && (j + 0.5) * dr < rIn) inflow[k] = 1;
    }
  }

  return { nx, ny, dz, dr, z0, solid, inflow };
}
