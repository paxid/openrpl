export const G0 = 9.80665;           // m/s^2
export const RU = 8314.462618;       // J/(kmol K)

export class PhysicsError extends Error {}

export type Branch = 'subsonic' | 'supersonic';

function checkGamma(gamma: number): void {
  if (!(gamma > 1) || !Number.isFinite(gamma)) {
    throw new PhysicsError(`gamma must be finite and > 1, got ${gamma}`);
  }
}

/** T0/T = 1 + (g-1)/2 M^2 */
export function stagnationTempRatio(gamma: number, M: number): number {
  checkGamma(gamma);
  if (M < 0) throw new PhysicsError(`M must be >= 0, got ${M}`);
  return 1 + ((gamma - 1) / 2) * M * M;
}

/** P0/P = (T0/T)^(g/(g-1)) */
export function stagnationPressureRatio(gamma: number, M: number): number {
  return Math.pow(stagnationTempRatio(gamma, M), gamma / (gamma - 1));
}

/** A/A* = (1/M) [ (2/(g+1)) (1 + (g-1)/2 M^2) ]^((g+1)/(2(g-1))) */
export function areaRatio(gamma: number, M: number): number {
  checkGamma(gamma);
  if (!(M > 0)) throw new PhysicsError(`M must be > 0, got ${M}`);
  const e = (gamma + 1) / (2 * (gamma - 1));
  return Math.pow((2 / (gamma + 1)) * stagnationTempRatio(gamma, M), e) / M;
}

/** Invert A/A* -> M on the requested branch via bisection (areaRatio is
 *  strictly decreasing on (0,1] and strictly increasing on [1,inf)). */
export function machFromAreaRatio(gamma: number, ratio: number, branch: Branch): number {
  checkGamma(gamma);
  if (ratio < 1 - 1e-12) throw new PhysicsError(`A/A* must be >= 1, got ${ratio}`);
  if (ratio <= 1) return 1;
  let lo: number, hi: number;
  if (branch === 'subsonic') {
    lo = 1e-10; hi = 1;
  } else {
    lo = 1; hi = 2;
    while (areaRatio(gamma, hi) < ratio) {
      hi *= 2;
      if (hi > 1e6) throw new PhysicsError(`area ratio ${ratio} out of range`);
    }
  }
  for (let i = 0; i < 200; i++) {
    const mid = 0.5 * (lo + hi);
    const f = areaRatio(gamma, mid) - ratio;
    const lowSide = branch === 'subsonic' ? f > 0 : f < 0; // side where M is too low
    if (lowSide) lo = mid; else hi = mid;
    if (hi - lo < 1e-13 * Math.max(1, hi)) break;
  }
  return 0.5 * (lo + hi);
}

/** M from P0/P (isentropic): M = sqrt( ((P0/P)^((g-1)/g) - 1) * 2/(g-1) ) */
export function machFromPressureRatio(gamma: number, p0OverP: number): number {
  checkGamma(gamma);
  if (p0OverP < 1) throw new PhysicsError(`P0/P must be >= 1, got ${p0OverP}`);
  return Math.sqrt((Math.pow(p0OverP, (gamma - 1) / gamma) - 1) * 2 / (gamma - 1));
}

function checkShockMach(M1: number): void {
  if (M1 < 1) throw new PhysicsError(`shock requires M1 >= 1, got ${M1}`);
}

/** M2 after a normal shock */
export function shockDownstreamMach(gamma: number, M1: number): number {
  checkGamma(gamma); checkShockMach(M1);
  return Math.sqrt(
    (1 + ((gamma - 1) / 2) * M1 * M1) / (gamma * M1 * M1 - (gamma - 1) / 2),
  );
}

/** P2/P1 across a normal shock */
export function shockStaticPressureRatio(gamma: number, M1: number): number {
  checkGamma(gamma); checkShockMach(M1);
  return 1 + (2 * gamma / (gamma + 1)) * (M1 * M1 - 1);
}

/** P02/P01 across a normal shock (Rayleigh-Pitot form) */
export function shockStagnationPressureRatio(gamma: number, M1: number): number {
  checkGamma(gamma); checkShockMach(M1);
  const a = Math.pow(
    ((gamma + 1) / 2 * M1 * M1) / (1 + ((gamma - 1) / 2) * M1 * M1),
    gamma / (gamma - 1),
  );
  const b = Math.pow(
    1 / ((2 * gamma / (gamma + 1)) * M1 * M1 - (gamma - 1) / (gamma + 1)),
    1 / (gamma - 1),
  );
  return a * b;
}

/** Choked mass flow through a sonic throat. */
export function chokedMassFlow(
  P0: number, T0: number, gamma: number, R: number, Astar: number,
): number {
  checkGamma(gamma);
  if (!(P0 > 0 && T0 > 0 && R > 0 && Astar > 0)) {
    throw new PhysicsError('P0, T0, R, Astar must all be > 0');
  }
  return (
    (P0 * Astar / Math.sqrt(T0)) *
    Math.sqrt(gamma / R) *
    Math.pow((gamma + 1) / 2, -(gamma + 1) / (2 * (gamma - 1)))
  );
}
