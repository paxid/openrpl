import { RU } from '../physics/gas';
import { solveEngine, withSeparation, type EngineSolution } from '../physics/engine';
import type { ControlPoint, GeometryResult, Profile } from '../physics/geometry';
import { conicalPreset } from '../physics/geometry';
import {
  contourGeometry, DEFAULT_CONTOUR, type ContourInfo, type ContourSpec,
} from '../physics/contour';
import { flowT0, pickGas, syncGas, type GasSpec } from '../physics/combustion';
import { screenSeparation, type SeparationResult } from '../physics/separation';
import { DEFAULT_MESH, MESH_PRESETS, type MeshPreset, type MeshSpec } from '../physics2d/mesh';
import type { FluxScheme, Limiter, RunMode, SimConfig } from '../physics2d/euler2d';

/**
 * One case: everything needed to reproduce a flowfield run. The Studio, the
 * quasi-1D view, studies, and reports all read this single object.
 */
export interface CaseSpec {
  version: 1;
  name: string;
  gas: GasSpec;
  operating: { P0: number; Pa: number; Ta: number; throttle: number };
  sizing: { mode: 'throat' | 'thrust' | 'mdot'; throatDiameter: number; thrust: number; mdot: number };
  geometry: ContourSpec;
  mesh: { preset: MeshPreset | 'custom' } & MeshSpec;
  bc: { start: 'impulsive' | 'ramp'; rampTime: number };
  solver: {
    model: 'euler' | 'viscous';
    mode: RunMode;
    flux: FluxScheme;
    order: 1 | 2;
    limiter: Limiter;
    rk: 2 | 3;
    cfl: number;
    /** steady runs: iteration cap */
    maxIters: number;
    /** transient runs: simulated end time, s (0 = run until paused) */
    endTime: number;
    tolOrders: number;
    backend: 'auto' | 'gpu' | 'cpu';
    kinematicViscosity: number;
    /** let the flow leave the wall where measured nozzles separate */
    separation: boolean;
  };
}

/**
 * Firing areas: how much air around the engine is simulated. Length is past the
 * exit in engine lengths, radius in largest wall radii. Cells grow with distance,
 * so the largest has about three times the cells of the smallest.
 */
export const FIRING_AREAS = {
  close: { label: 'Close', plumeLength: 6, radialExtent: 9 },
  standard: { label: 'Standard', plumeLength: 10, radialExtent: 14 },
  large: { label: 'Large', plumeLength: 16, radialExtent: 22 },
  huge: { label: 'Huge', plumeLength: 28, radialExtent: 36 },
} as const;
export type FiringArea = keyof typeof FIRING_AREAS;

export function firingAreaOf(m: MeshSpec): FiringArea | 'custom' {
  const hit = (Object.keys(FIRING_AREAS) as FiringArea[]).find((k) =>
    FIRING_AREAS[k].plumeLength === m.plumeLength && FIRING_AREAS[k].radialExtent === m.radialExtent);
  return hit ?? 'custom';
}

const areaSize = (k: FiringArea) => ({ plumeLength: FIRING_AREAS[k].plumeLength, radialExtent: FIRING_AREAS[k].radialExtent });

export const DEFAULT_CASE: CaseSpec = {
  version: 1,
  name: 'LOX/RP-1 sea-level bell',
  gas: pickGas('lox-rp1', 7e6)!,
  operating: { P0: 7e6, Pa: 101325, Ta: 300, throttle: 1 },
  sizing: { mode: 'throat', throatDiameter: 0.05, thrust: 25000, mdot: 8 },
  geometry: { ...DEFAULT_CONTOUR, family: 'bell', expansionRatio: 12 },
  mesh: { preset: 'fast', ...DEFAULT_MESH, ...areaSize('standard'), body: 'thin' },
  bc: { start: 'ramp', rampTime: 0.4e-3 },
  solver: {
    model: 'euler', mode: 'transient', flux: 'hllc', order: 2, limiter: 'vanleer', rk: 2,
    cfl: 0.45, maxIters: 20000, endTime: 0.05, tolOrders: 3, backend: 'auto', kinematicViscosity: 1.5e-3,
    separation: true,
  },
};

/** The custom family starts from the quasi-1D view's spline. */
export const DEFAULT_CUSTOM_POINTS: ControlPoint[] = conicalPreset();

