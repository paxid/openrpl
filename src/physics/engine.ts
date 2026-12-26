import {
  G0, RU, areaRatio, machFromAreaRatio, machFromPressureRatio,
  stagnationPressureRatio, stagnationTempRatio,
  shockStaticPressureRatio, shockStagnationPressureRatio,
  chokedMassFlow,
} from './gas';
import type { Profile } from './geometry';
import { screenSeparation } from './separation';

export type Regime =
  | 'no-flow' | 'unchoked' | 'shock-in-nozzle'
  | 'overexpanded' | 'ideal' | 'underexpanded';

export interface EngineInputs {
  P0: number; T0: number; gamma: number; mw: number; Pa: number;
}

export interface EngineSolution {
  regime: Regime; separationWarning: boolean;
  thrust: number; isp: number; mdot: number; cstar: number; cf: number;
  Pe: number; Te: number; Me: number; Ve: number; epsilon: number;
  Pa: number;                 // ambient at the solved operating point
  shockX: number | null;
  M: Float64Array; P: Float64Array; T: Float64Array;
  /** Performance if the flow leaves the wall where Schmucker's criterion says; null when it stays attached. */
  separated: SeparatedFlow | null;
}

export interface SeparatedFlow { x: number; areaRatio: number; thrust: number; isp: number; cf: number }

/** The same solution with the thrust, Isp and CF of the separated flow, if it separates. */
export function withSeparation(s: EngineSolution): EngineSolution {
  if (!s.separated) return s;
  const { thrust, isp, cf } = s.separated;
  return { ...s, thrust, isp, cf };
}

const IDEAL_TOL = 1e-3;          // relative window for "ideally expanded"
const SEPARATION_RATIO = 0.4;    // Summerfield: separated if Pe < 0.4 Pa

