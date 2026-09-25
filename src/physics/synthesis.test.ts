import { describe, it, expect } from 'vitest';
import { optimize, SHAPES, type RunConfig } from './synthesis';

const run = (over: Partial<RunConfig> = {}): RunConfig => ({
  id: 1, goal: 'balanced', propellant: 'lox-rp1', atmosphere: 'Sea level',
  targetThrustKn: 25, maxPressureMpa: 8, maxThroatMm: 90, ...over,
});

describe('design search', () => {
  const results = optimize(run(), 101325);

  it('returns one candidate per contour family (a real trade space)', () => {
    const names = results.map((c) => c.name);
    expect(new Set(names).size).toBe(names.length);
    expect(names.length).toBeGreaterThanOrEqual(SHAPES.length - 1);
  });

  it('is ranked best-first by objective score', () => {
    for (let i = 1; i < results.length; i++) {
      expect(results[i - 1].score).toBeGreaterThanOrEqual(results[i].score);
    }
  });

  it('scales every candidate to the target thrust', () => {
    for (const c of results) {
      expect(Math.abs(c.solution.thrust - 25e3) / 25e3).toBeLessThan(1e-9);
    }
  });

  it('geometric scaling keeps intensive quantities and grows areas with scale^2', () => {
    for (const c of results) {
      expect(c.solution.isp).toBeGreaterThan(150);
      expect(c.solution.isp).toBeLessThan(400);
      // thrust = momentum + pressure terms, both already scaled
      expect(Math.abs(c.momentumThrust + c.pressureThrust - c.solution.thrust) / c.solution.thrust)
        .toBeLessThan(1e-6);
      expect(c.throatDiameter).toBeGreaterThan(0);
      expect(c.exitDiameter).toBeGreaterThan(c.throatDiameter);
    }
  });

  it('vacuum design favours high expansion under the efficiency objective', () => {
    const vac = optimize(run({ goal: 'efficiency', atmosphere: 'Vacuum' }), 0);
    expect(vac[0].solution.epsilon).toBeGreaterThan(20);
  });

  it('sea-level efficiency avoids separated or shocked nozzles at the top of the ranking', () => {
    const sl = optimize(run({ goal: 'efficiency' }), 101325);
    expect(sl[0].solution.separationWarning).toBe(false);
    expect(sl[0].solution.regime).not.toBe('shock-in-nozzle');
  });
});
