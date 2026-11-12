import type { Profile } from '../physics/geometry';

/**
 * Column-wise body-fitted z–r mesh. Columns are vertical strips between axial
 * faces zf[i]..zf[i+1]; every column has its own radial node positions, so
 * cells are trapezoids with vertical left/right edges and sloped top/bottom
 * edges. Inside the nozzle the radial lines follow the wall contour, so the
 * wall is an exact grid line rather than a stair-step. Cell (i, j) has index
 * k = j·nx + i; node (i, j) has index i·(ny+1) + j.
 *
 * All areas and volumes are per radian of the axisymmetric body:
 *   axial face  i, row j : ∫ r dr                 = (R_top² − R_bot²)/2
 *   radial face i, line j: ∫ r ds over the segment = L·(r₁ + r₂)/2
 *   cell volume          : ∫∫ r dr dz (exact for linear edges)
 * With these, a uniform-pressure field is preserved to round-off.
 */
export interface Mesh {
  nx: number; ny: number;
  zf: Float64Array;       // nx+1 axial face positions
  RN: Float64Array;       // (nx+1)·(ny+1) node radii; RN[i·(ny+1)+j]
  zc: Float64Array;       // nx column centres
  dz: Float64Array;       // nx column widths
  rc: Float64Array;       // nx·ny cell centroid radius (volume / planar area)
  hr: Float64Array;       // nx·ny radial cell height at the column centre
  area: Float64Array;     // nx·ny planar (z–r) cell area
  vol: Float64Array;      // nx·ny volume per radian
  csArea: Float64Array;   // nx·ny cross-section area through the column centre, m² (full 2π)
  axA: Float64Array;      // (nx+1)·ny axial-face areas; index j·(nx+1)+i
  rdA: Float64Array;      // nx·(ny+1) radial-face areas; index j·nx+i (face below row j)
  rdNz: Float64Array;     // unit normal of radial faces, pointing toward +j
  rdNr: Float64Array;
  solid: Uint8Array;      // 1 = wall/body cell
  inflow: Uint8Array;     // 1 = reservoir cell held at chamber stagnation state
  /** Rows inside the nozzle (body-fitted meshes); the wall is node line `nozzleRows`. */
  nozzleRows?: number;
  /** First column downstream of the exit plane (body-fitted meshes). */
  exitColumn?: number;
}

/** Legacy uniform grid descriptor; accepted anywhere a Mesh is. */
export interface Grid2D {
  nx: number; ny: number;
  dz: number; dr: number;
  z0: number;
  solid: Uint8Array;
  inflow: Uint8Array;
}

export const isMesh = (g: Grid2D | Mesh): g is Mesh => (g as Mesh).zf !== undefined;

export const nodeIndex = (m: Mesh, i: number, j: number): number => i * (m.ny + 1) + j;

/** Build every derived geometric quantity from faces and node radii. */
export function meshFromNodes(
  zf: Float64Array, RN: Float64Array, ny: number,
  solid: Uint8Array, inflow: Uint8Array,
): Mesh {
  const nx = zf.length - 1;
  const N = (i: number, j: number) => RN[i * (ny + 1) + j];
  const zc = new Float64Array(nx), dz = new Float64Array(nx);
  for (let i = 0; i < nx; i++) { zc[i] = 0.5 * (zf[i] + zf[i + 1]); dz[i] = zf[i + 1] - zf[i]; }

  const n = nx * ny;
  const rc = new Float64Array(n), hr = new Float64Array(n), area = new Float64Array(n);
  const vol = new Float64Array(n), csArea = new Float64Array(n);
  for (let j = 0; j < ny; j++) {
    for (let i = 0; i < nx; i++) {
      const k = j * nx + i;
      const b0 = N(i, j), b1 = N(i + 1, j), t0 = N(i, j + 1), t1 = N(i + 1, j + 1);
      const bm = 0.5 * (b0 + b1), tm = 0.5 * (t0 + t1);
      const a = dz[i] * (tm - bm);
      // Simpson is exact for the quadratic integrand (R_top² − R_bot²)/2.
      const f = (t: number, b: number) => 0.5 * (t * t - b * b);
      const v = (dz[i] / 6) * (f(t0, b0) + 4 * f(tm, bm) + f(t1, b1));
      area[k] = a; vol[k] = v;
      rc[k] = a > 0 ? v / a : bm;
      hr[k] = tm - bm;
      csArea[k] = Math.PI * (tm * tm - bm * bm);
    }
  }

  const axA = new Float64Array((nx + 1) * ny);
  for (let j = 0; j < ny; j++) {
    for (let i = 0; i <= nx; i++) {
      const b = N(i, j), t = N(i, j + 1);
      axA[j * (nx + 1) + i] = 0.5 * (t * t - b * b);
    }
  }
  const rdA = new Float64Array(nx * (ny + 1));
  const rdNz = new Float64Array(nx * (ny + 1)), rdNr = new Float64Array(nx * (ny + 1));
  for (let j = 0; j <= ny; j++) {
    for (let i = 0; i < nx; i++) {
      const r1 = N(i, j), r2 = N(i + 1, j);
      const ddz = dz[i], ddr = r2 - r1;
      const L = Math.hypot(ddz, ddr);
      const f = j * nx + i;
      rdA[f] = L * 0.5 * (r1 + r2);
      rdNz[f] = -ddr / L;
      rdNr[f] = ddz / L;
    }
  }
  return { nx, ny, zf, RN, zc, dz, rc, hr, area, vol, csArea, axA, rdA, rdNz, rdNr, solid, inflow };
}

