import { useCallback, useEffect, useState } from 'react';
import { useCase } from './studio/useCase';
import { StudioView } from './studio/StudioView';
import { Quasi1DView } from './quasi1d/Quasi1DView';
import { StudiesView } from './studio/studies/StudiesView';
import { AppHeader } from './ui/AppHeader';
import { Tutorial, STUDIO_STEPS, STUDIES_STEPS, QUASI1D_STEPS } from './ui/Tutorial';

const TOUR_KEY = 'openrpl-tour-done-v4';
const TAB_KEY = 'openrpl-tab-v1';

type Tab = 'studio' | 'studies' | 'quasi1d';
const TAB_TITLE: Record<Tab, string> = { studio: 'Studio', studies: 'Studies', quasi1d: 'Quasi-1D' };
const TAB_STEPS = { studio: STUDIO_STEPS, studies: STUDIES_STEPS, quasi1d: QUASI1D_STEPS };

function tabFromLocation(): Tab {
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
  const [tab, setTabState] = useState<Tab>(tabFromLocation);
  // the studies view stays mounted once opened so a sweep keeps running behind other tabs
  const [studiesMounted, setStudiesMounted] = useState(tab === 'studies');

  const show = useCallback((t: Tab) => {
    setTabState(t);
    if (t === 'studies') setStudiesMounted(true);
    try { localStorage.setItem(TAB_KEY, t); } catch { /* storage blocked */ }
  }, []);
  const setTab = (t: Tab) => {
    if (t !== tab) window.history.pushState(null, '', `/?view=${t}`);
    show(t);
  };

  // the address always names the workspace, so reload, back and shared links agree
  useEffect(() => {
    window.history.replaceState(null, '', `/?view=${tabFromLocation()}`);
    const onPop = () => show(tabFromLocation());
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, [show]);
  useEffect(() => { document.title = `${c.name || 'Untitled case'} | ${TAB_TITLE[tab]} | OpenRPL`; }, [c.name, tab]);

  const [tour, setTour] = useState<boolean>(() => {
    try { return !localStorage.getItem(TOUR_KEY); } catch { return false; }
  });
  const closeTour = useCallback(() => {
    setTour(false);
    try { localStorage.setItem(TOUR_KEY, '1'); } catch { /* storage blocked */ }
  }, []);

  return (
    <div className="app">
      <AppHeader current={tab} onNavigate={(id) => {
        if (id === 'synthesis') return false;
        setTab(id);
        return true;
      }}>
        <input className="case-name" name="case-name" value={c.name} aria-label="Case name" title="Case name"
          placeholder="Name this case…" spellCheck={false} autoComplete="off"
          onChange={(e) => patch((x) => ({ ...x, name: e.target.value }))} />
        <span className="spacer" />
        <button className="chip" onClick={() => setTour(true)}>Take the tour</button>
      </AppHeader>
      <main className="app-body" id="workspace" tabIndex={-1}>
        <h1 className="sr-only">{TAB_TITLE[tab]}</h1>
        {tab === 'studio' && <StudioView c={c} patch={patch} resolved={resolved} />}
        {studiesMounted && (
          <div className="tab-pane" hidden={tab !== 'studies'}>
            <StudiesView c={c} patch={patch} resolved={resolved} onOpenInStudio={() => setTab('studio')} />
          </div>
        )}
        {tab === 'quasi1d' && <Quasi1DView c={c} patch={patch} resolved={resolved} onOpenInStudio={() => setTab('studio')} />}
      </main>
      {tour && <Tutorial key={tab} onClose={closeTour} steps={TAB_STEPS[tab]} />}
    </div>
  );
}
