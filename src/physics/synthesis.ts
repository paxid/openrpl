import { solveEngine, type EngineSolution } from './engine';
import {
  bellPreset,
  buildProfile,
  compactPreset,
  conicalPreset,
  dualBellPreset,
  longConicalPreset,
  microPreset,
  vacuumBellPreset,
  type ControlPoint,
  type Profile,
} from './geometry';
import { flowT0, pickGas, syncGas, type GasSpec } from './combustion';
import { PROPELLANTS } from './propellants';

/*
 * Mission-driven synthesis: sweep every contour family across chamber
 * pressures with the full off-design solver, scale each result to the target
 * thrust by geometric similarity (areas and mass flow scale with the square
 * of the length scale; Isp, c*, CF are intensive and unchanged), and score it
 * against the chosen objective.
 */

export type Goal = 'efficiency' | 'balanced' | 'compact';

export interface Candidate {
  name: string;
  points: ControlPoint[];
  profile: Profile;
  solution: EngineSolution;
  pressure: number;
  scale: number;
  throatDiameter: number;
  exitDiameter: number;
  length: number;
  momentumThrust: number;
  pressureThrust: number;
  score: number;
  fit: number;
}

export interface RunConfig {
  id: number;
  goal: Goal;
  propellant: string;
  /** mixture ratio; missing uses the propellant's starting value */
  of?: number;
  efficiency?: number;
  atmosphere: string;
  targetThrustKn: number;
  maxPressureMpa: number;
  maxThroatMm: number;
}

export const SHAPES = [
  { name: 'Compact sea-level nozzle', family: 'SHORT CONTOUR', points: compactPreset() },
  { name: 'Short-cone RCS nozzle', family: 'MICRO CONTOUR', points: microPreset() },
  { name: 'Conical nozzle', family: 'ROBUST BASELINE', points: conicalPreset() },
  { name: '80% bell nozzle', family: 'OPTIMIZED BELL', points: bellPreset() },
  { name: 'Long conical nozzle', family: 'EXTENDED CONE', points: longConicalPreset() },
  { name: 'Dual-bell nozzle', family: 'ALTITUDE COMPENSATING', points: dualBellPreset() },
  { name: 'Vacuum bell nozzle', family: 'HIGH EXPANSION', points: vacuumBellPreset() },
];
export const PRESSURE_STEPS = 40;
export const SEARCH_POINTS = SHAPES.length * PRESSURE_STEPS;
export const ATMOSPHERES = [
  { name: 'Sea level', pressure: 101325, note: '101.3 kPa' },
  { name: '10 km altitude', pressure: 26436, note: '26.4 kPa' },
  { name: '25 km altitude', pressure: 2549, note: '2.55 kPa' },
  { name: 'Vacuum', pressure: 0, note: '0 Pa' },
];

const clamp = (value: number, low: number, high: number) =>
  Math.min(high, Math.max(low, value));

export function evaluateCandidate(
  candidate: Omit<Candidate, 'score' | 'fit'>,
  goal: Goal,
  maxPressure: number,
  maxThroat: number,
): Pick<Candidate, 'score' | 'fit'> {
  const { solution, pressure, length, exitDiameter, throatDiameter } = candidate;
  const pressureUse = pressure / maxPressure;
  const oversize = Math.max(0, throatDiameter / maxThroat - 1);
  const exitMismatch = solution.Pa > 0
    ? Math.abs(Math.log(Math.max(solution.Pe, 1) / solution.Pa))
    : 0;
  const regimeCost = solution.separationWarning ? 260
    : solution.regime === 'shock-in-nozzle' ? 320
      : solution.regime === 'overexpanded' ? 14 : 0;

  let score: number;
  if (goal === 'efficiency') {
    score = solution.isp * 4.2 + solution.cf * 22 - exitMismatch * 10
      - pressureUse * 4 - oversize * 400 - regimeCost;
  } else if (goal === 'compact') {
    score = solution.isp * 1.45 + solution.cf * 12 - length * 150
      - exitDiameter * 0.38 - pressureUse * 5 - oversize * 520 - regimeCost;
  } else {
    score = solution.isp * 2.5 + solution.cf * 25 - length * 42
      - exitDiameter * 0.13 - pressureUse * 8 - exitMismatch * 5
      - oversize * 460 - regimeCost;
  }

  const packagingFit = clamp(100 - oversize * 180, 0, 100);
  const expansionFit = solution.Pa === 0 ? 96 : clamp(100 - exitMismatch * 34, 0, 100);
  const regimeFit = solution.separationWarning ? 42
    : solution.regime === 'shock-in-nozzle' ? 25
      : solution.regime === 'overexpanded' ? 82 : 96;
  const fit = Math.round(0.5 * packagingFit + 0.3 * expansionFit + 0.2 * regimeFit);
  return { score, fit };
}

