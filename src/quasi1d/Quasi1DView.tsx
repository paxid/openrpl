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

interface LiveFire { pc: number; t: number; phase: string; solution: EngineSolution }

function phaseOf(tl: FiringTimeline, t: number): string {
  const e = tl.events;
  if (t < e.ignition) return 'PRESTAGE';
  if (t >= e.cutoff) return e.flameout !== null && t >= e.flameout ? 'COMPLETE' : 'SHUTDOWN';
  if (e.choked === null || t < e.choked) return 'IGNITION';
  if (e.steady === null || t < e.steady) return 'RAMP-UP';
  return 'MAINSTAGE';
}

/** Editable handles for a generated contour: key stations along the wall. */
function handlesFromPolyline(poly: { x: number; r: number }[]): ControlPoint[] {
  if (poly.length < 4) return [];
  let iT = 0;
  for (let i = 1; i < poly.length; i++) if (poly[i].r < poly[iT].r) iT = i;
  const xT = poly[iT].x, xE = poly[poly.length - 1].x;
  const at = (x: number): ControlPoint => {
    let i = 0;
    while (i < poly.length - 2 && poly[i + 1].x < x) i++;
    const a = poly[i], b = poly[i + 1];
    const t = Math.min(1, Math.max(0, (x - a.x) / (b.x - a.x || 1)));
    return { x, r: a.r + (b.r - a.r) * t };
  };
  const xs = [
    0, 0.45 * xT, 0.7 * xT, 0.86 * xT, 0.95 * xT, xT,
    xT + 0.04 * (xE - xT), xT + 0.15 * (xE - xT), xT + 0.35 * (xE - xT), xT + 0.6 * (xE - xT), xE,
  ];
  return xs.map((x, i) => (i === 5 ? { x: xT, r: poly[iT].r } : at(x)));
}

export function Quasi1DView(
  { c, patch, resolved }: { c: CaseSpec; patch(fn: (c: CaseSpec) => CaseSpec): void; resolved: ResolvedCase },
) {
  const [live, setLive] = useState<LiveFire | null>(null);
  const [trace, setTrace] = useState<{ t: number; F: number }[]>([]);
  const [burnTime, setBurnTime] = useState(8);
  const [plumeMoving, setPlumeMoving] = useState(true);
  const [replaced, setReplaced] = useState<Pick<CaseSpec, 'geometry' | 'sizing'> | null>(null);

  const geometry = resolved.geometry;
  const gas: GasState = {
    propellant: c.gas.propellant, gamma: c.gas.gamma, Tc: c.gas.Tc, mw: c.gas.mw,
    P0: c.operating.P0, Pa: c.operating.Pa,
  };
  const throttle = c.operating.throttle;

  // Handles in the resolved (sized) coordinates, so they sit on the drawn wall.
  const points = useMemo<ControlPoint[]>(() => {
    if (c.geometry.family === 'custom' && c.geometry.customPoints?.length) {
      const pts = c.geometry.customPoints;
      const s = resolved.throatRadius / Math.min(...pts.map((p) => p.r));
      const x0 = pts[0].x;
      return pts.map((p) => ({ x: (p.x - x0) * s, r: p.r * s }));
    }
    return handlesFromPolyline(resolved.polyline);
  }, [c.geometry.family, c.geometry.customPoints, resolved.throatRadius, resolved.polyline]);

  const setGas = (g: GasState) => patch((x) => ({
    ...x,
    gas: { propellant: g.propellant, gamma: g.gamma, Tc: g.Tc, mw: g.mw },
    operating: { ...x.operating, P0: g.P0, Pa: g.Pa },
  }));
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
      T0: g.Tc, gamma: g.gamma, mw: g.mw, Pa: g.Pa, PcTarget: g.P0 * throttleRef.current,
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
        const s = solveEngine(geo.profile, { P0: Math.max(pc, 1), T0: g2.Tc, gamma: g2.gamma, mw: g2.mw, Pa: g2.Pa });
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
