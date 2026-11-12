import { describe, it, expect } from 'vitest';
import {
  generateContour, raoAngles, profileFromPolyline, contourGeometry, DEFAULT_CONTOUR,
} from './contour';
import { conicalPreset } from './geometry';

const D2R = Math.PI / 180;

function slopeAtEnd(points: { x: number; r: number }[]): number {
  const a = points[points.length - 2], b = points[points.length - 1];
  return Math.atan2(b.r - a.r, b.x - a.x) / D2R;
}

function check(points: { x: number; r: number }[]) {
  for (let i = 1; i < points.length; i++) expect(points[i].x).toBeGreaterThan(points[i - 1].x);
}

describe('Rao angle tables', () => {
  it('reproduce digitized points and vary monotonically with ε', () => {
    expect(raoAngles(10, 0.8).thetaN).toBeCloseTo(26.3, 6);
    expect(raoAngles(10, 0.8).thetaE).toBeCloseTo(11.0, 6);
    let prevN = 0, prevE = 90;
    for (const eps of [4, 6, 10, 16, 25, 40, 70, 100]) {
      const a = raoAngles(eps, 0.8);
      expect(a.thetaN).toBeGreaterThan(prevN);
      expect(a.thetaE).toBeLessThanOrEqual(prevE);
      prevN = a.thetaN; prevE = a.thetaE;
    }
    // longer bells exit straighter
    expect(raoAngles(16, 0.9).thetaE).toBeLessThan(raoAngles(16, 0.6).thetaE);
  });
});

describe('conical contour', () => {
  const spec = { ...DEFAULT_CONTOUR, family: 'conical' as const, expansionRatio: 16, conicalAngle: 15 };
  const { points, info } = generateContour(spec);
  it('has the requested throat, exit, and exit angle', () => {
    check(points);
    const rMin = Math.min(...points.map((p) => p.r));
    expect(rMin).toBeCloseTo(spec.throatRadius, 6);
    expect(info.Re).toBeCloseTo(spec.throatRadius * 4, 6);
    expect(slopeAtEnd(points)).toBeCloseTo(15, 3);
  });
  it('achieves the target L*', () => {
    expect(info.lstar).toBeCloseTo(spec.lstar, 2);
  });
});

describe('Rao bell contour', () => {
  const spec = { ...DEFAULT_CONTOUR, family: 'bell' as const, expansionRatio: 16, bellFraction: 0.8 };
  const { points, info } = generateContour(spec);
  const cone = generateContour({ ...spec, family: 'conical', conicalAngle: 15 }).info;
  it('exit radius, exit angle, and length follow Rao', () => {
    check(points);
    expect(info.Re).toBeCloseTo(spec.throatRadius * 4, 6);
    expect(slopeAtEnd(points)).toBeCloseTo(info.thetaE, 0);
    const Ln = (0.8 * (4 - 1) * spec.throatRadius) / Math.tan(15 * D2R);
    expect(info.nozzleLength).toBeCloseTo(Ln, 6);
    // 80 % bell ≈ 80 % of the 15° cone length
    expect(info.nozzleLength / cone.nozzleLength).toBeGreaterThan(0.76);
    expect(info.nozzleLength / cone.nozzleLength).toBeLessThan(0.84);
  });
  it('wall is convex-down after the inflection (angle decreases toward the exit)', () => {
    const throatI = points.findIndex((p) => p.r === Math.min(...points.map((q) => q.r)));
    const angles: number[] = [];
    for (let i = throatI + 40; i < points.length - 1; i += 10) {
      angles.push(Math.atan2(points[i + 1].r - points[i].r, points[i + 1].x - points[i].x));
    }
    for (let i = 1; i < angles.length; i++) expect(angles[i]).toBeLessThanOrEqual(angles[i - 1] + 1e-9);
  });
});

describe('edge cases and profiles', () => {
  it('small contraction ratios still give a clean monotone convergent', () => {
    const { points } = generateContour({ ...DEFAULT_CONTOUR, contractionRatio: 1.3 });
    check(points);
    const throatI = points.findIndex((p) => p.r === Math.min(...points.map((q) => q.r)));
    for (let i = 1; i <= throatI; i++) expect(points[i].r).toBeLessThanOrEqual(points[i - 1].r + 1e-12);
  });

  it('profiles resample to the right expansion ratio and throat', () => {
    for (const family of ['conical', 'bell'] as const) {
      const { geometry, info } = contourGeometry({ ...DEFAULT_CONTOUR, family, expansionRatio: 25 });
      expect(geometry.ok).toBe(true);
      if (geometry.ok) {
        expect(geometry.profile.epsilon).toBeGreaterThan(24.5);
        expect(geometry.profile.epsilon).toBeLessThan(25.5);
        expect(geometry.profile.xThroat).toBeCloseTo(info!.throatX, 3);
      }
    }
  });

  it('custom control points are scaled to the requested throat', () => {
    const { geometry, info } = contourGeometry({
      ...DEFAULT_CONTOUR, family: 'custom', customPoints: conicalPreset(), throatRadius: 0.05,
    });
    expect(geometry.ok).toBe(true);
    expect(info!.Rt).toBeCloseTo(0.05, 4);
  });

  it('rejects malformed polylines', () => {
    expect(profileFromPolyline([{ x: 0, r: 1 }, { x: 1, r: 0.5 }]).ok).toBe(false);
  });
});
