import { describe, it, expect } from 'vitest';
import { Recorder } from './recorder';

const n = 6;
const state = (scale: number) => {
  const rho = Float32Array.from({ length: n }, (_, k) => 0.1 + k * scale);
  const u = Array.from({ length: n }, (_, k) => 300 * k - 400);
  const v = Array.from({ length: n }, (_, k) => 20 * k);
  const p = Array.from({ length: n }, (_, k) => 7e6 / (1 + k * 30));
  const mu = rho.map((r, k) => r * u[k]);
  const mv = rho.map((r, k) => r * v[k]);
  const E = rho.map((r, k) => p[k] / 0.22 + 0.5 * r * (u[k] ** 2 + v[k] ** 2));
  return { rho, mu, mv, E, u, v, p };
};

describe('recorder', () => {
  it('round-trips chamber-scale states within half-precision tolerance', () => {
    const rec = new Recorder();
    rec.reset(n, 'transient');
    const s = state(2);
    expect(rec.offer(0, 0, 1.22, s.rho, s.mu, s.mv, s.E)).toBe(true);
    const out = [0, 1, 2, 3].map(() => new Float32Array(n));
    rec.read(0, 1.22, out[0], out[1], out[2], out[3]);
    for (let k = 0; k < n; k++) {
      expect(Math.abs(out[0][k] - s.rho[k]) / s.rho[k]).toBeLessThan(0.01);
      const r = out[0][k];
      const u = out[1][k] / r;
      expect(Math.abs(u - s.u[k])).toBeLessThan(2);
      const p = 0.22 * (out[3][k] - 0.5 * r * (u * u + (out[2][k] / r) ** 2));
      expect(Math.abs(p - s.p[k]) / s.p[k]).toBeLessThan(0.02);
    }
  });

  it('honours the interval and decimates when full', () => {
    const rec = new Recorder(n * 4 * 4 * 10, { transient: 1e-5, steady: 10 }); // room for ~10 frames
    rec.reset(n, 'transient');
    const s = state(1);
    expect(rec.offer(0, 0, 1.4, s.rho, s.mu, s.mv, s.E)).toBe(true);
    expect(rec.offer(5e-6, 1, 1.4, s.rho, s.mu, s.mv, s.E)).toBe(false);
    for (let i = 1; i <= 40; i++) rec.offer(i * 1e-5, i, 1.4, s.rho, s.mu, s.mv, s.E);
    expect(rec.frames.length).toBeLessThanOrEqual(rec.maxFrames);
    // the run is still covered end to end
    expect(rec.frames[0].t).toBe(0);
    expect(rec.frames[rec.frames.length - 1].t).toBeGreaterThan(30e-5);
    expect(rec.indexAt(0)).toBe(0);
  });
});