/** Rectilinear mesh (identical node radii in every column). */
export function meshFromFaces(
  zf: Float64Array, rf: Float64Array, solid: Uint8Array, inflow: Uint8Array,
): Mesh {
  const nx = zf.length - 1, ny = rf.length - 1;
  const RN = new Float64Array((nx + 1) * (ny + 1));
  for (let i = 0; i <= nx; i++) for (let j = 0; j <= ny; j++) RN[i * (ny + 1) + j] = rf[j];
  return meshFromNodes(zf, RN, ny, solid, inflow);
}

export function toMesh(g: Grid2D | Mesh): Mesh {
  if (isMesh(g)) return g;
  const zf = new Float64Array(g.nx + 1), rf = new Float64Array(g.ny + 1);
  for (let i = 0; i <= g.nx; i++) zf[i] = g.z0 + i * g.dz;
  for (let j = 0; j <= g.ny; j++) rf[j] = j * g.dr;
  return meshFromFaces(zf, rf, g.solid, g.inflow);
}

/**
 * Face positions covering `length` after `start`: cell sizes grow geometrically
 * from h·g (ratio g) and are capped at hMax, then rescaled so the last face
 * lands exactly on start + length. Returns faces after `start` (not including it).
 */
export function growthFaces(
  start: number, length: number, h: number, g: number, hMax: number,
): number[] {
  if (length <= 0) return [];
  const sizes: number[] = [];
  let sum = 0, s = h;
  while (sum < length) {
    s = Math.min(hMax, s * g);
    sizes.push(s);
    sum += s;
  }
  if (sizes.length > 1 && sum - length > 0.5 * sizes[sizes.length - 1]) {
    sum -= sizes.pop()!;
  }
  const f = length / sum;
  const faces: number[] = [];
  let z = start;
  for (const sz of sizes) { z += sz * f; faces.push(z); }
  faces[faces.length - 1] = start + length;
  return faces;
}

/** Uniform faces from a to b inclusive with spacing as close to h as possible. */
export function uniformFaces(a: number, b: number, h: number): number[] {
  const n = Math.max(1, Math.round((b - a) / h));
  return Array.from({ length: n + 1 }, (_, i) => a + ((b - a) * i) / n);
}

export type BodyModel = 'base' | 'thin';

export interface MeshSpec {
  cellsPerThroatRadius: number;  // axial resolution: Δz = Rt / this
  exitSpacing: number;           // radial spacing at the exit plane, × Δz (sets nozzle rows)
  plumeLength: number;           // domain past the exit plane, × nozzle length
  radialExtent: number;          // domain radius, × max wall radius
  fineDownstream: number;        // uniform-fine region past the exit, × nozzle length
  fineRadial: number;            // uniform-fine radial region, × max wall radius
  growth: number;                // geometric growth ratio outside the fine regions
  maxCellRatio: number;          // largest cell / finest axial cell
  body: BodyModel;
}

