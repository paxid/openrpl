import type { CaseSpec } from '../case';
import { syncCase } from '../case';
import { toCsv } from '../../export/csv';
import { isaAtmosphere } from '../../physics/atmosphere';

export { isaAtmosphere };

/**
 * Parameter studies: one base case swept over a single operating or geometric
 * parameter. Every case runs the steady (local time step) solver until its
 * thrust and mass flow plateau, so the gallery compares end states.
 */

export type StudyParamId = 'altitude' | 'npr' | 'P0' | 'throttle' | 'expansion';
export type StudyMesh = 'fast' | 'fine' | 'ultra';

export interface StudyParamDef {
  id: StudyParamId;
  label: string;
  unit: string;
  csvKey: string;
  min: number; max: number;
  defFrom: number; defTo: number; defSpacing: 'linear' | 'log';
  tip: string;
  apply(c: CaseSpec, v: number): CaseSpec;
  fmt(v: number): string;
}

const trim = (v: number, d = 3) => String(Number(v.toPrecision(d)));

export const STUDY_PARAMS: StudyParamDef[] = [
  {
    id: 'altitude', label: 'Altitude', unit: 'km', csvKey: 'altitude_km', min: 0, max: 47,
    defFrom: 0, defTo: 30, defSpacing: 'linear',
    tip: 'Flies the engine up through the standard atmosphere: ambient pressure falls, the plume swells from over- to under-expanded.',
    apply: (c, v) => {
      const a = isaAtmosphere(v * 1000);
      return { ...c, operating: { ...c.operating, Pa: a.p, Ta: a.T } };
    },
    fmt: (v) => `${trim(v)} km`,
  },
  {
    id: 'npr', label: 'Nozzle pressure ratio', unit: 'P0/Pa', csvKey: 'npr', min: 2, max: 5000,
    defFrom: 20, defTo: 400, defSpacing: 'log',
    tip: 'Chamber pressure over ambient pressure: the single number that sets the plume shape. Low NPR = overexpanded (pinched plume, shock diamonds); high NPR = underexpanded (bulging plume).',
    apply: (c, v) => ({ ...c, operating: { ...c.operating, Pa: (c.operating.P0 * c.operating.throttle) / v } }),
    fmt: (v) => `NPR ${trim(v)}`,
  },
  {
    id: 'P0', label: 'Chamber pressure', unit: 'MPa', csvKey: 'chamber_pressure_MPa', min: 0.3, max: 30,
    defFrom: 2, defTo: 15, defSpacing: 'linear',
    tip: 'Total pressure at the injector face. Mass flow and thrust scale almost linearly with it.',
    apply: (c, v) => ({ ...c, operating: { ...c.operating, P0: v * 1e6 } }),
    fmt: (v) => `${trim(v)} MPa`,
  },
  {
    id: 'throttle', label: 'Throttle', unit: '%', csvKey: 'throttle_pct', min: 10, max: 120,
    defFrom: 40, defTo: 100, defSpacing: 'linear',
    tip: 'Fraction of nominal chamber pressure. Deep throttling of a big nozzle at sea level drives it into separation.',
    apply: (c, v) => ({ ...c, operating: { ...c.operating, throttle: v / 100 } }),
    fmt: (v) => `${trim(v)} %`,
  },
  {
    id: 'expansion', label: 'Expansion ratio', unit: 'ε', csvKey: 'expansion_ratio', min: 1.5, max: 120,
    defFrom: 4, defTo: 40, defSpacing: 'log',
    tip: 'Exit area over throat area. Each case gets its own contour and mesh.',
    apply: (c, v) => ({ ...c, geometry: { ...c.geometry, expansionRatio: v } }),
    fmt: (v) => `ε ${trim(v)}`,
  },
];

export function studyParam(id: StudyParamId): StudyParamDef {
  return STUDY_PARAMS.find((p) => p.id === id) ?? STUDY_PARAMS[0];
}

export interface StudySpec {
  param: StudyParamId;
  from: number;
  to: number;
  count: number;
  spacing: 'linear' | 'log';
  mesh: StudyMesh;
  maxIters: number;
  /** relative band thrust and mass flow must stay inside over the plateau window */
  tol: number;
  /** parallel solver workers */
  workers: number;
}

