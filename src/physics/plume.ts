import type { EngineSolution } from './engine';

export type PlumeRegime = 'under' | 'over' | 'matched' | 'subsonic' | 'none';

export interface PlumeModel {
  regime: PlumeRegime;
  /** total modeled plume length, m (x measured downstream from the exit plane) */
  length: number;
  /** envelope polyline; nodes[0] is the exit lip (x=0, r=exitRadius) */
  nodes: { x: number; r: number }[];
  /** Mach-disk positions at compression nodes; strength in (0,1] drives brightness */
  diamonds: { x: number; r: number; strength: number }[];
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/**
 * Stylized-but-physics-grounded plume from the 1D exit state.
 * Cell wavelength follows the Prandtl scaling (lambda ~ De sqrt(Me^2-1)),
 * compressed ~2x versus physical length for framing. Overexpanded jets neck
 * first (ambient squeezes them), underexpanded jets barrel first. Hard vacuum
 * has no shock cells: with nothing to reflect the expansion, the jet just widens.
 */
export function buildPlume(sol: EngineSolution, exitRadius: number): PlumeModel {
  const re = exitRadius;

  if (sol.regime === 'no-flow') {
    return { regime: 'none', length: 0, nodes: [], diamonds: [] };
  }

  if (sol.regime === 'unchoked' || sol.regime === 'shock-in-nozzle') {
    // Subsonic exit: warm jet that mixes out quickly, no cell structure.
    return {
      regime: 'subsonic',
      length: 5 * re,
      nodes: [
        { x: 0, r: re }, { x: 2 * re, r: 0.85 * re },
        { x: 3.5 * re, r: 0.55 * re }, { x: 5 * re, r: 0.2 * re },
      ],
      diamonds: [],
    };
  }

  const Me = sol.Me;
  const mu = Math.sqrt(Math.max(1e-6, Me * Me - 1));

  // Hard vacuum: pure expansion cone, no reflected structure.
  if (sol.Pa <= 0) {
    const L = 9 * re;
    return {
      regime: 'under',
      length: L,
      nodes: [0, 0.25, 0.5, 0.75, 1].map((f) => ({ x: f * L, r: re * (1 + 0.9 * f) })),
      diamonds: [],
    };
  }

  const m = sol.Pe / sol.Pa;
  const logm = Math.log(m);

  if (Math.abs(logm) < 0.02) {
    // Matched: straight plume, slow mixing taper.
    const L = 12 * re;
    return {
      regime: 'matched',
      length: L,
      nodes: [
        { x: 0, r: re }, { x: 4 * re, r: 0.95 * re },
        { x: 8 * re, r: 0.7 * re }, { x: L, r: 0.3 * re },
      ],
      diamonds: [],
    };
  }

  const regime: PlumeRegime = m > 1 ? 'under' : 'over';

  // Cell wavelength: Prandtl scaling, mismatch-modulated, framing-compressed.
  const lambda = clamp(
    0.45 * (2 * re) * mu *
      (m > 1 ? Math.pow(Math.min(m, 20), 0.25) : Math.pow(Math.max(m, 0.05), 0.5)),
    0.8 * re, 25 * re,
  );
  const nCells = Math.min(6, Math.max(2, Math.round(2 + 3 * Math.min(2, Math.abs(logm)))));

  const rWide = regime === 'under' ? clamp(re * Math.pow(m, 0.3), 1.05 * re, 2.2 * re) : 1.02 * re;
  const rNarrow = regime === 'over'
    ? clamp(re * Math.pow(m, 0.35), 0.35 * re, 0.95 * re)
    : 0.82 * re;

  const nodes: { x: number; r: number }[] = [{ x: 0, r: re }];
  const diamonds: { x: number; r: number; strength: number }[] = [];
  const strength0 = clamp(0.25 + 0.5 * Math.abs(logm), 0.15, 1);

  // Overexpanded: neck first. Underexpanded: barrel first, then neck.
  let narrowNext = regime === 'over';
  let decay = 1;
  let x = 0;
  for (let k = 0; k < 2 * nCells; k++) {
    x += lambda / 2;
    const target = narrowNext ? rNarrow : rWide;
    const r = re * 0.9 + (target - re * 0.9) * decay;
    nodes.push({ x, r });
    if (narrowNext) {
      const s = strength0 * Math.pow(0.78, diamonds.length);
      if (s >= 0.06) diamonds.push({ x, r: 0.55 * r, strength: clamp(s, 0, 1) });
    }
    narrowNext = !narrowNext;
    decay *= 0.82;
  }
  // Mixing tail.
  nodes.push({ x: x + 1.5 * re, r: 0.55 * re });
  nodes.push({ x: x + 3 * re, r: 0.18 * re });

  return { regime, length: x + 3 * re, nodes, diamonds };
}
