export type Theme = 'light' | 'dark';
const THEME_KEY = 'openrpl-theme-v1';

/** Set on <html> by the inline script in index.html before first paint. */
export const currentTheme = (): Theme => (document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light');

export function setTheme(t: Theme): void {
  document.documentElement.dataset.theme = t;
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', t === 'dark' ? '#22332e' : '#c9d8cd');
  try { localStorage.setItem(THEME_KEY, t); } catch { /* storage blocked */ }
}