export function solveEngine(profile: Profile, inp: EngineInputs): EngineSolution {
  const { P0, T0, gamma, mw, Pa } = inp;
  const R = RU / mw;
  const { n, A, Astar, Ae, epsilon, throatIndex, x } = profile;

  const M = new Float64Array(n), P = new Float64Array(n), T = new Float64Array(n);

  const base = {
    epsilon, Pa, shockX: null as number | null, M, P, T,
    separationWarning: false,
    separated: null as SeparatedFlow | null,
  };

  /**
   * Past the separation station ambient air fills the nozzle, so the wall there
   * adds nothing and thrust is what the stream carries through that station.
   */
  const separatedFlow = (mdot: number): SeparatedFlow | null => {
    const at = screenSeparation(x, P, M, Pa, 'schmucker', throatIndex);
    if (!at.separates) return null;
    let i = throatIndex;
    while (i < n - 1 && x[i] < at.x!) i++;
    const thrust = mdot * M[i] * Math.sqrt(gamma * R * T[i]) + (P[i] - Pa) * A[i];
    return { x: x[i], areaRatio: A[i] / Astar, thrust, isp: thrust / (mdot * G0), cf: thrust / (P0 * Astar) };
  };

  // --- Regime 1: no flow -------------------------------------------------
  if (Pa >= P0) {
    P.fill(Math.min(P0, Pa)); T.fill(T0); // M stays 0
    return {
      ...base, regime: 'no-flow',
      thrust: 0, isp: 0, mdot: 0, cstar: 0, cf: 0,
      Pe: Pa, Te: T0, Me: 0, Ve: 0,
    };
  }

  // Critical back-pressures for classification
  const MeSup = machFromAreaRatio(gamma, epsilon, 'supersonic');
  const MeSub = machFromAreaRatio(gamma, epsilon, 'subsonic');
  const PeSup = P0 / stagnationPressureRatio(gamma, MeSup);
  const PSub = P0 / stagnationPressureRatio(gamma, MeSub);
  const PNse = PeSup * shockStaticPressureRatio(gamma, MeSup);

  const fillIsentropic = (
    from: number, to: number, branch: 'subsonic' | 'supersonic',
    AstarEff: number, P0Eff: number,
  ): void => {
    for (let i = from; i <= to; i++) {
      const ratio = Math.max(1, A[i] / AstarEff);
      M[i] = machFromAreaRatio(gamma, ratio, branch);
      P[i] = P0Eff / stagnationPressureRatio(gamma, M[i]);
      T[i] = T0 / stagnationTempRatio(gamma, M[i]);
    }
  };

  const exitState = (Me: number, P0Eff: number) => {
    const Te = T0 / stagnationTempRatio(gamma, Me);
    const Pe = P0Eff / stagnationPressureRatio(gamma, Me);
    const Ve = Me * Math.sqrt(gamma * R * Te);
    return { Me, Te, Pe, Ve };
  };

  // --- Regime 2: unchoked venturi flow ------------------------------------
  if (Pa > PSub) {
    const Me = machFromPressureRatio(gamma, P0 / Pa);
    const AstarEff = Ae / areaRatio(gamma, Me);
    const { Te, Pe, Ve } = exitState(Me, P0);
    const rhoE = Pe / (R * Te);
    const mdot = rhoE * Ve * Ae;
    fillIsentropic(0, n - 1, 'subsonic', AstarEff, P0);
    const thrust = mdot * Ve; // Pe == Pa
    return {
      ...base, regime: 'unchoked',
      thrust, isp: thrust / (mdot * G0), mdot,
      cstar: (P0 * Astar) / mdot, cf: thrust / (P0 * Astar),
      Pe, Te, Me, Ve,
    };
  }

  // From here the throat is sonic.
  const mdot = chokedMassFlow(P0, T0, gamma, R, Astar);
  const cstar = (P0 * Astar) / mdot;

  // --- Regime 3: normal shock inside the divergent section ---------------
  if (Pa > PNse) {
    // Exit pressure as a function of pre-shock Mach M1 (monotone decreasing).
    const exitPressure = (M1: number): { Pe: number; P02: number; Me2: number } => {
      const P02 = P0 * shockStagnationPressureRatio(gamma, M1);
      const Astar2 = Astar * (P0 / P02);          // P01 A1* = P02 A2*
      const ratio2 = Math.max(1, Ae / Astar2);
      const Me2 = machFromAreaRatio(gamma, ratio2, 'subsonic');
      return { Pe: P02 / stagnationPressureRatio(gamma, Me2), P02, Me2 };
    };
    let lo = 1 + 1e-9, hi = MeSup;
    for (let i = 0; i < 120; i++) {
      const mid = 0.5 * (lo + hi);
      if (exitPressure(mid).Pe > Pa) lo = mid; else hi = mid;
    }
    const M1 = 0.5 * (lo + hi);
    const { P02, Me2 } = exitPressure(M1);
    const Astar2 = Astar * (P0 / P02);

    // Shock station: first divergent-section sample with A >= A(M1)
    const As = Astar * areaRatio(gamma, M1);
    let shockIdx = throatIndex + 1;
    while (shockIdx < n - 1 && A[shockIdx] < As) shockIdx++;

    fillIsentropic(0, throatIndex, 'subsonic', Astar, P0);
    fillIsentropic(throatIndex, shockIdx - 1, 'supersonic', Astar, P0);
    fillIsentropic(shockIdx, n - 1, 'subsonic', Astar2, P02);

    const { Te, Pe, Ve } = exitState(Me2, P02);
    const thrust = mdot * Ve + (Pe - Pa) * Ae;
    return {
      ...base, separated: separatedFlow(mdot), regime: 'shock-in-nozzle', shockX: x[shockIdx],
      thrust, isp: thrust / (mdot * G0), mdot, cstar, cf: thrust / (P0 * Astar),
      Pe, Te, Me: Me2, Ve,
    };
  }

  // --- Regimes 4-6: full supersonic expansion -----------------------------
  fillIsentropic(0, throatIndex, 'subsonic', Astar, P0);
  fillIsentropic(throatIndex, n - 1, 'supersonic', Astar, P0);
  const { Te, Pe, Ve } = exitState(MeSup, P0);
  const thrust = mdot * Ve + (Pe - Pa) * Ae;

  let regime: Regime;
  if (Math.abs(Pa - PeSup) <= IDEAL_TOL * PeSup) regime = 'ideal';
  else if (Pa > PeSup) regime = 'overexpanded';
  else regime = 'underexpanded';

  return {
    ...base, separated: separatedFlow(mdot), regime,
    separationWarning: regime === 'overexpanded' && Pe < SEPARATION_RATIO * Pa,
    thrust, isp: thrust / (mdot * G0), mdot, cstar, cf: thrust / (P0 * Astar),
    Pe, Te, Me: MeSup, Ve,
  };
}