export interface ResolvedCase {
  geometry: GeometryResult;
  info: ContourInfo | null;
  polyline: { x: number; r: number }[];
  throatRadius: number;
  oneD: EngineSolution | null;           // quasi-1D solution at the operating point
  oneDDesign: EngineSolution | null;     // quasi-1D at full throttle (sizing basis)
  separation: { summerfield: SeparationResult; schmucker: SeparationResult } | null;
  sizingNote: string;
}

const gasInputs = (c: CaseSpec, P0: number) => ({
  P0, T0: flowT0(c.gas), gamma: c.gas.gamma, mw: c.gas.mw, Pa: c.operating.Pa,
});

/** Quasi-1D solution, with the thrust of the separated flow when the case models it. */
function solve1D(c: CaseSpec, p: Profile, P0: number): EngineSolution {
  const s = solveEngine(p, gasInputs(c, P0));
  return c.solver.separation ? withSeparation(s) : s;
}

/** Throat radius from the sizing mode (thrust and mass flow scale with Rt²). */
function sizedThroatRadius(c: CaseSpec): { Rt: number; note: string } {
  if (c.sizing.mode === 'throat') {
    return { Rt: Math.max(1e-4, c.sizing.throatDiameter / 2), note: `Throat ⌀${(c.sizing.throatDiameter * 1000).toFixed(1)} mm (given)` };
  }
  const unit = contourGeometry({ ...c.geometry, throatRadius: 1 });
  if (!unit.geometry.ok) return { Rt: c.sizing.throatDiameter / 2, note: 'Sizing skipped: invalid contour' };
  const s = solve1D(c, unit.geometry.profile, c.operating.P0);
  if (c.sizing.mode === 'thrust') {
    if (!(s.thrust > 0)) return { Rt: c.sizing.throatDiameter / 2, note: 'Sizing skipped: no thrust at this operating point' };
    const Rt = Math.sqrt(c.sizing.thrust / s.thrust);
    return { Rt, note: `Sized for ${(c.sizing.thrust / 1000).toFixed(2)} kN at full throttle → throat ⌀${(Rt * 2000).toFixed(1)} mm` };
  }
  if (!(s.mdot > 0)) return { Rt: c.sizing.throatDiameter / 2, note: 'Sizing skipped: no mass flow' };
  const Rt = Math.sqrt(c.sizing.mdot / s.mdot);
  return { Rt, note: `Sized for ${c.sizing.mdot.toFixed(2)} kg/s → throat ⌀${(Rt * 2000).toFixed(1)} mm` };
}

/** Table-driven gas numbers follow the design chamber pressure and mixture ratio. */
export function syncCase(c: CaseSpec): CaseSpec {
  const gas = syncGas(c.gas, c.operating.P0);
  return gas === c.gas ? c : { ...c, gas };
}

export function resolveCase(c: CaseSpec): ResolvedCase {
  const { Rt, note } = sizedThroatRadius(c);
  const { geometry, info, polyline } = contourGeometry({ ...c.geometry, throatRadius: Rt });
  if (!geometry.ok) {
    return { geometry, info, polyline, throatRadius: Rt, oneD: null, oneDDesign: null, separation: null, sizingNote: note };
  }
  const p = geometry.profile;
  const oneD = solve1D(c, p, c.operating.P0 * c.operating.throttle);
  const oneDDesign = c.operating.throttle === 1 ? oneD : solve1D(c, p, c.operating.P0);
  const separation = {
    summerfield: screenSeparation(p.x, oneD.P, oneD.M, c.operating.Pa, 'summerfield', p.throatIndex),
    schmucker: screenSeparation(p.x, oneD.P, oneD.M, c.operating.Pa, 'schmucker', p.throatIndex),
  };
  return { geometry, info, polyline, throatRadius: Rt, oneD, oneDDesign, separation, sizingNote: note };
}

export function meshSpecOf(c: CaseSpec): MeshSpec {
  const cpr = c.mesh.preset === 'custom' ? c.mesh.cellsPerThroatRadius : MESH_PRESETS[c.mesh.preset];
  return { ...c.mesh, cellsPerThroatRadius: cpr };
}

export function simConfigOf(c: CaseSpec): SimConfig {
  return {
    gamma: c.gas.gamma, R: RU / c.gas.mw,
    P0: c.operating.P0 * c.operating.throttle, T0: flowT0(c.gas),
    Pa: c.operating.Pa, Ta: c.operating.Ta,
    viscous: c.solver.model === 'viscous',
    kinematicViscosity: c.solver.kinematicViscosity,
    prandtl: 0.72,
    separation: c.solver.separation,
    flux: c.solver.flux, order: c.solver.order, limiter: c.solver.limiter, rk: c.solver.rk,
    mode: c.solver.mode,
    startRamp: c.bc.start === 'ramp' && c.solver.mode === 'transient' ? c.bc.rampTime : 0,
    farField: 'pressure',
  };
}

