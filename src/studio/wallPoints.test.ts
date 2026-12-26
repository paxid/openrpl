import { describe, expect, it } from 'vitest';
import { conicalPreset } from '../physics/geometry';
import { DEFAULT_CASE, resolveCase } from './case';
import { caseWithCustomPoints } from './useCase';
import { addWallPoint, moveWallPoint, nearestWallPoint, removeWallPoint, wallKey, wallPointsOf } from './wallPoints';

const pts = conicalPreset();

describe('wall editing', () => {
  it('keeps a moved point between its neighbours and inside the radius limits', () => {
    const m = moveWallPoint(pts, 3, 99, 99);
    expect(m[3].x).toBeCloseTo(pts[4].x - 2e-3, 9);
    expect(m[3].r).toBe(0.25);
    expect(moveWallPoint(pts, 3, -99, -99)[3]).toEqual({ x: pts[2].x + 2e-3, r: 0.004 });
    expect(pts).toEqual(conicalPreset());
  });

  it('keeps the injector and exit stations', () => {
    expect(moveWallPoint(pts, 0, 0.05, 0.05)[0]).toEqual({ x: 0, r: 0.05 });
    expect(moveWallPoint(pts, 8, 0.2, 0.08)[8]).toEqual({ x: pts[8].x, r: 0.08 });
  });

  it('lets very large and very small engines move without snapping to test-stand limits', () => {
    const big = pts.map((p) => ({ x: p.x * 20, r: p.r * 20 })), small = pts.map((p) => ({ x: p.x / 20, r: p.r / 20 }));
    expect(moveWallPoint(big, 8, 0, 2.1)[8].r).toBeCloseTo(2.1, 9);
    expect(moveWallPoint(small, 4, small[4].x, 0.0011)[4].r).toBeCloseTo(0.0011, 9);
  });

  it('adds inside the wall only, and never drops below four points', () => {
    expect(addWallPoint(pts, 0.25, 0.04)!.map((p) => p.x)).toContain(0.25);
    expect(addWallPoint(pts, -0.1, 0.04)).toBeNull();
    expect(addWallPoint(pts, 0.47, 0.04)).toBeNull();
    expect(removeWallPoint(pts, 2)).toHaveLength(8);
    expect(removeWallPoint(pts.slice(0, 4), 2)).toHaveLength(4);
  });

  it('edits from the keyboard', () => {
    expect(wallKey(pts, 4, 'ArrowUp', false)!.points[4].r).toBeCloseTo(0.0255, 9);
    expect(wallKey(pts, 4, 'ArrowUp', true)!.points[4].r).toBeCloseTo(0.03, 9);
    expect(wallKey(pts, 4, 'Enter', false)).toMatchObject({ focus: 5 });
    expect(wallKey(pts, 8, 'Enter', false)).toBeNull();
    expect(wallKey(pts, 8, 'Delete', false)).toMatchObject({ focus: 7 });
    expect(wallKey(pts, 4, 'q', false)).toBeNull();
    expect(nearestWallPoint(pts, 0.2, 0.03)).toBe(5);
  });

  it('turns the default bell into handles that keep its performance', () => {
    const r = resolveCase(DEFAULT_CASE);
    const own = resolveCase(caseWithCustomPoints(DEFAULT_CASE, wallPointsOf(DEFAULT_CASE.geometry, r)));
    expect(own.geometry.ok).toBe(true);
    expect(own.oneD!.thrust / r.oneD!.thrust).toBeCloseTo(1, 2);
  });
});
