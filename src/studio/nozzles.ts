import { useSyncExternalStore } from 'react';
import { contourGeometry, DEFAULT_CONTOUR, type ContourSpec } from '../physics/contour';
import {
  bellPreset, compactPreset, conicalPreset, dualBellPreset, longConicalPreset, microPreset, vacuumBellPreset,
  type ControlPoint,
} from '../physics/geometry';
import type { CaseSpec, ResolvedCase } from './case';

/** Ready-made walls to edit from. */
export const STARTING_SHAPES: { label: string; make(): ControlPoint[] }[] = [
  { label: 'Conical 15°', make: conicalPreset }, { label: 'Bell 80 %', make: bellPreset },
  { label: 'Vacuum bell ε 40', make: vacuumBellPreset }, { label: 'Compact ε 4', make: compactPreset },
  { label: 'Dual bell ε 25', make: dualBellPreset }, { label: 'Long cone ε 25', make: longConicalPreset },
  { label: 'Micro ⌀ 8 mm', make: microPreset },
];

/** A nozzle saved by name: its contour and its size, without gas or operating point. */
export interface SavedNozzle { id: string; name: string; geometry: ContourSpec; throatDiameter: number }

const KEY = 'openrpl-nozzles-v1';
export const MAX_NAME = 40;

export const cleanName = (s: string) => s.trim().replace(/\s+/g, ' ').slice(0, MAX_NAME);
export const sameName = (a: string, b: string) => cleanName(a).toLowerCase() === cleanName(b).toLowerCase();

/** One stored entry, or null if it could not be drawn and solved. */
function parseNozzle(raw: unknown): SavedNozzle | null {
  if (!raw || typeof raw !== 'object') return null;
  const v = raw as Partial<SavedNozzle>;
  if (typeof v.id !== 'string' || typeof v.name !== 'string' || !cleanName(v.name)) return null;
  if (typeof v.throatDiameter !== 'number' || !(v.throatDiameter > 0) || !Number.isFinite(v.throatDiameter)) return null;
  if (!v.geometry || typeof v.geometry !== 'object') return null;
  const geometry = { ...DEFAULT_CONTOUR, ...v.geometry };
  try {
    if (!contourGeometry({ ...geometry, throatRadius: v.throatDiameter / 2 }).geometry.ok) return null;
  } catch { return null; }
  return { id: v.id, name: cleanName(v.name), geometry, throatDiameter: v.throatDiameter };
}

export function parseNozzles(text: string | null): SavedNozzle[] {
  try {
    const v: unknown = JSON.parse(text ?? '[]');
    return Array.isArray(v) ? v.map(parseNozzle).filter((n) => n !== null) : [];
  } catch { return []; }
}

/** The case's nozzle at the size it is solved at, ready to save. */
export function nozzleOf(name: string, c: CaseSpec, resolved: ResolvedCase): SavedNozzle {
  return { id: crypto.randomUUID?.() ?? `${Date.now()}-${Math.random()}`, name: cleanName(name), geometry: c.geometry, throatDiameter: 2 * resolved.throatRadius };
}

/** The case with a saved nozzle fitted at its saved size; everything else stays. */
export function fitNozzle(c: CaseSpec, n: SavedNozzle): CaseSpec {
  return { ...c, geometry: { ...n.geometry }, sizing: { ...c.sizing, mode: 'throat', throatDiameter: n.throatDiameter } };
}

/** Add a nozzle, taking the place of one with the same name. */
export function withNozzle(list: SavedNozzle[], n: SavedNozzle): SavedNozzle[] {
  const i = list.findIndex((x) => sameName(x.name, n.name));
  return i < 0 ? [...list, n] : list.map((x, j) => (j === i ? { ...n, id: x.id } : x));
}

// One list shared by every workspace and browser tab ----------------------------
let list: SavedNozzle[] | null = null;
const listeners = new Set<() => void>();
const read = () => { try { return localStorage.getItem(KEY); } catch { return null; } };
const current = () => (list ??= parseNozzles(read()));
const tell = () => listeners.forEach((fn) => fn());
if (typeof window !== 'undefined') {
  window.addEventListener('storage', (e) => { if (e.key === KEY || e.key === null) { list = null; tell(); } });
}

/** Store a new list. False when the browser refused, so it lasts only until the page closes. */
export function setNozzles(next: SavedNozzle[]): boolean {
  list = next;
  tell();
  try { localStorage.setItem(KEY, JSON.stringify(next)); return true; } catch { return false; }
}

export const useNozzles = (): SavedNozzle[] => useSyncExternalStore(
  (fn) => { listeners.add(fn); return () => { listeners.delete(fn); }; }, current,
);
