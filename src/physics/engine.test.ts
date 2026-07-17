import { describe, it, expect } from 'vitest';
import { solveEngine } from './engine';
import { buildProfile, conicalPreset } from './geometry';
import {
  machFromAreaRatio, stagnationPressureRatio, stagnationTempRatio,
  shockStaticPressureRatio, chokedMassFlow, RU,
} from './gas';

const geo = buildProfile(conicalPreset());
if (!geo.ok) throw new Error('preset must build');
const profile = geo.profile;

// Canonical LOX/RP-1-class gas
const gas = { gamma: 1.2, T0: 3500, mw: 22 };
const R = RU / gas.mw;
const P0 = 7e6;

// Independent regime boundaries computed from gas.ts primitives
const eps = profile.epsilon;
const MeSup = machFromAreaRatio(gas.gamma, eps, 'supersonic');
const MeSub = machFromAreaRatio(gas.gamma, eps, 'subsonic');
const PeSup = P0 / stagnationPressureRatio(gas.gamma, MeSup);
const PSub = P0 / stagnationPressureRatio(gas.gamma, MeSub);
const PNse = PeSup * shockStaticPressureRatio(gas.gamma, MeSup);

const solve = (Pa: number) => solveEngine(profile, { ...gas, P0, Pa });

describe('regime classification sweep (high Pa -> vacuum)', () => {
  it('no-flow above chamber pressure', () => {
    expect(solve(1.1 * P0).regime).toBe('no-flow');
  });
  it('unchoked between P_sub and P0', () => {
    const s = solve(0.5 * (PSub + P0));
    expect(s.regime).toBe('unchoked');
    // throat stays subsonic
    expect(s.M[profile.throatIndex]).toBeLessThan(1);
  });
  it('normal shock in nozzle between P_nse and P_sub', () => {
    const Pa = 0.5 * (PNse + PSub);
    const s = solve(Pa);
    expect(s.regime).toBe('shock-in-nozzle');
    expect(s.shockX).not.toBeNull();
    expect(s.shockX!).toBeGreaterThan(profile.xThroat);
    expect(s.shockX!).toBeLessThan(profile.x[profile.n - 1]);
    // exit pressure recovers to ambient (within 1%)
    expect(Math.abs(s.Pe - Pa) / Pa).toBeLessThan(0.01);
    // mass conservation at exit: rho_e Ve Ae == mdot
    const rhoE = s.Pe / (R * s.Te);
    expect(rhoE * s.Ve * profile.Ae).toBeCloseTo(s.mdot, 1);
  });
  it('overexpanded between Pe_sup and P_nse', () => {
    expect(solve(0.5 * (PeSup + PNse)).regime).toBe('overexpanded');
  });
  it('ideal at Pe_sup', () => {
    expect(solve(PeSup).regime).toBe('ideal');
  });
  it('underexpanded below Pe_sup, including vacuum', () => {
    expect(solve(0.5 * PeSup).regime).toBe('underexpanded');
    expect(solve(0).regime).toBe('underexpanded');
  });
  it('flags separation deep overexpanded (Pe < 0.4 Pa)', () => {
    const s = solve(PeSup / 0.3); // Pe/Pa = 0.3
    expect(s.regime).toBe('overexpanded');
    expect(s.separationWarning).toBe(true);
  });
});

describe('sea-level acceptance (user-required)', () => {
  const Pa = 101325;
  const s = solve(Pa);
  it('is overexpanded but attached at sea level', () => {
    expect(s.regime).toBe('overexpanded');
    expect(s.separationWarning).toBe(false);
  });
  it('mass flow matches choked closed form exactly', () => {
    expect(s.mdot).toBeCloseTo(chokedMassFlow(P0, gas.T0, gas.gamma, R, profile.Astar), 6);
  });
  it('thrust matches independent momentum + pressure computation', () => {
    const Te = gas.T0 / stagnationTempRatio(gas.gamma, MeSup);
    const Ve = MeSup * Math.sqrt(gas.gamma * R * Te);
    const F = s.mdot * Ve + (PeSup - Pa) * profile.Ae;
    expect(s.thrust).toBeCloseTo(F, 0);
    expect(s.thrust).toBeGreaterThan(0);
  });
  it('Isp is physically plausible (250-330 s)', () => {
    expect(s.isp).toBeGreaterThan(250);
    expect(s.isp).toBeLessThan(330);
  });
  it('c* in 1700-1850 m/s band, CF consistent', () => {
    expect(s.cstar).toBeGreaterThan(1700);
    expect(s.cstar).toBeLessThan(1850);
    expect(s.cf * P0 * profile.Astar).toBeCloseTo(s.thrust, 0);
  });
  it('station arrays are finite and supersonic at exit', () => {
    expect(s.M[profile.n - 1]).toBeCloseTo(MeSup, 4);
    for (let i = 0; i < profile.n; i++) {
      expect(Number.isFinite(s.M[i])).toBe(true);
      expect(Number.isFinite(s.P[i])).toBe(true);
      expect(Number.isFinite(s.T[i])).toBe(true);
    }
  });
});

describe('distribution branch structure when choked-supersonic', () => {
  const s = solve(0); // vacuum
  it('subsonic before throat, M=1 at throat, supersonic after', () => {
    expect(s.M[0]).toBeLessThan(1);
    expect(s.M[profile.throatIndex]).toBeCloseTo(1, 3);
    expect(s.M[profile.n - 1]).toBeGreaterThan(1);
  });
  it('pressure decreases monotonically through the nozzle', () => {
    for (let i = 1; i < profile.n; i++) expect(s.P[i]).toBeLessThanOrEqual(s.P[i - 1] + 1);
  });
});