/**
 * Stable hash of everything that changes the solution, except the throttle,
 * which the running solver can follow live without invalidating results.
 */
export function solveHash(c: CaseSpec): string {
  const { operating, solver, ...rest } = c;
  // stopping criteria only decide how long to run, not what the solution is
  const { maxIters: _m, endTime: _e, tolOrders: _t, ...solve } = solver;
  const key = JSON.stringify({ ...rest, solver: solve, name: undefined, operating: { ...operating, throttle: undefined } });
  let h = 2166136261;
  for (let i = 0; i < key.length; i++) {
    h ^= key.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}

/** When a run stops: transient on simulated time, steady on iterations (or the residual target). */
export function runLimits(c: CaseSpec): { maxIters: number; endTime: number } {
  if (c.solver.mode === 'steady') return { maxIters: Math.max(1, c.solver.maxIters), endTime: Infinity };
  return { maxIters: Infinity, endTime: c.solver.endTime > 0 ? c.solver.endTime : Infinity };
}

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** Parse a saved project or stored case, filling anything missing from the defaults. */
export function parseCase(raw: unknown): CaseSpec | null {
  if (!raw || typeof raw !== 'object') return null;
  const v = raw as Partial<CaseSpec>;
  const merged: CaseSpec = {
    ...DEFAULT_CASE,
    ...v,
    version: 1,
    // saved without a mixture ratio or efficiency: keep its own numbers, loss-free as before
    gas: v.gas ? { ...DEFAULT_CASE.gas, of: undefined, efficiency: undefined, ...v.gas } : DEFAULT_CASE.gas,
    operating: { ...DEFAULT_CASE.operating, ...(v.operating ?? {}) },
    sizing: { ...DEFAULT_CASE.sizing, ...(v.sizing ?? {}) },
    geometry: { ...DEFAULT_CASE.geometry, ...(v.geometry ?? {}) },
    mesh: { ...DEFAULT_CASE.mesh, ...(v.mesh ?? {}) },
    bc: { ...DEFAULT_CASE.bc, ...(v.bc ?? {}) },
    solver: { ...DEFAULT_CASE.solver, ...(v.solver ?? {}) },
  };
  const nums = [
    merged.gas.gamma, merged.gas.Tc, merged.gas.mw, merged.operating.P0, merged.operating.Pa,
    merged.operating.Ta, merged.operating.throttle, merged.geometry.expansionRatio,
  ];
  if (!nums.every(isNum)) return null;
  const { of, efficiency } = merged.gas;
  if (of !== undefined && !isNum(of)) return null;
  if (efficiency !== undefined && !(isNum(efficiency) && efficiency > 0 && efficiency <= 1)) return null;
  merged.gas = syncGas(merged.gas, merged.operating.P0);
  if (merged.geometry.family === 'custom' && !Array.isArray(merged.geometry.customPoints)) {
    merged.geometry.customPoints = DEFAULT_CUSTOM_POINTS;
  }
  return merged;
}

/**
 * The working case from before firing areas existed, with its engine body and
 * area never changed from the old defaults, moves to the new ones. Opened
 * project files keep what they were saved with.
 */
export function upgradeArea(c: CaseSpec): CaseSpec {
  const { body, plumeLength, radialExtent } = c.mesh;
  if (body !== 'base' || plumeLength !== DEFAULT_MESH.plumeLength || radialExtent !== DEFAULT_MESH.radialExtent) return c;
  return { ...c, mesh: { ...c.mesh, ...areaSize('standard'), body: 'thin' } };
}

export interface ProjectFile {
  app: 'openrpl';
  kind: 'project';
  version: 1;
  savedAt: string;
  case: CaseSpec;
}

export function projectFile(c: CaseSpec): ProjectFile {
  return { app: 'openrpl', kind: 'project', version: 1, savedAt: new Date().toISOString(), case: c };
}

export function parseProject(text: string): CaseSpec | null {
  try {
    const v = JSON.parse(text) as Partial<ProjectFile> & Partial<CaseSpec>;
    if (v && v.app === 'openrpl' && v.case) return parseCase(v.case);
    return parseCase(v); // a bare case also opens
  } catch {
    return null;
  }
}
