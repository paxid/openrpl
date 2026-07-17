import { describe, it, expect } from 'vitest';
import {
  stagnationTempRatio, stagnationPressureRatio, areaRatio,
  machFromAreaRatio, machFromPressureRatio,
  shockDownstreamMach, shockStaticPressureRatio, shockStagnationPressureRatio,
  chokedMassFlow, PhysicsError,
} from './gas';

// Reference values: NACA 1135 tables, gamma = 1.4
describe('isentropic ratios', () => {
  it('T0/T at M=2 is exactly 1.8', () => {
    expect(stagnationTempRatio(1.4, 2)).toBeCloseTo(1.8, 12);
  });
  it('P0/P at M=2 matches 1.8^3.5', () => {
    expect(stagnationPressureRatio(1.4, 2)).toBeCloseTo(7.8244, 3);
  });
  it('A/A* at M=2 is exactly 1.6875 (0.5 * 1.5^3)', () => {
    expect(areaRatio(1.4, 2)).toBeCloseTo(1.6875, 10);
  });
  it('A/A* at M=1 is 1', () => {
    expect(areaRatio(1.4, 1)).toBeCloseTo(1, 12);
  });
  it('rejects gamma <= 1', () => {
    expect(() => stagnationTempRatio(1.0, 2)).toThrow(PhysicsError);
  });
});

describe('area-Mach inversion', () => {
  it('round-trips the subsonic branch', () => {
    for (const M of [0.05, 0.2, 0.5, 0.9, 0.99]) {
      expect(machFromAreaRatio(1.4, areaRatio(1.4, M), 'subsonic')).toBeCloseTo(M, 8);
    }
  });
  it('round-trips the supersonic branch', () => {
    for (const M of [1.01, 1.5, 2, 4, 8]) {
      expect(machFromAreaRatio(1.22, areaRatio(1.22, M), 'supersonic')).toBeCloseTo(M, 8);
    }
  });
  it('returns 1 at ratio 1 on both branches', () => {
    expect(machFromAreaRatio(1.4, 1, 'subsonic')).toBeCloseTo(1, 9);
    expect(machFromAreaRatio(1.4, 1, 'supersonic')).toBeCloseTo(1, 9);
  });
  it('rejects ratio < 1', () => {
    expect(() => machFromAreaRatio(1.4, 0.8, 'subsonic')).toThrow(PhysicsError);
  });
});

describe('Mach from pressure ratio', () => {
  it('inverts the stagnation pressure ratio', () => {
    expect(machFromPressureRatio(1.4, stagnationPressureRatio(1.4, 2))).toBeCloseTo(2, 8);
    expect(machFromPressureRatio(1.2, stagnationPressureRatio(1.2, 0.3))).toBeCloseTo(0.3, 8);
  });
});

describe('normal shock, gamma=1.4, M1=2 (NACA 1135)', () => {
  it('M2 = 0.57735', () => expect(shockDownstreamMach(1.4, 2)).toBeCloseTo(0.57735, 4));
  it('P2/P1 = 4.5 exactly', () => expect(shockStaticPressureRatio(1.4, 2)).toBeCloseTo(4.5, 10));
  it('P02/P01 = 0.72087', () => expect(shockStagnationPressureRatio(1.4, 2)).toBeCloseTo(0.72087, 4));
  it('is identity at M1=1', () => {
    expect(shockDownstreamMach(1.4, 1)).toBeCloseTo(1, 9);
    expect(shockStagnationPressureRatio(1.4, 1)).toBeCloseTo(1, 9);
  });
});

describe('choked mass flow', () => {
  it('matches hand-computed closed form (air, P0=1MPa, T0=300K, A*=0.01m^2)', () => {
    // mdot = P0 A*/sqrt(T0) * sqrt(g/R) * ((g+1)/2)^(-(g+1)/(2(g-1)))
    //      = 1e4/17.3205 * 0.069843 * 1.2^-3 = 23.336 kg/s
    expect(chokedMassFlow(1e6, 300, 1.4, 287, 0.01)).toBeCloseTo(23.336, 2);
  });
});
