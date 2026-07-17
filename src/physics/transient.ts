import {
  RU, chokedMassFlow, machFromAreaRatio, machFromPressureRatio,
  stagnationPressureRatio, stagnationTempRatio,
} from './gas';
import type { Profile } from './geometry';

export interface FiringInputs {
  T0: number; gamma: number; mw: number; Pa: number; PcTarget: number;
}

export interface FiringOptions {
  igniteAt?: number;      // s, valve-open command
  rampDuration?: number;  // s, feed spin-up
  holdDuration?: number;  // s, mainstage
  cutoffRamp?: number;    // s, valve slam
  tail?: number;          // s, recorded blowdown after cutoff
}

export interface FiringEvents {
  ignition: number;
  choked: number | null;   // throat first reaches Mach 1
  steady: number | null;   // Pc first reaches 99% of target
  cutoff: number;
  flameout: number | null; // Pc back down to ambient/2% of target
}

export interface FiringTimeline {
  dt: number;              // sample spacing, s
  t: Float64Array;
  Pc: Float64Array;
  events: FiringEvents;
  duration: number;
  chamberVolume: number;   // m^3, from the drawn contour up to the throat
}

const smoothstep = (u: number): number => {
  const x = Math.min(1, Math.max(0, u));
  return x * x * (3 - 2 * x);
};

/**
 * Quasi-steady chamber filling/blowdown:
 *   (Vc / R T0) dPc/dt = mdot_in(t) - mdot_out(Pc)
 * Tc assumed constant from ignition; each instant can then be rendered with the
 * steady solver at Pc(t). Chamber gas dynamics are much faster than the valve
 * (tau ~ ms), so the visible ramp is feed-system shaped — as on a real stand.
 */
export function simulateFiring(
  profile: Profile, inp: FiringInputs, opts: FiringOptions = {},
): FiringTimeline {
  const { T0, gamma, mw, Pa, PcTarget } = inp;
  const R = RU / mw;
  const igniteAt = opts.igniteAt ?? 0.15;
  const ramp = opts.rampDuration ?? 0.9;
  const hold = opts.holdDuration ?? 1.6;
  const cutRamp = opts.cutoffRamp ?? 0.12;
  const tail = opts.tail ?? 0.8;
  const cutoff = igniteAt + ramp + hold;
  const duration = cutoff + cutRamp + tail;

  // Chamber volume: trapezoidal integral of A(x) up to the throat.
  let Vc = 0;
  for (let i = 1; i <= profile.throatIndex; i++) {
    Vc += 0.5 * (profile.A[i] + profile.A[i - 1]) * (profile.x[i] - profile.x[i - 1]);
  }

  const mdotSS = chokedMassFlow(PcTarget, T0, gamma, R, profile.Astar);
  // Choking is geometry-referenced: the subsonic diffuser recovers pressure, so
  // the throat reaches Mach 1 when Pa drops to the subsonic-branch exit pressure
  // (Pc/Pa barely above 1 for large expansion ratios) — matching the steady solver.
  const MeSub = machFromAreaRatio(gamma, profile.epsilon, 'subsonic');
  const critRatio = stagnationPressureRatio(gamma, MeSub); // choke when Pc/Pa >= this

  const mdotOut = (Pc: number): number => {
    if (Pc <= Pa || Pc <= 0) return 0;
    if (Pa <= 0 || Pc / Pa >= critRatio) return chokedMassFlow(Pc, T0, gamma, R, profile.Astar);
    // Unchoked: exit matched to ambient, subsonic venturi flow.
    const Me = machFromPressureRatio(gamma, Pc / Pa);
    const Te = T0 / stagnationTempRatio(gamma, Me);
    const Pe = Pc / stagnationPressureRatio(gamma, Me);
    const Ve = Me * Math.sqrt(gamma * R * Te);
    return (Pe / (R * Te)) * Ve * profile.Ae;
  };

  const valve = (t: number): number => {
    if (t < igniteAt) return 0;
    const open = smoothstep((t - igniteAt) / ramp);
    if (t < cutoff) return open;
    return open * Math.max(0, 1 - (t - cutoff) / cutRamp);
  };

  // Sub-stepped explicit Euler: dt_int well under the chamber time constant.
  const tau = (Vc * PcTarget) / (R * T0 * mdotSS);
  const dt = 1e-3;
  const sub = Math.max(1, Math.ceil(dt / (tau / 5)));
  const dtInt = dt / sub;
  const nOut = Math.floor(duration / dt) + 1;

  const t = new Float64Array(nOut), Pc = new Float64Array(nOut);
  const events: FiringEvents = {
    ignition: igniteAt, choked: null, steady: null, cutoff, flameout: null,
  };

  // Unchoked equilibrium: chamber pressure where venturi outflow balances inflow.
  // (Below choking the exit conductance is huge — the chamber tracks the feed with
  // a ~microsecond time constant, so quasi-static is both stabler and truer.)
  const solveUnchokedEq = (min: number): number => {
    let lo = Pa, hi = Pa * critRatio;
    for (let k = 0; k < 60; k++) {
      const mid = 0.5 * (lo + hi);
      if (mdotOut(mid) < min) lo = mid; else hi = mid;
    }
    return 0.5 * (lo + hi);
  };

  let p = Pa; // chamber sits at ambient pre-stage
  const chokedAt = (pc: number) => (Pa <= 0 ? pc > 1 : pc / Pa >= critRatio);
  for (let i = 0; i < nOut; i++) {
    t[i] = i * dt;
    Pc[i] = p;
    if (events.choked === null && chokedAt(p)) events.choked = t[i];
    if (events.steady === null && p >= 0.99 * PcTarget) events.steady = t[i];
    if (events.flameout === null && t[i] > cutoff &&
        p <= Math.max(1.02 * Pa, 0.02 * PcTarget)) {
      events.flameout = t[i];
    }
    for (let s = 0; s < sub; s++) {
      const time = t[i] + s * dtInt;
      const min = mdotSS * valve(time);
      if (Pa > 0 && p / Pa < critRatio) {
        // Unchoked: quasi-static balance with the feed.
        if (min <= 0) { p = Pa; continue; }
        const pChoke = Pa * critRatio;
        p = mdotOut(pChoke) <= min
          ? pChoke * (1 + 1e-9)        // feed exceeds venturi capacity: throat chokes
          : solveUnchokedEq(min);
      } else {
        // Choked (or vacuum): lumped-volume ODE, throat controls the outflow.
        const dpdt = ((R * T0) / Vc) * (min - mdotOut(p));
        p = Math.max(0, p + dpdt * dtInt);
        if (Pa > 0 && p < Pa) p = Pa;
      }
    }
  }

  return { dt, t, Pc, events, duration, chamberVolume: Vc };
}