/** Combustion gas of a mission at one chamber pressure (Pa). */
export function missionGas(run: Pick<RunConfig, 'propellant' | 'of' | 'efficiency'>, P0: number): GasSpec {
  const gas = pickGas(run.propellant, P0) ?? pickGas(PROPELLANTS[0].id, P0)!;
  return syncGas({
    ...gas,
    ...(gas.of !== undefined && run.of !== undefined ? { of: run.of } : {}),
    ...(run.efficiency !== undefined ? { efficiency: run.efficiency } : {}),
  }, P0);
}

export function optimize(run: RunConfig, ambientPressure: number): Candidate[] {
  const targetThrust = Math.max(100, run.targetThrustKn * 1000);
  const maxPressure = Math.max(2e5, run.maxPressureMpa * 1e6);
  const maxThroat = Math.max(5, run.maxThroatMm);
  const candidates: Candidate[] = [];

  for (const shape of SHAPES) {
    const geometry = buildProfile(shape.points);
    if (!geometry.ok) continue;

    for (let step = 0; step < PRESSURE_STEPS; step++) {
      const pressure = Math.max(2e5, maxPressure * (0.16 + 0.84 * step / (PRESSURE_STEPS - 1)));
      const gas = missionGas(run, pressure);
      const raw = solveEngine(geometry.profile, {
        P0: pressure,
        T0: flowT0(gas),
        gamma: gas.gamma,
        mw: gas.mw,
        Pa: ambientPressure,
      });
      if (raw.thrust <= 0 || raw.regime === 'no-flow' || raw.regime === 'unchoked') continue;

      const scale = Math.sqrt(targetThrust / raw.thrust);
      const areaScale = scale * scale;
      const throatRadius = geometry.profile.r[geometry.profile.throatIndex] * scale;
      const exitRadius = geometry.profile.r[geometry.profile.n - 1] * scale;
      const mdot = raw.mdot * areaScale;
      const momentumThrust = mdot * raw.Ve;
      const pressureThrust = (raw.Pe - ambientPressure) * geometry.profile.Ae * areaScale;
      const base: Omit<Candidate, 'score' | 'fit'> = {
        name: shape.name,
        points: shape.points,
        profile: geometry.profile,
        solution: { ...raw, thrust: raw.thrust * areaScale, mdot },
        pressure,
        scale,
        throatDiameter: throatRadius * 2000,
        exitDiameter: exitRadius * 2000,
        length: (geometry.profile.x[geometry.profile.n - 1] - geometry.profile.x[0]) * scale,
        momentumThrust,
        pressureThrust,
      };
      candidates.push({ ...base, ...evaluateCandidate(base, run.goal, maxPressure, maxThroat) });
    }
  }
  // Trade space = the best operating point of each contour family, so the
  // ranking compares genuinely different designs rather than one nozzle at
  // neighbouring pressures.
  const bestPerFamily = new Map<string, Candidate>();
  for (const c of candidates) {
    const cur = bestPerFamily.get(c.name);
    if (!cur || c.score > cur.score) bestPerFamily.set(c.name, c);
  }
  return [...bestPerFamily.values()].sort((a, b) => b.score - a.score);
}
