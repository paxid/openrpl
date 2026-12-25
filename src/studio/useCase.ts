import { useCallback, useEffect, useMemo, useState } from 'react';
import type { ControlPoint } from '../physics/geometry';
import { DEFAULT_CASE, parseCase, resolveCase, syncCase, upgradeArea, type CaseSpec, type ResolvedCase } from './case';

export const CASE_KEY = 'openrpl-case-v1';
const LEGACY_KEY = 'openrpl-workbench-v1';
export const GENERATED_KEY = 'openrpl-generated-candidate';

const validPoints = (pts: unknown): pts is ControlPoint[] =>
  Array.isArray(pts) && pts.length >= 4
  && pts.every((p) => Number.isFinite(p?.x) && Number.isFinite(p?.r) && p.r > 0);

/** Throat diameter of a control-point spline (its minimum radius ×2). */
export const throatDiameterOf = (pts: ControlPoint[]) => 2 * Math.min(...pts.map((p) => p.r));

/** Case whose geometry is the given spline at its own scale. */
export function caseWithCustomPoints(c: CaseSpec, points: ControlPoint[]): CaseSpec {
  return {
    ...c,
    geometry: { ...c.geometry, family: 'custom', customPoints: points },
    sizing: { ...c.sizing, mode: 'throat', throatDiameter: throatDiameterOf(points) },
  };
}

interface LegacyGas { propellant: string; gamma: number; Tc: number; mw: number; P0: number; Pa: number; of?: number; efficiency?: number }

function fromLegacy(gas: LegacyGas, points: unknown, throttle?: number): CaseSpec {
  let c: CaseSpec = {
    ...DEFAULT_CASE,
    gas: { propellant: gas.propellant, gamma: gas.gamma, Tc: gas.Tc, mw: gas.mw, of: gas.of, efficiency: gas.efficiency },
    operating: { ...DEFAULT_CASE.operating, P0: gas.P0, Pa: gas.Pa, throttle: throttle ?? 1 },
  };
  if (validPoints(points)) c = caseWithCustomPoints(c, points);
  return c;
}

/**
 * Initial case: a candidate handed over by /generate (?generated=1), else the
 * stored case, else the previous workbench's gas and spline, else the default.
 */
function loadInitial(): CaseSpec {
  try {
    if (new URLSearchParams(window.location.search).has('generated')) {
      const g = JSON.parse(localStorage.getItem(GENERATED_KEY) ?? 'null');
      if (g?.case) { const c = parseCase(g.case); if (c) return c; }
      if (g?.gas && validPoints(g.points)) return fromLegacy(g.gas, g.points);
    }
    const stored = parseCase(JSON.parse(localStorage.getItem(CASE_KEY) ?? 'null'));
    if (stored) return upgradeArea(stored);
    const legacy = JSON.parse(localStorage.getItem(LEGACY_KEY) ?? 'null');
    if (legacy?.gas && Number.isFinite(legacy.gas.P0)) return fromLegacy(legacy.gas, legacy.points, legacy.throttle);
  } catch { /* storage blocked or corrupt: start from defaults */ }
  return structuredClone(DEFAULT_CASE);
}

/** The single persisted case plus its resolved geometry and quasi-1D solution. */
export function useCase(): { c: CaseSpec; patch(fn: (c: CaseSpec) => CaseSpec): void; resolved: ResolvedCase } {
  const [c, setC] = useState<CaseSpec>(loadInitial);
  const patch = useCallback((fn: (c: CaseSpec) => CaseSpec) => setC((x) => syncCase(fn(x))), []);

  useEffect(() => {
    // a handed-over candidate is applied once; a reload restores the user's edits
    const url = new URL(window.location.href);
    if (!url.searchParams.has('generated')) return;
    url.searchParams.delete('generated');
    window.history.replaceState(null, '', url);
  }, []);
  useEffect(() => {
    const id = setTimeout(() => {
      try { localStorage.setItem(CASE_KEY, JSON.stringify(c)); } catch { /* storage full or blocked */ }
    }, 300);
    return () => clearTimeout(id);
  }, [c]);

  const resolved = useMemo(() => resolveCase(c), [c]);
  return { c, patch, resolved };
}
