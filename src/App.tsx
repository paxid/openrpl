import { useState } from 'react';
import { useCase } from './studio/useCase';
import { StudioView } from './studio/StudioView';
import { Quasi1DView } from './quasi1d/Quasi1DView';
import { Tutorial, STUDIO_STEPS, QUASI1D_STEPS } from './ui/Tutorial';

const TOUR_KEY = 'openrpl-tour-done-v4';
const TAB_KEY = 'openrpl-tab-v1';

type Tab = 'studio' | 'quasi1d';

function initialTab(): Tab {
  const q = new URLSearchParams(window.location.search).get('view');
  if (q === 'flowfield' || q === 'studio') return 'studio';
  if (q === 'design' || q === 'quasi1d') return 'quasi1d';
  try { return localStorage.getItem(TAB_KEY) === 'quasi1d' ? 'quasi1d' : 'studio'; } catch { return 'studio'; }
}

export default function App() {
  const { c, patch, resolved } = useCase();
  const [tab, setTabState] = useState<Tab>(initialTab);
  const setTab = (t: Tab) => {
    setTabState(t);
    try { localStorage.setItem(TAB_KEY, t); } catch { /* storage blocked */ }
  };
  const [tour, setTour] = useState<boolean>(() => {
    try { return !localStorage.getItem(TOUR_KEY); } catch { return false; }
  });
  const closeTour = () => {
    setTour(false);
    try { localStorage.setItem(TOUR_KEY, '1'); } catch { /* storage blocked */ }
  };

  return (
    <div className="app">
      <header className="app-head">
        <div className="wordmark">OPENRPL <span>/ {tab === 'studio' ? 'FLOWFIELD STUDIO' : 'QUASI-1D'}</span></div>
        <nav className="view-toggle" aria-label="Workspace">
          <button className={tab === 'studio' ? 'active' : ''} onClick={() => setTab('studio')}>STUDIO</button>
          <button className={tab === 'quasi1d' ? 'active' : ''} onClick={() => setTab('quasi1d')}>QUASI-1D</button>
          <a href="/generate">SYNTHESIS</a>
        </nav>
        <input className="case-name" value={c.name} aria-label="Case name" spellCheck={false}
          onChange={(e) => patch((x) => ({ ...x, name: e.target.value }))} />
        <button className="ghost-btn" onClick={() => setTour(true)}>TUTORIAL</button>
      </header>
      <main className="app-body">
        {tab === 'studio'
          ? <StudioView c={c} patch={patch} resolved={resolved} />
          : <Quasi1DView c={c} patch={patch} resolved={resolved} />}
      </main>
      {tour && <Tutorial onClose={closeTour} steps={tab === 'studio' ? STUDIO_STEPS : QUASI1D_STEPS} />}
    </div>
  );
}
