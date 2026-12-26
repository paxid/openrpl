import { describe, it, expect } from 'vitest';
import { buildProfile, type ControlPoint } from '../physics/geometry';
import { areaRatio, stagnationPressureRatio } from '../physics/gas';
import { Sim } from './euler2d';
import { buildMesh, DEFAULT_MESH } from './mesh';

/**
 * Love, Grigsby, Lee & Woodling, NASA TR R-6 (1959), figure 8(c): dry air from a
 * 15° cone, exit Mach 2, lip pressure 6.95 times ambient. The first shock disc
 * stands 4.1 exit diameters downstream, read off the chart (±0.1).
 * https://ntrs.nasa.gov/citations/19980228067
 */
describe('underexpanded jet against NASA TR R-6', () => {
  it('puts the shock disc where the wind tunnel did', () => {
    const G = 1.4, MJ = 2, LIP = 6.95, MEASURED = 4.1;
    const rt = 0.01, re = rt * Math.sqrt(areaRatio(G, MJ)), cone = Math.PI / 12;
    const xt = 3.6 * rt, arc = 0.8 * rt;
    const pts: ControlPoint[] = [{ x: 0, r: 2.2 * rt }, { x: 0.8 * rt, r: 2.2 * rt }, { x: 2.2 * rt, r: 1.4 * rt }];
    for (const a of [-0.7, -0.45, -0.2]) pts.push({ x: xt + 1.4 * arc * Math.sin(a), r: rt + 1.4 * arc * (1 - Math.cos(a)) });
    for (const a of [0, cone / 2, cone]) pts.push({ x: xt + arc * Math.sin(a), r: rt + arc * (1 - Math.cos(a)) });
    const from = pts[pts.length - 1];
    for (let k = 1; k <= 6; k++) {
      const r = from.r + ((re - from.r) * k) / 6;
      pts.push({ x: from.x + (r - from.r) / Math.tan(cone), r });
    }
    const built = buildProfile(pts);
    if (!built.ok) throw new Error(built.error);

    const mesh = buildMesh(built.profile, {
      ...DEFAULT_MESH, cellsPerThroatRadius: 6, plumeLength: 6, radialExtent: 9, body: 'thin',
    });
    const Pa = 101325;
    const sim = new Sim(mesh, {
      gamma: G, R: 287, P0: LIP * stagnationPressureRatio(G, MJ) * Pa, T0: 295, Pa, Ta: 295, mode: 'steady',
    });
    const xe = pts[pts.length - 1].x;
    /** Steepest fall of axis Mach past the exit, in exit diameters. */
    const disc = () => {
      const M = sim.mach();
      let at = 0, steepest = 0;
      for (let i = mesh.exitColumn!; i < mesh.nx - 1; i++) {
        const fall = (M[i] - M[i + 1]) / (mesh.zc[i + 1] - mesh.zc[i]);
        if (fall > steepest) { steepest = fall; at = (mesh.zc[i] + mesh.zc[i + 1]) / 2; }
      }
      return (at - xe) / (2 * re);
    };
    const seen: number[] = [];
    for (let k = 0; k < 30; k++) { sim.step(200, 0.45); if (k >= 20) seen.push(disc()); }
    seen.sort((a, b) => a - b);
    expect(Math.abs(seen[5] / MEASURED - 1)).toBeLessThan(0.08);
  }, 120000);
});
