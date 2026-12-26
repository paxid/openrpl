import { describe, it, expect } from 'vitest';
import { machFromAreaRatio, stagnationPressureRatio } from './gas';
import { screenSeparation, type SeparationCriterion } from './separation';

/**
 * Musial & Ward, NASA TM X-83 (1959), figure 4(a): 15° cone, area ratio 9, cold
 * air into still air. Area ratio of the last attached wall tap, read off the
 * chart (±0.1). https://ntrs.nasa.gov/citations/20000029582
 */
const MEASURED = [
  { npr: 5.7, areaRatio: 2.3 },
  { npr: 8.5, areaRatio: 3.0 },
  { npr: 11.8, areaRatio: 3.85 },
];

describe('separation screens against NASA TM X-83', () => {
  const areas = Array.from({ length: 1600 }, (_, i) => 1.01 + i * 0.005);
  const mach = areas.map((a) => machFromAreaRatio(1.4, a, 'supersonic'));

  for (const criterion of ['summerfield', 'schmucker'] as SeparationCriterion[]) {
    it.each(MEASURED)(`${criterion}: pressure ratio $npr separates near area ratio $areaRatio`, ({ npr, areaRatio }) => {
      const p = mach.map((m) => 1 / stagnationPressureRatio(1.4, m));
      const r = screenSeparation(areas, p, mach, 1 / npr, criterion);
      expect(r.separates).toBe(true);
      expect(Math.abs(r.x! / areaRatio - 1)).toBeLessThan(0.08);
    });
  }
});
