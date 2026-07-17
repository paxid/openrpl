import { useEffect, useMemo, useRef, useState } from 'react';
import { buildProfile, conicalPreset, type ControlPoint } from './physics/geometry';
import { solveEngine, type EngineSolution } from './physics/engine';
import { simulateFiring, type FiringTimeline } from './physics/transient';
import { buildPlume } from './physics/plume';
import { ControlPanel, type GasState } from './ui/ControlPanel';
import { GeometryCanvas } from './ui/GeometryCanvas';
import { Telemetry } from './ui/Telemetry';
import { Charts } from './ui/Charts';
import { Tutorial } from './ui/Tutorial';
import { Flowfield2D } from './ui/Flowfield2D';

const TOUR_KEY = 'openrpl-tour-done';
const GENERATED_KEY = 'openrpl-generated-candidate';

interface LiveFire { pc: number; t: number; phase: string; solution: EngineSolution }

interface GeneratedCandidate {
  points: ControlPoint[];
  gas: GasState;
}

function loadGeneratedCandidate(): GeneratedCandidate | null {
  if (!new URLSearchParams(window.location.search).has('generated')) return null;
  try {
    const value = JSON.parse(localStorage.getItem(GENERATED_KEY) ?? 'null') as GeneratedCandidate | null;
    if (!value || !Array.isArray(value.points) || value.points.length < 4) return null;
    if (!value.points.every((point) => Number.isFinite(point.x) && Number.isFinite(point.r))) return null;
    const gas = value.gas;
    if (!gas || ![gas.gamma, gas.Tc, gas.mw, gas.P0, gas.Pa].every(Number.isFinite)) return null;
    return value;
  } catch {
    return null;
  }
}

function phaseOf(tl: FiringTimeline, t: number): string {
  const e = tl.events;
  if (t < e.ignition) return 'PRESTAGE';
  if (t >= e.cutoff) {
    return e.flameout !== null && t >= e.flameout ? 'COMPLETE' : 'SHUTDOWN';
  }
  if (e.choked === null || t < e.choked) return 'IGNITION';
  if (e.steady === null || t < e.steady) return 'RAMP-UP';
  return 'MAINSTAGE';
}