export type MeshPreset = 'fast' | 'fine' | 'ultra';

export const MESH_PRESETS: Record<MeshPreset, number> = {
  fast: 8, fine: 14, ultra: 24,
};

export const DEFAULT_MESH: MeshSpec = {
  cellsPerThroatRadius: MESH_PRESETS.fast,
  exitSpacing: 1.5,
  plumeLength: 5,
  radialExtent: 8,
  fineDownstream: 1,
  fineRadial: 1.5,
  growth: 1.05,
  maxCellRatio: 14,
  body: 'base',
};

/** Piecewise-linear wall radius from profile samples. */
export function wallRadiusFn(profile: Profile): (z: number) => number {
  const z0 = profile.x[0], ze = profile.x[profile.n - 1];
  return (z: number): number => {
    const t = ((z - z0) / (ze - z0)) * (profile.n - 1);
    const i = Math.max(0, Math.min(profile.n - 2, Math.floor(t)));
    const f = Math.max(0, Math.min(1, t - i));
    return profile.r[i] * (1 - f) + profile.r[i + 1] * f;
  };
}

/**
 * Body-fitted nozzle-and-plume mesh.
 * - Axial: uniform Δz = Rt/cellsPerThroatRadius from the injector face to a
 *   near-field station past the exit, then geometric growth to the far field.
 * - Nozzle columns: `nozzleRows` uniform rows from the axis to the wall, so
 *   the wall is node line nozzleRows. Rows above follow the wall and stretch
 *   to the domain top.
 * - Plume columns: the same rows up to the exit radius, uniform spacing to the
 *   fine radial limit, then geometric growth.
 * Body 'base': rows above the wall in nozzle columns are solid (flat base at
 * the exit plane). Body 'thin': only the first row above the wall is solid (a
 * shell with open air outside).
 */
export function buildMesh(profile: Profile, spec: MeshSpec): Mesh {
  const rt = profile.r[profile.throatIndex];
  const h = rt / Math.max(2, spec.cellsPerThroatRadius);
  const hMax = h * Math.max(1, spec.maxCellRatio);
  const z0 = profile.x[0], ze = profile.x[profile.n - 1];
  const lNoz = ze - z0;
  const re = profile.r[profile.n - 1];
  const rMaxWall = Math.max(...Array.from(profile.r));
  const wallR = wallRadiusFn(profile);

  // axial faces: the exit plane is a face
  const zFineEnd = ze + spec.fineDownstream * lNoz;
  const zEnd = Math.max(zFineEnd, ze + spec.plumeLength * lNoz);
  const zFaces = [
    ...uniformFaces(z0, ze, h),
    ...uniformFaces(ze, zFineEnd, h).slice(1),
    ...growthFaces(zFineEnd, zEnd - zFineEnd, h, spec.growth, hMax),
  ];
  const zf = Float64Array.from(zFaces);
  const nx = zf.length - 1;
  let exitColumn = 0;
  while (exitColumn < nx && zf[exitColumn] < ze - 1e-12) exitColumn++;

  // plume radial node line (shared by all plume columns)
  const nozzleRows = Math.max(4, Math.ceil(re / (spec.exitSpacing * h)));
  const hExit = re / nozzleRows;
  const rFineEnd = Math.max(re, spec.fineRadial * rMaxWall);
  const rTop = Math.max(rFineEnd * 1.05, spec.radialExtent * rMaxWall);
  const plumeR = [
    ...Array.from({ length: nozzleRows + 1 }, (_, j) => (re * j) / nozzleRows),
    ...uniformFaces(re, rFineEnd, hExit).slice(1),
    ...growthFaces(rFineEnd, rTop - rFineEnd, hExit, spec.growth, Math.max(hMax, hExit)),
  ];
  const ny = plumeR.length - 1;

  const RN = new Float64Array((nx + 1) * (ny + 1));
  for (let i = 0; i <= nx; i++) {
    const z = zf[i];
    const inNozzle = z <= ze + 1e-12;
    const rw = inNozzle ? wallR(z) : re;
    for (let j = 0; j <= ny; j++) {
      let r: number;
      if (!inNozzle) r = plumeR[j];
      else if (j <= nozzleRows) r = (rw * j) / nozzleRows;
      else r = rw + ((plumeR[j] - re) * (rTop - rw)) / (rTop - re);
      RN[i * (ny + 1) + j] = r;
    }
  }

  const solid = new Uint8Array(nx * ny), inflow = new Uint8Array(nx * ny);
  for (let i = 0; i < exitColumn; i++) {
    for (let j = nozzleRows; j < ny; j++) {
      if (spec.body === 'base' || j === nozzleRows) solid[j * nx + i] = 1;
    }
  }
  // Reservoir: the first column inside the nozzle.
  for (let j = 0; j < nozzleRows; j++) inflow[j * nx] = 1;

  const mesh = meshFromNodes(zf, RN, ny, solid, inflow);
  mesh.nozzleRows = nozzleRows;
  mesh.exitColumn = exitColumn;
  return mesh;
}

