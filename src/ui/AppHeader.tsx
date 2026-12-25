import type { MouseEvent, ReactNode } from 'react';
import { PALETTES, setPalette, setTheme, usePalette, useTheme } from './theme';
import { Icon } from './Icon';
import { Menu } from './Menu';

export type Workspace = 'studio' | 'studies' | 'quasi1d' | 'synthesis';

const LINKS: { id: Workspace; label: string; href: string }[] = [
  { id: 'studio', label: 'Studio', href: '/?view=studio' },
  { id: 'studies', label: 'Studies', href: '/?view=studies' },
  { id: 'quasi1d', label: 'Quasi-1D', href: '/?view=quasi1d' },
  { id: 'synthesis', label: 'Synthesis', href: '/generate' },
];

/**
 * Header shared by every workspace. The links are real, so they open in new
 * tabs; `onNavigate` returns true when the page switched in place instead.
 */
export function AppHeader(
  { current, onNavigate, children }:
  { current: Workspace; onNavigate?(id: Workspace): boolean; children?: ReactNode },
) {
  const theme = useTheme();
  const palette = usePalette();
  const click = (id: Workspace) => (e: MouseEvent) => {
    if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    if (onNavigate?.(id)) e.preventDefault();
  };
  const flip = () => setTheme(theme === 'dark' ? 'light' : 'dark');
  const themeLabel = theme === 'dark' ? 'Switch to light panels' : 'Switch to dark panels';
  return (
    <header className="app-head">
      <a className="skip" href="#workspace">Skip to workspace</a>
      <a className="brand" href="/?view=studio" translate="no" onClick={click('studio')}>
        <svg viewBox="0 0 30 20" aria-hidden="true"><path d="M1 4h8l4 4c5-1 10-3.500 16-7v18c-6-3.500-11-6-16-7l-4 4H1z" /></svg>
        OpenRPL
      </a>
      <nav className="workspaces" aria-label="Workspaces">
        {LINKS.map((l) => (
          <a key={l.id} href={l.href} aria-current={l.id === current ? 'page' : undefined} onClick={click(l.id)}>{l.label}</a>
        ))}
      </nav>
      {children}
      <Menu label="Colours" icon="drop" wide>
        <fieldset className="palettes">
          <legend>Colours</legend>
          {PALETTES.map((p) => (
            <label key={p.id}>
              <input type="radio" name="palette" value={p.id} checked={p.id === palette} onChange={() => setPalette(p.id)} />
              <span className="swatch" data-palette={p.id} data-theme={theme} />
              {p.label}
            </label>
          ))}
        </fieldset>
      </Menu>
      <button className="chip icon-only" onClick={flip} aria-label={themeLabel} title={themeLabel}>
        <Icon name={theme === 'dark' ? 'sun' : 'moon'} />
      </button>
    </header>
  );
}
