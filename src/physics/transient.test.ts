import { describe, it, expect } from 'vitest';
import { simulateFiring } from './transient';
import { buildProfile, conicalPreset } from './geometry';

const geo = buildProfile(conicalPreset());
if (!geo.ok) throw new Error('preset must build');
const profile = geo.profile;

const gas = { T0: 3500, gamma: 1.2, mw: 22 };
const PcTarget = 7e6;

describe('static fire at sea level', () => {
  const tl = simulateFiring(profile, { ...gas, Pa: 101325, PcTarget });
  const { events } = tl;

  it('computes a sensible chamber volume from the drawn contour', () => {
    // chamber ~0.06m radius over ~0.14m + convergent: order 1e-3 m^3
    expect(tl.chamberVolume).toBeGreaterThan(0.8e-3);
    expect(tl.chamberVolume).toBeLessThan(3e-3);
  });

  it('reaches steady chamber pressure within 1.5%', () => {
    const maxPc = Math.max(...Array.from(tl.Pc));
    expect(Math.abs(maxPc - PcTarget) / PcTarget).toBeLessThan(0.015);
    expect(events.steady).not.toBeNull();
    expect(events.steady!).toBeLessThan(events.cutoff);
  });

  it('rises monotonically from ignition to steady', () => {
    const i0 = Math.round(events.ignition / tl.dt);
    const i1 = Math.round(events.steady! / tl.dt);
    for (let i = i0 + 1; i <= i1; i++) {
      expect(tl.Pc[i]).toBeGreaterThanOrEqual(tl.Pc[i - 1] - 1e-6 * PcTarget);
    }
  });

  it('chokes after ignition and before steady', () => {
    expect(events.choked).not.toBeNull();
    expect(events.choked!).toBeGreaterThan(events.ignition);
    expect(events.choked!).toBeLessThan(events.steady!);
  });

  it('holds within 1% of target during mainstage', () => {
    const i0 = Math.round((events.steady! + 0.1) / tl.dt);
    const i1 = Math.round(events.cutoff / tl.dt);
    for (let i = i0; i < i1; i++) {
      expect(Math.abs(tl.Pc[i] - PcTarget) / PcTarget).toBeLessThan(0.01);
    }
  });

  it('blows down to ambient after cutoff and reports flameout', () => {
    expect(events.flameout).not.toBeNull();
    expect(events.flameout!).toBeGreaterThan(events.cutoff);
    const last = tl.Pc[tl.Pc.length - 1];
    expect(last).toBeLessThanOrEqual(1.05 * 101325);
  });

  it('timeline arrays are consistent and finite', () => {
    expect(tl.t.length).toBe(tl.Pc.length);
    expect(tl.t[tl.t.length - 1]).toBeCloseTo(tl.duration, 2);
    for (let i = 0; i < tl.Pc.length; i++) {
      expect(Number.isFinite(tl.Pc[i])).toBe(true);
      expect(tl.Pc[i]).toBeGreaterThanOrEqual(0);
    }
  });
});

describe('static fire in vacuum', () => {
  const tl = simulateFiring(profile, { ...gas, Pa: 0, PcTarget });
  it('chokes essentially at ignition and decays to near-zero', () => {
    expect(tl.events.choked).not.toBeNull();
    expect(tl.events.choked! - tl.events.ignition).toBeLessThan(0.1);
    expect(tl.Pc[tl.Pc.length - 1]).toBeLessThan(0.02 * PcTarget);
  });
});
