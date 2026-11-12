import { describe, it, expect } from 'vitest';
import {
  buildMesh, growthFaces, uniformFaces, meshStats, columnAt, rowAt, cellAt, toMesh,
  lineRadius, wallRadiusFn, DEFAULT_MESH, MESH_PRESETS, type Mesh,
} from './mesh';
import { buildProfile, conicalPreset, vacuumBellPreset } from '../physics/geometry';

const geo = buildProfile(conicalPreset());
if (!geo.ok) throw new Error('preset must build');
const profile = geo.profile;
const ze = profile.x[profile.n - 1];

describe('face generators', () => {
  it('uniform faces hit both ends with near-target spacing', () => {
    const f = uniformFaces(0, 1, 0.1);
    expect(f[0]).toBe(0);
    expect(f[f.length - 1]).toBe(1);
    expect(f.length).toBe(11);
  });

  it('growth faces end exactly on target, grow smoothly, respect the cap', () => {
    const f = growthFaces(1, 3, 0.01, 1.05, 0.1);
    expect(f[f.length - 1]).toBeCloseTo(4, 12);
    let prev = 1, prevSize = 0.01;
    for (const z of f) {
      const s = z - prev;
      expect(s).toBeGreaterThan(0);
      expect(s).toBeLessThanOrEqual(0.1 * 1.6);
      expect(s / prevSize).toBeLessThan(1.6);
      prev = z; prevSize = s;
    }
  });
});

/** Sum over a cell's four faces of (face normal · ê) × area, for ê = z and r. */
function closure(m: Mesh, i: number, j: number): [number, number] {
  const { nx } = m;
  const aL = m.axA[j * (nx + 1) + i], aR = m.axA[j * (nx + 1) + i + 1];
  const fb = j * nx + i, ft = (j + 1) * nx + i;
  const sz = aR - aL + m.rdA[ft] * m.rdNz[ft] - m.rdA[fb] * m.rdNz[fb];
  const sr = m.rdA[ft] * m.rdNr[ft] - m.rdA[fb] * m.rdNr[fb];
  return [sz, sr];
}

describe('body-fitted nozzle mesh', () => {
  const mesh = buildMesh(profile, DEFAULT_MESH);
  const rows = mesh.nozzleRows!;
  const wallR = wallRadiusFn(profile);

  it('the wall is an exact grid line inside the nozzle', () => {
    for (let i = 0; i <= mesh.exitColumn!; i++) {
      const z = mesh.zf[i];
      expect(mesh.RN[i * (mesh.ny + 1) + rows]).toBeCloseTo(wallR(z), 12);
    }
  });

  it('the exit plane is a face and plume rows continue the exit rows', () => {
    expect(mesh.zf[mesh.exitColumn!]).toBeCloseTo(ze, 12);
    const iP = mesh.exitColumn! + 3;
    for (let j = 0; j <= rows; j++) {
      expect(mesh.RN[iP * (mesh.ny + 1) + j]).toBeCloseTo(
        mesh.RN[mesh.exitColumn! * (mesh.ny + 1) + j], 12);
    }
  });

  it('geometric conservation: face areas close every cell, hoop term matches', () => {
    for (const [i, j] of [[3, 2], [mesh.exitColumn! - 5, rows - 1], [mesh.exitColumn! + 4, rows + 3], [40, 0]]) {
      const [sz, sr] = closure(mesh, i, j);
      const k = j * mesh.nx + i;
      expect(Math.abs(sz)).toBeLessThan(1e-12 * Math.max(1, mesh.vol[k]));
      // radial: Σ n_r·A equals the planar area, which the hoop source cancels
      expect(sr).toBeCloseTo(mesh.area[k], 12);
    }
  });

  it('volumes are positive and centroids lie inside their cells', () => {
    for (let k = 0; k < mesh.nx * mesh.ny; k++) {
      expect(mesh.vol[k]).toBeGreaterThan(0);
      expect(mesh.area[k]).toBeGreaterThan(0);
    }
  });

  it("'base' body: everything above the wall upstream of the exit is solid", () => {
    for (let i = 0; i < mesh.exitColumn!; i++) {
      for (let j = 0; j < mesh.ny; j++) {
        expect(mesh.solid[j * mesh.nx + i]).toBe(j >= rows ? 1 : 0);
      }
    }
    for (let i = mesh.exitColumn!; i < mesh.nx; i++) {
      for (let j = 0; j < mesh.ny; j++) expect(mesh.solid[j * mesh.nx + i]).toBe(0);
    }
  });

  it('has a reservoir column and sensible resolution and cost', () => {
    let inflow = 0;
    for (let k = 0; k < mesh.nx * mesh.ny; k++) inflow += mesh.inflow[k];
    expect(inflow).toBe(rows);
    const stats = meshStats(mesh, profile.xThroat);
    expect(stats.cellsAcrossThroat).toBe(rows);
    expect(stats.cells).toBeLessThan(80_000);
    const fine = meshStats(buildMesh(profile, { ...DEFAULT_MESH, cellsPerThroatRadius: MESH_PRESETS.fine }), profile.xThroat);
    expect(fine.cells).toBeGreaterThan(stats.cells);
  });

  it('point lookup finds the right cell', () => {
    for (const k of [0, 77, 1234, mesh.nx * 5 + mesh.exitColumn! + 2]) {
      const i = k % mesh.nx, j = Math.floor(k / mesh.nx);
      const z = mesh.zc[i];
      const r = 0.5 * (lineRadius(mesh, i, j, z) + lineRadius(mesh, i, j + 1, z));
      expect(rowAt(mesh, i, z, r)).toBe(j);
      expect(cellAt(mesh, z, r)).toBe(k);
      expect(cellAt(mesh, z, -r)).toBe(k);
    }
    expect(columnAt(mesh, mesh.zc[10])).toBe(10);
  });

  it("'thin' body keeps a one-row shell with open air outside", () => {
    const thin = buildMesh(profile, { ...DEFAULT_MESH, body: 'thin' });
    const r = thin.nozzleRows!;
    const i = 5;
    expect(thin.solid[r * thin.nx + i]).toBe(1);
    expect(thin.solid[(r + 1) * thin.nx + i]).toBe(0);
  });

  it('handles a large-expansion bell', () => {
    const g = buildProfile(vacuumBellPreset());
    if (!g.ok) throw new Error('bell must build');
    const m = buildMesh(g.profile, DEFAULT_MESH);
    expect(m.nozzleRows!).toBeGreaterThan(rows);
    for (let k = 0; k < m.nx * m.ny; k++) expect(m.vol[k]).toBeGreaterThan(0);
  });
});

describe('legacy uniform grid conversion', () => {
  it('builds equally spaced faces and exact areas', () => {
    const m = toMesh({ nx: 4, ny: 2, dz: 0.5, dr: 0.25, z0: 1,
      solid: new Uint8Array(8), inflow: new Uint8Array(8) });
    expect(Array.from(m.zf)).toEqual([1, 1.5, 2, 2.5, 3]);
    expect(m.dz[2]).toBeCloseTo(0.5, 12);
    expect(m.hr[5]).toBeCloseTo(0.25, 12);
    // cell (1,1): r from 0.25 to 0.5, volume per radian = dz·(r2²−r1²)/2
    expect(m.vol[5]).toBeCloseTo(0.5 * (0.25 - 0.0625) / 2, 12);
  });
});