export default function App() {
  const generated = useMemo(loadGeneratedCandidate, []);
  const [gas, setGas] = useState<GasState>(generated?.gas ?? {
    propellant: 'lox-rp1', gamma: 1.22, Tc: 3670, mw: 23.3,
    P0: 7e6, Pa: 101325,
  });
  const [points, setPoints] = useState<ControlPoint[]>(generated?.points ?? conicalPreset());
  const [live, setLive] = useState<LiveFire | null>(null);
  const [trace, setTrace] = useState<{ t: number; F: number }[]>([]);
  const [view, setView] = useState<'design' | 'flowfield'>(() =>
    new URLSearchParams(window.location.search).get('view') === 'flowfield'
      ? 'flowfield'
      : 'design');
  const [throttle, setThrottle] = useState(1);
  const [burnTime, setBurnTime] = useState(8);
  const [tour, setTour] = useState<boolean>(() => !localStorage.getItem(TOUR_KEY));
  const closeTour = () => {
    setTour(false);
    localStorage.setItem(TOUR_KEY, '1');
  };

  const geometry = useMemo(() => buildProfile(points), [points]);
  const P0Set = gas.P0 * throttle; // feed throttle scales the operating point
  const steadySolution = useMemo(
    () => geometry.ok
      ? solveEngine(geometry.profile, {
          P0: P0Set, T0: gas.Tc, gamma: gas.gamma, mw: gas.mw, Pa: gas.Pa,
        })
      : null,
    [geometry, gas, P0Set],
  );
  const solution = live?.solution ?? steadySolution;
  const plume = useMemo(
    () => geometry.ok && solution
      ? buildPlume(solution, Math.sqrt(geometry.profile.Ae / Math.PI))
      : null,
    [geometry, solution],
  );

  // Refs so the rAF loop reads current inputs even if edited mid-firing.
  const gasRef = useRef(gas); gasRef.current = gas;
  const geoRef = useRef(geometry); geoRef.current = geometry;
  const throttleRef = useRef(throttle); throttleRef.current = throttle;
  const fireRef = useRef<{
    tl: FiringTimeline; start: number; timer: number; lastTrace: number;
  } | null>(null);

  useEffect(() => () => {
    if (fireRef.current) window.clearInterval(fireRef.current.timer);
  }, []);

  const startFire = () => {
    if (fireRef.current || !geoRef.current.ok) return;
    const g = gasRef.current;
    // Realistic pacing: ramp scales with burn length, generous shutdown tail.
    const ramp = Math.min(3, Math.max(0.8, 0.18 * burnTime));
    const tl = simulateFiring(geoRef.current.profile, {
      T0: g.Tc, gamma: g.gamma, mw: g.mw, Pa: g.Pa,
      PcTarget: g.P0 * throttleRef.current,
    }, {
      igniteAt: 0.3, rampDuration: ramp,
      holdDuration: Math.max(0.5, burnTime - ramp),
      cutoffRamp: 0.15, tail: 1.0,
    });
    setTrace([]);
    fireRef.current = { tl, start: performance.now(), timer: 0, lastTrace: -Infinity };
    // setInterval, not rAF: rAF suspends in hidden tabs, which would hang the burn.
    const step = () => {
      const f = fireRef.current;
      if (!f) return;
      const t = (performance.now() - f.start) / 1000;
      if (t >= f.tl.duration) {
        window.clearInterval(f.timer);
        fireRef.current = null;
        setLive(null);
        return;
      }
      const i = Math.min(f.tl.Pc.length - 1, Math.round(t / f.tl.dt));
      const pc = f.tl.Pc[i];
      const geo = geoRef.current;
      if (geo.ok) {
        const g2 = gasRef.current;
        const s = solveEngine(geo.profile, {
          P0: Math.max(pc, 1), T0: g2.Tc, gamma: g2.gamma, mw: g2.mw, Pa: g2.Pa,
        });
        setLive({ pc, t, phase: phaseOf(f.tl, t), solution: s });
        if (t - f.lastTrace >= 0.1) {
          f.lastTrace = t;
          // Representative ~1% combustion roughness on the trace, like real stand data.
          const rough = 1 + 0.006 * (Math.sin(137 * t) + Math.sin(89 * t + 1.7));
          setTrace((prev) => [...prev.slice(-599), { t, F: s.thrust * rough }]);
        }
      }
    };
    fireRef.current.timer = window.setInterval(step, 50);
  };

  const stopFire = () => {
    if (fireRef.current) window.clearInterval(fireRef.current.timer);
    fireRef.current = null;
    setLive(null);
  };

  const showView = (next: 'design' | 'flowfield') => {
    if (next === view) return;
    if (next === 'flowfield') stopFire();
    setView(next);
  };

  const abortFire = () => {
    const f = fireRef.current;
    if (!f) return;
    const t = (performance.now() - f.start) / 1000;
    if (t < f.tl.events.cutoff) {
      f.start = performance.now() - f.tl.events.cutoff * 1000; // jump to cutoff
    }
  };

  return (
    <div className="workbench">
      <header className="workbench-head">
        <div className="wordmark">OPENRPL <span>/ ENGINE WORKBENCH</span></div>
        <div className="view-toggle">
          <button className={view === 'design' ? 'active' : ''}
            onClick={() => showView('design')}>DESIGN</button>
          <button className={view === 'flowfield' ? 'active' : ''}
            onClick={() => showView('flowfield')}>FLOWFIELD</button>
          <a href="/chatgpt">GENERATE</a>
        </div>
        <button className="ghost-btn" onClick={() => setTour(true)}>TUTORIAL</button>
      </header>
      <ControlPanel
        gas={gas} onChange={setGas} onPreset={setPoints}
        firing={live !== null} canFire={geometry.ok}
        onFire={startFire} onAbort={abortFire}
        throttle={throttle} onThrottle={setThrottle}
        burnTime={burnTime} onBurnTime={setBurnTime}
      />
      <div className="canvas-zone">
        <div className="canvas-wrap" data-tour="canvas">
          {view === 'design' ? (
            <>
              <GeometryCanvas
                points={points} onChange={setPoints}
                geometry={geometry} solution={solution} plume={plume}
                fire={live ? { t: live.t, phase: live.phase } : null}
              />
              {!geometry.ok && (
                <div className="geo-error"><div>INVALID GEOMETRY — {geometry.error}</div></div>
              )}
            </>
          ) : (
            <Flowfield2D geometry={geometry} gas={gas} throttle={throttle} />
          )}
        </div>
        <Charts geometry={geometry} solution={solution} trace={trace} firing={live !== null} />
      </div>
      <Telemetry solution={geometry.ok ? solution : null} firing={live !== null} />
      {tour && <Tutorial onClose={closeTour} />}
    </div>
  );
}
