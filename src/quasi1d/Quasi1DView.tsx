import { flowT0 } from '../physics/combustion';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { ControlPoint } from '../physics/geometry';
import { solveEngine, type EngineSolution } from '../physics/engine';
import { simulateFiring, type FiringTimeline } from '../physics/transient';
import { buildPlume } from '../physics/plume';
import { ControlPanel, type GasState } from '../ui/ControlPanel';
import { GeometryCanvas } from '../ui/GeometryCanvas';
import { Telemetry } from '../ui/Telemetry';
import { Charts } from '../ui/Charts';
import { Icon } from '../ui/Icon';
import type { CaseSpec, ResolvedCase } from '../studio/case';
import './quasi1d.css';
import { caseWithCustomPoints } from '../studio/useCase';
import { wallPointsOf } from '../studio/wallPoints';

interface LiveFire { pc: number; t: number; phase: string; solution: EngineSolution }

function phaseOf(tl: FiringTimeline, t: number): string {
  const e = tl.events;
  if (t < e.ignition) return 'PRESTAGE';
  if (t >= e.cutoff) return e.flameout !== null && t >= e.flameout ? 'COMPLETE' : 'SHUTDOWN';
  if (e.choked === null || t < e.choked) return 'IGNITION';
  if (e.steady === null || t < e.steady) return 'RAMP-UP';
  return 'MAINSTAGE';
}

export function Quasi1DView(
  { c, patch, resolved, onOpenInStudio }:
  { c: CaseSpec; patch(fn: (c: CaseSpec) => CaseSpec): void; resolved: ResolvedCase; onOpenInStudio(): void },
) {
  const [live, setLive] = useState<LiveFire | null>(null);
  const [trace, setTrace] = useState<{ t: number; F: number }[]>([]);
  const [burnTime, setBurnTime] = useState(8);
  const [plumeMoving, setPlumeMoving] = useState(true);
  const [replaced, setReplaced] = useState<Pick<CaseSpec, 'geometry' | 'sizing'> | null>(null);

  const geometry = resolved.geometry;
  const gas: GasState = {
    ...c.gas,
    P0: c.operating.P0, Pa: c.operating.Pa,
  };
  const throttle = c.operating.throttle;

  const points = useMemo<ControlPoint[]>(() => wallPointsOf(c.geometry, resolved), [c.geometry, resolved]);

  const setGas = ({ P0, Pa, ...gas }: GasState) => patch((x) => ({ ...x, gas, operating: { ...x.operating, P0, Pa } }));
  const setPoints = (pts: ControlPoint[]) => {
    setReplaced(null);
    patch((x) => caseWithCustomPoints(x, pts));
  };
  const pickShape = (pts: ControlPoint[]) => {
    // trying several shapes in a row still undoes to the wall they replaced
    setReplaced((was) => was ?? { geometry: c.geometry, sizing: c.sizing });
    patch((x) => caseWithCustomPoints(x, pts));
  };
  const undoShape = () => {
    if (replaced) patch((x) => ({ ...x, ...replaced }));
    setReplaced(null);
  };

  const steady = resolved.oneD;
  const solution = live?.solution ?? steady;
  const plume = useMemo(
    () => (geometry.ok && solution ? buildPlume(solution, Math.sqrt(geometry.profile.Ae / Math.PI)) : null),
    [geometry, solution],
  );

  const gasRef = useRef(gas); gasRef.current = gas;
  const geoRef = useRef(geometry); geoRef.current = geometry;
  const throttleRef = useRef(throttle); throttleRef.current = throttle;
  const fireRef = useRef<{ tl: FiringTimeline; start: number; timer: number; lastTrace: number } | null>(null);
  useEffect(() => () => { if (fireRef.current) window.clearInterval(fireRef.current.timer); }, []);

  const startFire = () => {
    if (fireRef.current || !geoRef.current.ok) return;
    const g = gasRef.current;
    const ramp = Math.min(3, Math.max(0.8, 0.18 * burnTime));
    const tl = simulateFiring(geoRef.current.profile, {
      T0: flowT0(g), gamma: g.gamma, mw: g.mw, Pa: g.Pa, PcTarget: g.P0 * throttleRef.current,
    }, { igniteAt: 0.3, rampDuration: ramp, holdDuration: Math.max(0.5, burnTime - ramp), cutoffRamp: 0.15, tail: 1.0 });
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
      const pc = f.tl.Pc[Math.min(f.tl.Pc.length - 1, Math.round(t / f.tl.dt))];
      const geo = geoRef.current;
      if (geo.ok) {
        const g2 = gasRef.current;
        const s = solveEngine(geo.profile, { P0: Math.max(pc, 1), T0: flowT0(g2), gamma: g2.gamma, mw: g2.mw, Pa: g2.Pa });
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
  const abortFire = () => {
    const f = fireRef.current;
    if (!f) return;
    const t = (performance.now() - f.start) / 1000;
    if (t < f.tl.events.cutoff) f.start = performance.now() - f.tl.events.cutoff * 1000;
  };

  return (
    <div className="quasi1d">
      <ControlPanel
        gas={gas} onChange={setGas} onPreset={pickShape} onUndoPreset={replaced ? undoShape : undefined}
        firing={live !== null} canFire={geometry.ok}
        onFire={startFire} onAbort={abortFire}
        onOpenInStudio={onOpenInStudio}
        throttle={throttle} onThrottle={(v) => patch((x) => ({ ...x, operating: { ...x.operating, throttle: v } }))}
        burnTime={burnTime} onBurnTime={setBurnTime}
      />
      <div className="q1d-main">
        <div className={`q1d-window${plumeMoving ? '' : ' still'}`} data-tour="canvas">
          <GeometryCanvas
            points={points} onChange={setPoints}
            geometry={geometry} solution={solution} plume={plume}
            fire={live ? { t: live.t, phase: live.phase } : null}
          />
          {c.geometry.family !== 'custom' && !live && geometry.ok && (
            <p className="q1d-note">{c.geometry.family === 'bell' ? 'Rao bell' : 'Conical'} contour from Studio. Drag a point to turn it into your own spline.</p>
          )}
          <button className="chip icon-only plume-pause" onClick={() => setPlumeMoving((m) => !m)}
            aria-label={plumeMoving ? 'Pause plume motion' : 'Resume plume motion'} title={plumeMoving ? 'Pause plume motion' : 'Resume plume motion'}>
            <Icon name={plumeMoving ? 'pause' : 'play'} /></button>
          {!geometry.ok && <div className="geo-error" role="alert">Invalid geometry: {geometry.error} Drag the points back, or pick a starting shape.</div>}
        </div>
        <Charts geometry={geometry} solution={solution} trace={trace} firing={live !== null} />
      </div>
      <Telemetry solution={geometry.ok ? solution : null} firing={live !== null} />
    </div>
  );
}
