/**
 * Flow-separation screening for overexpanded nozzles.
 *
 * Summerfield: the boundary layer separates where the wall pressure falls to
 * about 0.4·Pa. Schmucker: Psep/Pa = (1.88·M − 1)^−0.64 with M the local Mach
 * number at separation. Both are empirical screens, not predictions of the
 * separated flow itself.
 */
export type SeparationCriterion = 'summerfield' | 'schmucker';

export interface SeparationResult {
  criterion: SeparationCriterion;
  separates: boolean;
  x?: number;          // first station where the criterion trips
  ratio?: number;      // wall p / Pa there
  threshold?: number;  // criterion value there
  mach?: number;
  message: string;
}

export function separationThreshold(c: SeparationCriterion, mach: number): number {
  if (c === 'summerfield') return 0.4;
  return Math.pow(Math.max(1.0001, 1.88 * mach - 1), -0.64);
}

/**
 * Scan wall stations from `startIndex` (the throat) to the exit for the first
 * point where p/Pa drops below the criterion.
 */
export function screenSeparation(
  x: ArrayLike<number>, p: ArrayLike<number>, mach: ArrayLike<number>,
  Pa: number, criterion: SeparationCriterion, startIndex = 0,
): SeparationResult {
  if (!(Pa > 0)) {
    return { criterion, separates: false, message: 'Vacuum: no ambient pressure to drive separation.' };
  }
  for (let i = Math.max(0, startIndex); i < x.length; i++) {
    if (!(mach[i] > 1)) continue;
    const ratio = p[i] / Pa;
    const threshold = separationThreshold(criterion, mach[i]);
    if (ratio < threshold) {
      return {
        criterion, separates: true, x: x[i], ratio, threshold, mach: mach[i],
        message: `Separation likely at z = ${(x[i] * 1000).toFixed(0)} mm (p/Pa ${ratio.toFixed(2)} < ${threshold.toFixed(2)})`,
      };
    }
  }
  return { criterion, separates: false, message: 'Attached flow to the exit plane.' };
}
