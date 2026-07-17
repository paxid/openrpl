import { describe, it, expect } from 'vitest';
import {
  buildProfile, conicalPreset, bellPreset, vacuumBellPreset, compactPreset,
  dualBellPreset, longConicalPreset, microPreset,
  type ControlPoint,
} from './geometry';

describe('buildProfile with conical preset', () => {
  const res = buildProfile(conicalPreset());
  it('builds successfully', () => expect(res.ok).toBe(true));
  if (res.ok) {
    const p = res.profile;
    it('throat radius 25mm -> Astar = pi*0.025^2 (0.1% — sampling grid misses the exact knot)', () => {
      const exact = Math.PI * 0.025 * 0.025;
      expect(Math.abs(p.Astar - exact) / exact).toBeLessThan(1e-3);
    });
    it('expansion ratio ~16', () => expect(p.epsilon).toBeGreaterThan(15.5));
    it('throat is interior and near x=0.19', () => {
      expect(p.xThroat).toBeGreaterThan(0.15);
      expect(p.xThroat).toBeLessThan(0.23);
    });
    it('areas are pi r^2', () => {
      for (let i = 0; i < p.n; i += 37) {
        expect(p.A[i]).toBeCloseTo(Math.PI * p.r[i] * p.r[i], 12);
      }
    });
  }
});

describe('validation', () => {
  it('rejects double-throat (W) contours', () => {
    const w: ControlPoint[] = [
      { x: 0, r: 0.06 }, { x: 0.05, r: 0.03 }, { x: 0.1, r: 0.05 },
      { x: 0.15, r: 0.03 }, { x: 0.2, r: 0.06 },
    ];
    const res = buildProfile(w);
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error).toMatch(/throat/i);
  });
  it('rejects converging-only contours (throat at exit)', () => {
    const conv: ControlPoint[] = [
      { x: 0, r: 0.06 }, { x: 0.1, r: 0.05 }, { x: 0.2, r: 0.035 }, { x: 0.3, r: 0.02 },
    ];
    expect(buildProfile(conv).ok).toBe(false);
  });
  it('rejects non-positive radii', () => {
    const bad: ControlPoint[] = [
      { x: 0, r: 0.06 }, { x: 0.1, r: -0.01 }, { x: 0.2, r: 0.02 }, { x: 0.3, r: 0.05 },
    ];
    expect(buildProfile(bad).ok).toBe(false);
  });
  it('rejects fewer than 4 points', () => {
    expect(buildProfile([{ x: 0, r: 1 }, { x: 1, r: 0.5 }, { x: 2, r: 1 }]).ok).toBe(false);
  });
});

describe('monotone interpolation', () => {
  it('does not undershoot the throat knot (no overshoot property)', () => {
    const res = buildProfile(conicalPreset());
    expect(res.ok).toBe(true);
    if (res.ok) {
      const rMin = Math.min(...Array.from(res.profile.r));
      expect(rMin).toBeGreaterThanOrEqual(0.025 - 1e-9);
    }
  });
});

describe('bell preset', () => {
  it('builds with epsilon ~16 and same throat', () => {
    const res = buildProfile(bellPreset());
    expect(res.ok).toBe(true);
    if (res.ok) {
      const exact = Math.PI * 0.025 * 0.025;
      expect(Math.abs(res.profile.Astar - exact) / exact).toBeLessThan(1e-3);
      expect(res.profile.epsilon).toBeGreaterThan(15);
    }
  });
});

describe('additional presets', () => {
  it('vacuum bell builds with epsilon ~40', () => {
    const res = buildProfile(vacuumBellPreset());
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.profile.epsilon).toBeGreaterThan(35);
      expect(res.profile.epsilon).toBeLessThan(45);
    }
  });
  it('compact motor builds with epsilon ~4', () => {
    const res = buildProfile(compactPreset());
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.profile.epsilon).toBeGreaterThan(3.5);
      expect(res.profile.epsilon).toBeLessThan(4.5);
    }
  });
});

describe('new presets (dual bell, long conical, micro)', () => {
  it('dual bell builds with epsilon ~25 and a single throat', () => {
    const res = buildProfile(dualBellPreset());
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.profile.epsilon).toBeGreaterThan(20);
      expect(res.profile.epsilon).toBeLessThan(30);
    }
  });
  it('long conical builds with epsilon ~25', () => {
    const res = buildProfile(longConicalPreset());
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.profile.epsilon).toBeGreaterThan(20);
      expect(res.profile.epsilon).toBeLessThan(30);
    }
  });
  it('micro thruster builds with epsilon ~9 and a 4mm throat radius', () => {
    const res = buildProfile(microPreset());
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.profile.epsilon).toBeGreaterThan(6.5);
      expect(res.profile.epsilon).toBeLessThan(11.5);
      const rt = res.profile.r[res.profile.throatIndex];
      expect(Math.abs(rt - 0.004) / 0.004).toBeLessThan(0.1);
    }
  });
});
