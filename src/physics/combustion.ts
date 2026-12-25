import { COMBUSTION, TABLE_PC, type CombustionTable } from './combustionTable';
import { PROPELLANTS } from './propellants';

/**
 * The gas a case runs on. With `of` set, gamma, Tc and mw come from the NASA
 * CEA table at that mixture ratio and the design chamber pressure; without it
 * they are plain numbers (typed in, a fixed preset, or an older saved case).
 */
export interface GasSpec {
  propellant: string; gamma: number; Tc: number; mw: number;
  /** mixture ratio, oxidiser mass over fuel mass */
  of?: number;
  /** delivered share of the ideal exhaust speed, 0 to 1; missing means 1 */
  efficiency?: number;
}

/**
 * Mean delivered / ideal vacuum Isp over ten published engines is 0.94 (range
 * 0.91 to 0.98), so new cases start near it instead of at the loss-free limit.
 */
export const TYPICAL_EFFICIENCY = 0.95;

export const combustionTable = (propellant: string): CombustionTable | null => COMBUSTION[propellant] ?? null;

const LOG_PC = TABLE_PC.map((p) => Math.log(p * 1e6));

/** Combustion gas at a mixture ratio and chamber pressure (Pa); null for propellants without a table. */
export function combustionGas(propellant: string, of: number, P0: number): { gamma: number; Tc: number; mw: number } | null {
  const t = combustionTable(propellant);
  if (!t) return null;
  const cols = t.rows[0].length - 1;
  const x = Math.min(1, Math.max(0, (of - t.ofMin) / (t.ofMax - t.ofMin))) * cols;
  const i = Math.min(cols - 1, Math.floor(x)), fx = x - i;
  const lp = Math.min(LOG_PC[LOG_PC.length - 1], Math.max(LOG_PC[0], Math.log(P0)));
  let j = 0;
  while (j < LOG_PC.length - 2 && lp > LOG_PC[j + 1]) j++;
  const fy = (lp - LOG_PC[j]) / (LOG_PC[j + 1] - LOG_PC[j]);
  const at = (k: 0 | 1 | 2) =>
    (1 - fy) * ((1 - fx) * t.rows[j][i][k] + fx * t.rows[j][i + 1][k])
    + fy * ((1 - fx) * t.rows[j + 1][i][k] + fx * t.rows[j + 1][i + 1][k]);
  return { gamma: Number(at(0).toFixed(4)), Tc: Math.round(at(1)), mw: Number(at(2).toFixed(2)) };
}

/** Bring table-driven gas numbers in line with the mixture ratio and pressure. */
export function syncGas<G extends GasSpec>(gas: G, P0: number): G {
  if (gas.of === undefined) return gas;
  const g = combustionGas(gas.propellant, gas.of, P0);
  if (!g || (g.gamma === gas.gamma && g.Tc === gas.Tc && g.mw === gas.mw)) return gas;
  return { ...gas, ...g };
}

/** Gas for a propellant picked from the list. */
export function pickGas(propellant: string, P0: number): GasSpec | null {
  const p = PROPELLANTS.find((q) => q.id === propellant);
  if (!p) return null;
  const preset = { propellant: p.id, gamma: p.gamma, Tc: p.Tc, mw: p.mw };
  const t = combustionTable(p.id);
  return t ? syncGas({ ...preset, of: t.ofDefault, efficiency: TYPICAL_EFFICIENCY }, P0) : preset;
}

/** Chamber temperature the flow runs on: exhaust speed goes with its square root. */
export const flowT0 = (gas: { Tc: number; efficiency?: number }): number => gas.Tc * (gas.efficiency ?? 1) ** 2;
