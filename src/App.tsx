import { useState } from 'react';
import { useCase } from './studio/useCase';
import { StudioView } from './studio/StudioView';
import { Quasi1DView } from './quasi1d/Quasi1DView';
import { StudiesView } from './studio/studies/StudiesView';
import { Tutorial, STUDIO_STEPS, STUDIES_STEPS, QUASI1D_STEPS } from './ui/Tutorial';

const TOUR_KEY = 'openrpl-tour-done-v4';
const TAB_KEY = 'openrpl-tab-v1';

type Tab = 'studio' | 'studies' | 'quasi1d';
const TAB_TITLE: Record<Tab, string> = { studio: 'FLOWFIELD STUDIO', studies: 'PARAMETER STUDIES', quasi1d: 'QUASI-1D' };

function initialTab(): Tab {
  const q = new URLSearchParams(window.location.search).get('view');
  if (q === 'flowfield' || q === 'studio') return 'studio';
  if (q === 'design' || q === 'quasi1d') return 'quasi1d';
  if (q === 'studies') return 'studies';
  try {
    const t = localStorage.getItem(TAB_KEY);
    return t === 'quasi1d' || t === 'studies' ? t : 'studio';
  } catch { return 'studio'; }
}

export default function App() {
  const { c, patch, resolved } = useCase();
  const [tab, setTabState] = useState<Tab>(initialTab);
  // the studies view stays mounted once opened so a sweep keeps running behind other tabs
  const [studiesMounted, setStudiesMounted] = useState(tab === 'studies');
  const setTab = (t: Tab) => {
    setTabState(t);
    if (t === 'studies') setStudiesMounted(true);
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
        <div className="wordmark">OPENRPL <span>/ {TAB_TITLE[tab]}</span></div>
        <nav className="view-toggle" aria-label="Workspace">
          <button className={tab === 'studio' ? 'active' : ''} onClick={() => setTab('studio')}>STUDIO</button>
          <button className={tab === 'studies' ? 'active' : ''} onClick={() => setTab('studies')}>STUDIES</button>
          <button className={tab === 'quasi1d' ? 'active' : ''} onClick={() => setTab('quasi1d')}>QUASI-1D</button>
          <a href="/generate">SYNTHESIS</a>
        </nav>
        <input className="case-name" value={c.name} aria-label="Case name" spellCheck={false}
          onChange={(e) => patch((x) => ({ ...x, name: e.target.value }))} />
        <button className="ghost-btn" onClick={() => setTour(true)}>TUTORIAL</button>
      </header>
      <main className="app-body">
        {tab === 'studio' && <StudioView c={c} patch={patch} resolved={resolved} />}
        {studiesMounted && (
          <div className="tab-pane" hidden={tab !== 'studies'}>
            <StudiesView c={c} patch={patch} resolved={resolved} onOpenInStudio={() => setTab('studio')} />
          </div>
        )}
        {tab === 'quasi1d' && <Quasi1DView c={c} patch={patch} resolved={resolved} />}
      </main>
      {tour && <Tutorial key={tab} onClose={closeTour} steps={tab === 'studio' ? STUDIO_STEPS : tab === 'studies' ? STUDIES_STEPS : QUASI1D_STEPS} />}
    </div>
  );
}