export const MAX_STUDY_CASES = 12;

export const DEFAULT_STUDY: StudySpec = {
  param: 'altitude', from: 0, to: 30, count: 6, spacing: 'linear',
  mesh: 'fast', maxIters: 14000, tol: 0.005, workers: 2,
};

export function studyValues(spec: StudySpec): number[] {
  const n = Math.max(1, Math.min(MAX_STUDY_CASES, Math.round(spec.count)));
  if (n === 1) return [spec.from];
  const log = spec.spacing === 'log' && spec.from > 0 && spec.to > 0;
  return Array.from({ length: n }, (_, k) => {
    const f = k / (n - 1);
    const v = log
      ? Math.exp(Math.log(spec.from) + f * (Math.log(spec.to) - Math.log(spec.from)))
      : spec.from + f * (spec.to - spec.from);
    return k === n - 1 ? spec.to : k === 0 ? spec.from : v;
  });
}

export interface StudyCase { index: number; value: number; label: string; c: CaseSpec }

export function studyCases(base: CaseSpec, spec: StudySpec): StudyCase[] {
  const def = studyParam(spec.param);
  return studyValues(spec).map((value, index) => {
    const swept = syncCase(def.apply(structuredClone(base), value));
    const label = def.fmt(value);
    return {
      index, value, label,
      c: {
        ...swept,
        name: `${base.name} · ${label}`,
        mesh: { ...swept.mesh, preset: spec.mesh },
        solver: { ...swept.solver, mode: 'steady', maxIters: spec.maxIters },
      },
    };
  });
}

export interface MonitorSample { steps: number; thrust: number; mdot: number }

/**
 * True once thrust and exit mass flow have stayed within ±tol (relative) of
 * their window mean for the last `window` iterations.
 */
export function plateaued(samples: MonitorSample[], window = 1000, tol = 0.005, minSteps = 2000): boolean {
  const n = samples.length;
  if (n < 3) return false;
  const last = samples[n - 1].steps;
  if (last < minSteps) return false;
  const lo = last - window;
  if (samples[0].steps > lo) return false;
  const win = samples.filter((s) => s.steps >= lo);
  if (win.length < 3) return false;
  for (const key of ['thrust', 'mdot'] as const) {
    let mean = 0;
    for (const s of win) mean += s[key];
    mean /= win.length;
    if (!Number.isFinite(mean) || mean === 0) return false;
    for (const s of win) if (Math.abs(s[key] / mean - 1) > tol) return false;
  }
  return true;
}

export interface StudyRow {
  value: number; label: string;
  thrust2D: number; isp2D: number; mdotThroat: number; mdotExit: number; exitM2D: number;
  thrust1D: number; isp1D: number; mdot1D: number; exitM1D: number; regime1D: string;
  sep1D: boolean; sep2D: boolean;
  /** area ratio where the 2D flow left the wall; null if attached or not modelled */
  sepAreaRatio: number | null;
  iters: number; stop: 'plateau' | 'converged' | 'max-iters' | 'stopped'; wallSeconds: number;
}

export function studyCsv(param: StudyParamId, rows: StudyRow[]): string {
  const def = studyParam(param);
  return toCsv(
    [def.csvKey, 'label', 'thrust_2D_N', 'thrust_1D_N', 'isp_2D_s', 'isp_1D_s', 'mdot_throat_kg_s',
      'mdot_exit_kg_s', 'mdot_1D_kg_s', 'exit_mach_axis_2D', 'exit_mach_1D', 'regime_1D',
      'separation_screen_1D', 'separation_screen_2D', 'separated_at_area_ratio', 'iterations', 'stop_reason', 'wall_time_s'],
    rows.map((r) => [
      r.value, r.label, r.thrust2D, r.thrust1D, r.isp2D, r.isp1D, r.mdotThroat, r.mdotExit, r.mdot1D,
      r.exitM2D, r.exitM1D, r.regime1D, r.sep1D ? 'yes' : 'no', r.sep2D ? 'yes' : 'no', r.sepAreaRatio ?? '', r.iters, r.stop,
      Number(r.wallSeconds.toFixed(2)),
    ]),
  );
}
