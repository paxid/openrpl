import { describe, it, expect } from 'vitest';
import { combustionGas, combustionTable, flowT0, pickGas, syncGas, TYPICAL_EFFICIENCY } from './combustion';
import { COMBUSTION } from './combustionTable';
import { PROPELLANTS } from './propellants';
import { contourGeometry, DEFAULT_CONTOUR } from './contour';
import { solveEngine } from './engine';

/** Vacuum Isp of the quasi-1D model for one engine. */
function isp(propellant: string, of: number, P0: number, expansionRatio: number, efficiency: number): number {
  const { geometry } = contourGeometry({ ...DEFAULT_CONTOUR, family: 'bell', expansionRatio });
  if (!geometry.ok) throw new Error('contour must build');
  const g = combustionGas(propellant, of, P0)!;
  return solveEngine(geometry.profile, { P0, T0: flowT0({ ...g, efficiency }), gamma: g.gamma, mw: g.mw, Pa: 0 }).isp;
}

describe('CEA combustion table', () => {
  it('is complete and physical for every pair', () => {
    for (const [id, t] of Object.entries(COMBUSTION)) {
      expect(PROPELLANTS.some((p) => p.id === id)).toBe(true);
      expect(t.ofDefault).toBeGreaterThan(t.ofMin);
      expect(t.ofDefault).toBeLessThan(t.ofMax);
      for (const row of t.rows) {
        expect(row).toHaveLength(t.rows[0].length);
        for (const [g, T, m] of row) {
          expect(g).toBeGreaterThan(1.05); expect(g).toBeLessThan(1.4);
          expect(T).toBeGreaterThan(1000); expect(T).toBeLessThan(4200);
          expect(m).toBeGreaterThan(5); expect(m).toBeLessThan(35);
        }
      }
    }
  });

  // vacuum Isp straight from NASA CEA (shifting equilibrium), s
  it.each([
    ['lox-rp1', 2.27, 7.0e6, 16, 334.4],
    ['lox-lh2', 6.03, 20.64e6, 69, 462.8],
    ['lox-lh2', 5.0, 3.27e6, 61, 461.7],
    ['nto-a50', 1.9, 0.896e6, 65, 345.2],
  ])('%s at O/F %d reproduces CEA within 1 %%', (id, of, P0, eps, cea) => {
    expect(Math.abs(isp(id, of, P0, eps, 1) / cea - 1)).toBeLessThan(0.01);
  });

  it('clamps outside the table and interpolates smoothly inside', () => {
    const t = combustionTable('lox-rp1')!;
    expect(combustionGas('lox-rp1', 0, 7e6)).toEqual(combustionGas('lox-rp1', t.ofMin, 7e6));
    expect(combustionGas('lox-rp1', 99, 1e9)).toEqual(combustionGas('lox-rp1', t.ofMax, 30e6));
    const [a, b, c] = [2.4, 2.45, 2.5].map((of) => combustionGas('lox-rp1', of, 7e6)!.Tc);
    expect(b).toBeGreaterThanOrEqual(a);
    expect(c).toBeGreaterThanOrEqual(b);
    expect(combustionGas('n2-cold', 1, 1e6)).toBeNull();
  });
});

describe('published engines', () => {
  // mixture ratio, chamber pressure, area ratio, published vacuum Isp (Wikipedia, NASA, makers' sheets)
  it.each([
    ['F-1', 'lox-rp1', 2.27, 7.0e6, 16, 304],
    ['RD-180', 'lox-rp1', 2.72, 25.7e6, 36.87, 337.8],
    ['RS-25', 'lox-lh2', 6.03, 20.64e6, 69, 452],
    ['RL10A-3-3A', 'lox-lh2', 5.0, 3.24e6, 61, 444.4],
    ['J-2', 'lox-lh2', 5.5, 5.26e6, 27.5, 421],
    ['Vulcain 2', 'lox-lh2', 6.1, 11.73e6, 58.2, 429],
    ['RD-0120', 'lox-lh2', 6.0, 21.9e6, 85.7, 455],
    ['AJ10-118K', 'nto-a50', 1.9, 0.896e6, 65, 319.5],
    ['Aestus', 'n2o4-mmh', 1.9, 1.1e6, 84, 324],
    ['Shuttle OMS', 'n2o4-mmh', 1.65, 0.862e6, 55, 315],
  ])('%s: ideal reads high, typical efficiency lands within 5 %%', (_n, id, of, P0, eps, real) => {
    expect(isp(id, of, P0, eps, 1)).toBeGreaterThan(real);
    expect(Math.abs(isp(id, of, P0, eps, TYPICAL_EFFICIENCY) / real - 1)).toBeLessThan(0.05);
  });
});

describe('gas of a case', () => {
  it('follows chamber pressure only when driven by a mixture ratio', () => {
    const low = pickGas('lox-lh2', 1e6)!;
    const high = syncGas(low, 20e6);
    expect(high.Tc).toBeGreaterThan(low.Tc);
    const typed = { propellant: 'custom', gamma: 1.3, Tc: 3000, mw: 20 };
    expect(syncGas(typed, 20e6)).toBe(typed);
  });

  it('fixed presets stay loss-free numbers', () => {
    const n2 = pickGas('n2-cold', 1e6)!;
    expect(n2.of).toBeUndefined();
    expect(flowT0(n2)).toBe(n2.Tc);
  });
});
