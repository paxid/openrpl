import { useSyncExternalStore } from 'react';

export type Theme = 'light' | 'dark';
/** Colours live in styles.css (green) and palettes.css (the rest). */
export const PALETTES = [
  { id: 'green', label: 'Control room green' },
  { id: 'steel', label: 'Steel blue' },
  { id: 'white', label: 'Clean white' },
  { id: 'graphite', label: 'Graphite and orange' },
  { id: 'midnight', label: 'Midnight blue' },
] as const;
export type Palette = (typeof PALETTES)[number]['id'];

const THEME_KEY = 'openrpl-theme-v1';
const PALETTE_KEY = 'openrpl-palette-v1';
const root = () => document.documentElement;

/** Both are set on <html> by the inline script in index.html before first paint. */
export const currentTheme = (): Theme => (root().dataset.theme === 'dark' ? 'dark' : 'light');
export const currentPalette = (): Palette => PALETTES.find((p) => p.id === root().dataset.palette)?.id ?? 'green';

const listeners = new Set<() => void>();
const subscribe = (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn); }; };
export const useTheme = (): Theme => useSyncExternalStore(subscribe, currentTheme);
export const usePalette = (): Palette => useSyncExternalStore(subscribe, currentPalette);

/** Match the browser's own bars to the panels. */
export function syncBrowserColor(): void {
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', getComputedStyle(root()).getPropertyValue('--wall').trim());
}

function apply(key: string, value: string): void {
  try { localStorage.setItem(key, value); } catch { /* storage blocked */ }
  ink = null;
  syncBrowserColor();
  listeners.forEach((fn) => fn());
}
export function setTheme(t: Theme): void {
  root().dataset.theme = t;
  apply(THEME_KEY, t);
}
export function setPalette(p: Palette): void {
  root().dataset.palette = p;
  apply(PALETTE_KEY, p);
}

/** Window colours for canvas drawing, which cannot use CSS variables. */
export interface WindowInk { bg: string; ink: string; muted: string; body: string }
let ink: WindowInk | null = null;
export function windowInk(): WindowInk {
  if (!ink) {
    const css = getComputedStyle(root());
    const v = (n: string) => css.getPropertyValue(n).trim();
    ink = { bg: v('--window'), ink: v('--window-ink'), muted: v('--window-muted'), body: v('--window-body') };
  }
  return ink;
}
export const hexRgb = (h: string): [number, number, number] => {
  const n = parseInt(h.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
};

/** Light panel colours of the current palette, for exported sheets. */
export function sheetInk(): { wall: string; ink: string; muted: string; edge: string } {
  const probe = document.createElement('span');
  probe.dataset.palette = currentPalette();
  probe.dataset.theme = 'light';
  document.body.appendChild(probe);
  const css = getComputedStyle(probe);
  const v = (n: string) => css.getPropertyValue(n).trim();
  const out = { wall: v('--wall'), ink: v('--ink'), muted: v('--muted'), edge: v('--edge') };
  probe.remove();
  return out;
}