/** Summary numbers for the Mesh & cost panel. */
export interface MeshStats {
  cells: number; fluidCells: number;
  dzMin: number; hrMin: number; hMax: number;
  maxGrowth: number;
  cellsAcrossThroat: number;
  zLength: number; rLength: number;
}

export function meshStats(mesh: Mesh, throatZ: number): MeshStats {
  const { nx, ny, dz, hr, solid } = mesh;
  let fluid = 0, hrMin = Infinity, hMax = 0;
  for (let k = 0; k < nx * ny; k++) {
    if (solid[k]) continue;
    fluid++;
    hrMin = Math.min(hrMin, hr[k]);
    hMax = Math.max(hMax, hr[k]);
  }
  let dzMin = Infinity, maxGrowth = 1;
  for (let i = 0; i < nx; i++) {
    dzMin = Math.min(dzMin, dz[i]); hMax = Math.max(hMax, dz[i]);
    if (i > 0) maxGrowth = Math.max(maxGrowth, dz[i] / dz[i - 1], dz[i - 1] / dz[i]);
  }
  const iT = columnAt(mesh, throatZ);
  let across = 0;
  for (let j = 0; j < ny; j++) if (!solid[j * nx + iT]) across++; else break;
  return {
    cells: nx * ny, fluidCells: fluid, dzMin, hrMin, hMax, maxGrowth,
    cellsAcrossThroat: across,
    zLength: mesh.zf[nx] - mesh.zf[0],
    rLength: mesh.RN[nx * (ny + 1) + ny],
  };
}

/** Index of the cell column containing z (clamped). */
export function columnAt(mesh: Mesh, z: number): number {
  const { zf, nx } = mesh;
  if (z <= zf[0]) return 0;
  if (z >= zf[nx]) return nx - 1;
  let lo = 0, hi = nx;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (zf[mid] <= z) lo = mid; else hi = mid;
  }
  return lo;
}

/** Radius of node line j at axial position z inside column i. */
export function lineRadius(mesh: Mesh, i: number, j: number, z: number): number {
  const a = mesh.RN[i * (mesh.ny + 1) + j], b = mesh.RN[(i + 1) * (mesh.ny + 1) + j];
  const t = (z - mesh.zf[i]) / (mesh.zf[i + 1] - mesh.zf[i]);
  return a + (b - a) * Math.min(1, Math.max(0, t));
}

/** Row containing (z, r) in column i (clamped). */
export function rowAt(mesh: Mesh, i: number, z: number, r: number): number {
  const ny = mesh.ny;
  if (r <= 0) return 0;
  if (r >= lineRadius(mesh, i, ny, z)) return ny - 1;
  let lo = 0, hi = ny;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (lineRadius(mesh, i, mid, z) <= r) lo = mid; else hi = mid;
  }
  return lo;
}

/** Cell index containing (z, r), or −1 outside the domain. */
export function cellAt(mesh: Mesh, z: number, r: number): number {
  if (z < mesh.zf[0] || z > mesh.zf[mesh.nx]) return -1;
  const i = columnAt(mesh, z);
  const ar = Math.abs(r);
  if (ar > lineRadius(mesh, i, mesh.ny, z)) return -1;
  return rowAt(mesh, i, z, ar) * mesh.nx + i;
}
