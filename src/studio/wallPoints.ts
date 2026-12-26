import type { ControlPoint } from '../physics/geometry';
import type { CaseSpec, ResolvedCase } from './case';

/** Editing rules for a hand-shaped wall, shared by the Studio shape tool and Quasi-1D. */

export const MIN_WALL_POINTS = 4;

/** Normal limits, relaxed for engines much larger or smaller than a test-stand one. */
function limits(points: ControlPoint[]) {
  const rs = points.map((p) => p.r);
  const span = points[points.length - 1].x - points[0].x;
  return {
    rMin: Math.min(0.004, 0.3 * Math.min(...rs)),
    rMax: Math.max(0.25, 1.5 * Math.max(...rs)),
    gap: Math.min(2e-3, span / 200),
  };
}

/** Move one point. It stays between its neighbours; the two ends keep their station. */
export function moveWallPoint(points: ControlPoint[], i: number, x: number, r: number): ControlPoint[] {
  const { rMin, rMax, gap } = limits(points);
  const end = i === 0 || i === points.length - 1;
  const next = points.slice();
  next[i] = {
    x: end ? points[i].x : Math.min(points[i + 1].x - gap, Math.max(points[i - 1].x + gap, x)),
    r: Math.min(rMax, Math.max(rMin, r)),
  };
  return next;
}

/** Add a point at a station inside the wall; null when it is at or past an end. */
export function addWallPoint(points: ControlPoint[], x: number, r: number): ControlPoint[] | null {
  const { rMin, rMax, gap } = limits(points);
  if (x <= points[0].x + gap / 2 || x >= points[points.length - 1].x - gap / 2) return null;
  return [...points, { x, r: Math.min(rMax, Math.max(rMin, r)) }].sort((a, b) => a.x - b.x);
}

/** Add a point halfway to the next one. */
export function splitAfter(points: ControlPoint[], i: number): ControlPoint[] {
  const p = points[i], q = points[i + 1];
  return q ? [...points.slice(0, i + 1), { x: (p.x + q.x) / 2, r: (p.r + q.r) / 2 }, ...points.slice(i + 1)] : points;
}

/** Remove a point, unless too few would be left to describe a nozzle. */
export function removeWallPoint(points: ControlPoint[], i: number): ControlPoint[] {
  return points.length > MIN_WALL_POINTS ? points.filter((_, j) => j !== i) : points;
}

/** What a key does to point i: the new wall and where focus goes, or null if the key is not ours. */
export function wallKey(
  points: ControlPoint[], i: number, key: string, shift: boolean,
): { points: ControlPoint[]; focus: number } | null {
  const p = points[i], d = shift ? 5e-3 : 5e-4;
  const move = (x: number, r: number) => ({ points: moveWallPoint(points, i, x, r), focus: i });
  if (key === 'ArrowUp') return move(p.x, p.r + d);
  if (key === 'ArrowDown') return move(p.x, p.r - d);
  if (key === 'ArrowRight') return move(p.x + d, p.r);
  if (key === 'ArrowLeft') return move(p.x - d, p.r);
  if (key === 'Enter' && i < points.length - 1) return { points: splitAfter(points, i), focus: i + 1 };
  if ((key === 'Delete' || key === 'Backspace') && points.length > MIN_WALL_POINTS) {
    return { points: removeWallPoint(points, i), focus: Math.min(i, points.length - 2) };
  }
  return null;
}

/** Closest point to a position: near the throat a finger covers several. */
export function nearestWallPoint(points: ControlPoint[], x: number, r: number): number {
  const d2 = (p: ControlPoint) => (p.x - x) ** 2 + (p.r - r) ** 2;
  return points.reduce((best, p, i) => (d2(p) < d2(points[best]) ? i : best), 0);
}

/** Editable handles for a generated contour: key stations along the wall. */
function handlesFromPolyline(poly: { x: number; r: number }[]): ControlPoint[] {
  if (poly.length < 4) return [];
  let iT = 0;
  for (let i = 1; i < poly.length; i++) if (poly[i].r < poly[iT].r) iT = i;
  const xT = poly[iT].x, xE = poly[poly.length - 1].x;
  const at = (x: number): ControlPoint => {
    let i = 0;
    while (i < poly.length - 2 && poly[i + 1].x < x) i++;
    const a = poly[i], b = poly[i + 1];
    const t = Math.min(1, Math.max(0, (x - a.x) / (b.x - a.x || 1)));
    return { x, r: a.r + (b.r - a.r) * t };
  };
  const xs = [
    0, 0.45 * xT, 0.7 * xT, 0.86 * xT, 0.95 * xT, xT,
    xT + 0.04 * (xE - xT), xT + 0.15 * (xE - xT), xT + 0.35 * (xE - xT), xT + 0.6 * (xE - xT), xE,
  ];
  return xs.map((x, i) => (i === 5 ? { x: xT, r: poly[iT].r } : at(x)));
}

/** Handles for the case's wall in its sized coordinates, so they sit on the drawn wall. */
export function wallPointsOf(geometry: CaseSpec['geometry'], resolved: ResolvedCase): ControlPoint[] {
  const pts = geometry.customPoints;
  if (geometry.family === 'custom' && pts?.length) {
    const s = resolved.throatRadius / Math.min(...pts.map((p) => p.r));
    return pts.map((p) => ({ x: (p.x - pts[0].x) * s, r: p.r * s }));
  }
  return handlesFromPolyline(resolved.polyline);
}
