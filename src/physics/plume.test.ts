import { describe, it, expect } from 'vitest';
import { buildPlume } from './plume';
import { solveEngine } from './engine';
import { buildProfile, conicalPreset } from './geometry';
import { machFromAreaRatio, stagnationPressureRatio } from './gas';

const geo = buildProfile(conicalPreset());
if (!geo.ok) throw new Error('preset must build');
const profile = geo.profile;
const re = Math.sqrt(profile.Ae / Math.PI);

const gas = { T0: 3500, gamma: 1.2, mw: 22 };
const P0 = 7e6;
const solve = (Pa: number) => solveEngine(profile, { ...gas, P0, Pa });

const MeSup = machFromAreaRatio(gas.gamma, profile.epsilon, 'supersonic');
const PeSup = P0 / stagnationPressureRatio(gas.gamma, MeSup);

describe('overexpanded sea-level plume', () => {
  const plume = buildPlume(solve(101325), re);
  it('is classified over and carries shock diamonds', () => {
    expect(plume.regime).toBe('over');
    expect(plume.diamonds.length).toBeGreaterThanOrEqual(2);
  });
  it('necks first: first interior node narrower than exit', () => {
    expect(plume.nodes[1].r).toBeLessThan(re);
  });
  it('has sane, increasing geometry', () => {
    expect(plume.length).toBeGreaterThan(0);
    for (let i = 1; i < plume.nodes.length; i++) {
      expect(plume.nodes[i].x).toBeGreaterThan(plume.nodes[i - 1].x);
      expect(plume.nodes[i].r).toBeGreaterThan(0);
    }
    for (const d of plume.diamonds) {
      expect(d.strength).toBeGreaterThan(0);
      expect(d.strength).toBeLessThanOrEqual(1);
      expect(d.x).toBeGreaterThan(0);
      expect(d.x).toBeLessThan(plume.length);
    }
  });
});

describe('vacuum plume', () => {
  const plume = buildPlume(solve(0), re);
  it('is underexpanded with NO diamonds (no ambient to reflect the expansion)', () => {
    expect(plume.regime).toBe('under');
    expect(plume.diamonds.length).toBe(0);
  });
  it('widens monotonically', () => {
    for (let i = 1; i < plume.nodes.length; i++) {
      expect(plume.nodes[i].r).toBeGreaterThanOrEqual(plume.nodes[i - 1].r);
    }
  });
});

describe('other regimes', () => {
  it('matched: clean plume, no diamonds', () => {
    const plume = buildPlume(solve(PeSup), re);
    expect(plume.regime).toBe('matched');
    expect(plume.diamonds.length).toBe(0);
  });
  it('moderately underexpanded (Pa between vacuum and Pe): diamonds return', () => {
    const plume = buildPlume(solve(0.4 * PeSup), re);
    expect(plume.regime).toBe('under');
    expect(plume.diamonds.length).toBeGreaterThanOrEqual(1);
    // barrels first: first interior node wider than exit
    expect(plume.nodes[1].r).toBeGreaterThan(re);
  });
  it('shock-in-nozzle: short subsonic jet, no diamonds', () => {
    const PSub = P0 / stagnationPressureRatio(
      gas.gamma, machFromAreaRatio(gas.gamma, profile.epsilon, 'subsonic'));
    const PNse = PeSup * (1 + (2 * gas.gamma / (gas.gamma + 1)) * (MeSup * MeSup - 1));
    const plume = buildPlume(solve(0.5 * (PNse + PSub)), re);
    expect(plume.regime).toBe('subsonic');
    expect(plume.diamonds.length).toBe(0);
  });
  it('no-flow: nothing', () => {
    const plume = buildPlume(solve(1.2 * P0), re);
    expect(plume.regime).toBe('none');
    expect(plume.nodes.length).toBe(0);
    expect(plume.length).toBe(0);
  });
});
