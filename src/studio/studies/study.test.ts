import { describe, expect, it } from 'vitest';
import { DEFAULT_CASE } from '../case';
import {
  DEFAULT_STUDY, STUDY_PARAMS, isaAtmosphere, plateaued, studyCases, studyCsv, studyParam, studyValues,
  type StudyRow,
} from './study';

describe('ISA atmosphere', () => {
  it('matches the standard table', () => {
    expect(isaAtmosphere(0).p).toBeCloseTo(101325, 0);
    expect(isaAtmosphere(0).T).toBeCloseTo(288.15, 2);
    expect(isaAtmosphere(11000).p / 22632 - 1).toBeLessThan(1e-3);
    expect(isaAtmosphere(11000).T).toBeCloseTo(216.65, 1);
    expect(Math.abs(isaAtmosphere(20000).p / 5474.9 - 1)).toBeLessThan(1e-3);
    expect(Math.abs(isaAtmosphere(32000).p / 868.02 - 1)).toBeLessThan(2e-3);
    expect(Math.abs(isaAtmosphere(47000).p / 110.91 - 1)).toBeLessThan(5e-3);
  });
  it('is monotone and clamps above 47 km', () => {
    let last = Infinity;
    for (let h = 0; h <= 60000; h += 2500) {
      const { p } = isaAtmosphere(h);
      expect(p).toBeLessThanOrEqual(last);
      last = p;
    }
    expect(isaAtmosphere(60000).p).toBeGreaterThan(0);
  });
});

describe('study values', () => {
  it('spaces linearly and logarithmically, inclusive of both ends', () => {
    expect(studyValues({ ...DEFAULT_STUDY, from: 0, to: 30, count: 4, spacing: 'linear' })).toEqual([0, 10, 20, 30]);
    const g = studyValues({ ...DEFAULT_STUDY, from: 1, to: 100, count: 3, spacing: 'log' });
    expect(g[0]).toBeCloseTo(1); expect(g[1]).toBeCloseTo(10); expect(g[2]).toBeCloseTo(100);
  });
  it('handles one case and clamps the count', () => {
    expect(studyValues({ ...DEFAULT_STUDY, from: 5, to: 9, count: 1 })).toEqual([5]);
    expect(studyValues({ ...DEFAULT_STUDY, from: 1, to: 2, count: 99 }).length).toBe(12);
  });
  it('falls back to linear when log spacing would cross zero', () => {
    const v = studyValues({ ...DEFAULT_STUDY, from: 0, to: 20, count: 3, spacing: 'log' });
    expect(v).toEqual([0, 10, 20]);
  });
});

describe('study cases', () => {
  it('altitude sets ambient pressure and temperature from ISA', () => {
    const cs = studyCases(DEFAULT_CASE, { ...DEFAULT_STUDY, param: 'altitude', from: 0, to: 10, count: 2, spacing: 'linear' });
    expect(cs[0].c.operating.Pa).toBeCloseTo(101325, 0);
    expect(cs[1].c.operating.Pa).toBeCloseTo(isaAtmosphere(10000).p, 3);
    expect(cs[1].c.operating.Ta).toBeCloseTo(isaAtmosphere(10000).T, 3);
    expect(cs[1].label).toBe('10 km');
  });
  it('NPR sets ambient from the throttled chamber pressure', () => {
    const base = { ...DEFAULT_CASE, operating: { ...DEFAULT_CASE.operating, P0: 5e6, throttle: 0.8 } };
    const [c] = studyCases(base, { ...DEFAULT_STUDY, param: 'npr', from: 40, to: 40, count: 1 });
    expect(c.c.operating.Pa).toBeCloseTo(4e6 / 40, 6);
  });
  it('chamber pressure, throttle and expansion ratio map to the case', () => {
    const p = studyCases(DEFAULT_CASE, { ...DEFAULT_STUDY, param: 'P0', from: 3, to: 3, count: 1 })[0].c;
    expect(p.operating.P0).toBe(3e6);
    const t = studyCases(DEFAULT_CASE, { ...DEFAULT_STUDY, param: 'throttle', from: 60, to: 60, count: 1 })[0].c;
    expect(t.operating.throttle).toBeCloseTo(0.6);
    const e = studyCases(DEFAULT_CASE, { ...DEFAULT_STUDY, param: 'expansion', from: 25, to: 25, count: 1 })[0].c;
    expect(e.geometry.expansionRatio).toBe(25);
  });
  it('forces steady mode and the study mesh, never mutating the base', () => {
    const base = structuredClone(DEFAULT_CASE);
    const [c] = studyCases(base, { ...DEFAULT_STUDY, mesh: 'fine', maxIters: 7000 });
    expect(c.c.solver.mode).toBe('steady');
    expect(c.c.solver.maxIters).toBe(7000);
    expect(c.c.mesh.preset).toBe('fine');
    expect(base).toEqual(DEFAULT_CASE);
  });
  it('every parameter has a label, unit and range', () => {
    for (const p of STUDY_PARAMS) {
      expect(studyParam(p.id)).toBe(p);
      expect(p.min).toBeLessThan(p.max);
      expect(p.defFrom).toBeGreaterThanOrEqual(p.min);
      expect(p.defTo).toBeLessThanOrEqual(p.max);
    }
  });
});

describe('plateau monitor', () => {
  const series = (f: (s: number) => number, upTo: number) =>
    Array.from({ length: upTo / 100 + 1 }, (_, k) => ({ steps: k * 100, thrust: f(k * 100), mdot: 1 }));
  it('needs the minimum iteration count', () => {
    expect(plateaued(series(() => 1000, 1500))).toBe(false);
  });
  it('detects a flat thrust history', () => {
    expect(plateaued(series(() => 1000, 3000))).toBe(true);
  });
  it('rejects a drifting history', () => {
    expect(plateaued(series((s) => 1000 + s, 4000))).toBe(false);
  });
  it('accepts small oscillations inside the tolerance', () => {
    expect(plateaued(series((s) => 1000 * (1 + 0.001 * Math.sin(s / 50)), 4000))).toBe(true);
  });
  it('watches mass flow too', () => {
    const s = series(() => 1000, 4000).map((x) => ({ ...x, mdot: 1 + x.steps * 1e-4 }));
    expect(plateaued(s)).toBe(false);
  });
});

describe('study CSV', () => {
  it('writes one row per case with the swept value first', () => {
    const row: StudyRow = {
      value: 10, label: '10 km', thrust2D: 1, isp2D: 2, mdotThroat: 3, mdotExit: 4, exitM2D: 5,
      thrust1D: 6, isp1D: 7, mdot1D: 8, exitM1D: 9, regime1D: 'overexpanded', sep1D: true, sep2D: false, sepAreaRatio: null,
      iters: 4000, stop: 'plateau', wallSeconds: 12.5,
    };
    const csv = studyCsv('altitude', [row]).trim().split('\r\n');
    expect(csv[0].startsWith('altitude_km,')).toBe(true);
    expect(csv[1].startsWith('10,10 km,')).toBe(true);
    expect(csv).toHaveLength(2);
  });
});
