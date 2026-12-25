import { useEffect, useMemo, useRef, useState } from 'react';
import { combustionTable, TYPICAL_EFFICIENCY } from './physics/combustion';
import { PROPELLANTS } from './physics/propellants';
import {
  ATMOSPHERES, PRESSURE_STEPS, SEARCH_POINTS, SHAPES, optimize,
  type Candidate, type Goal, type RunConfig, missionGas,
} from './physics/synthesis';
import { fmtForce, fmtNum, fmtPressure } from './ui/format';
import { MACH_SCALE_MAX, sectionColor } from './ui/colormap';
import { useSize } from './ui/useSize';
import { AppHeader } from './ui/AppHeader';
import { Num, Seg } from './studio/ui';
import './quasi1d/quasi1d.css'; // strip charts and headline readings
import './generator.css';

const GENERATED_KEY = 'openrpl-generated-candidate';
const GOAL_COPY: Record<Goal, string> = {
  efficiency: 'Maximize modeled specific impulse and expansion quality.',
  balanced: 'Trade efficiency against pressure, length and packaging.',
  compact: 'Minimize envelope and exit diameter while preserving performance.',
};

/** Section through the candidate at true proportions, coloured by the solved Mach number. */
function Contour({ candidate }: { candidate: Candidate }) {
  const { ref, w, h } = useSize<HTMLDivElement>(200, 120);
  const { profile, solution } = candidate;
  const n = profile.n, minX = profile.x[0], span = profile.x[n - 1] - minX;
  const maxR = profile.r.reduce((a, b) => Math.max(a, b), 0);
  const k = Math.min((w - 48) / span, (h / 2 - 36) / maxR);
  const x0 = (w - span * k) / 2, cy = h / 2;
  const x = (v: number) => x0 + (v - minX) * k;
  const wall = (s: 1 | -1) => Array.from(profile.x, (v, i) => `${x(v).toFixed(1)},${(cy - s * profile.r[i] * k).toFixed(1)}`);
  return (
    <div className="contour" ref={ref}>
      <svg width={w} height={h} role="img" aria-label={`${candidate.name} in section, coloured by Mach number up to ${fmtNum(solution.Me, 2)} at the exit`}>
        <defs>
          <linearGradient id="candidate-flow" gradientUnits="userSpaceOnUse" x1={x(minX)} x2={x(minX + span)} y1="0" y2="0">
            {Array.from({ length: 25 }, (_, q) => (
              <stop key={q} offset={`${(q / 24) * 100}%`} stopColor={sectionColor(solution.M[Math.round((q / 24) * (n - 1))] / MACH_SCALE_MAX)} />
            ))}
          </linearGradient>
        </defs>
        <polygon points={[...wall(1), ...wall(-1).reverse()].join(' ')} fill="url(#candidate-flow)" />
        <line x1="20" x2={w - 20} y1={cy} y2={cy} className="axisline" />
        <polyline points={wall(1).join(' ')} className="wall" />
        <polyline points={wall(-1).join(' ')} className="wall" />
        <text x={x(minX)} y="22">Chamber</text>
        <text x={x(minX + span)} y="22" textAnchor="end">Exit, Mach {fmtNum(solution.Me, 2)}</text>
        <text x={x(profile.xThroat)} y={h - 12} textAnchor="middle">Throat</text>
      </svg>
    </div>
  );
}

function StationChart({
  values, throat, label, color, format,
}: {
  values: Float64Array; throat: number; label: string; color: string; format(value: number): string;
}) {
  const { ref, w, h } = useSize<HTMLDivElement>(120, 60);
  const [hover, setHover] = useState<number | null>(null);
  const pad = 10, axis = 14, n = values.length;
  let min = Infinity, max = -Infinity;
  for (const value of values) { min = Math.min(min, value); max = Math.max(max, value); }
  if (!(max > min)) max = min + 1;
  const X = (i: number) => pad + (i / Math.max(1, n - 1)) * (w - 2 * pad);
  const base = h - pad - axis;
  const Y = (v: number) => base - ((v - min) / (max - min)) * (base - pad);
  const marks = [[0, 'Injector', 'start'], [throat, 'Throat', 'middle'], [n - 1, 'Exit', 'end']] as const;
  const path = Array.from(values, (v, i) => `${i ? 'L' : 'M'}${X(i).toFixed(1)},${Y(v).toFixed(1)}`).join(' ');
  return (
    <div className="strip">
      <div className="strip-head"><span>{label}</span><strong>{hover === null ? `max ${format(max)}` : format(values[hover])}</strong></div>
      <div className="strip-plot" ref={ref}>
        <svg width={w} height={h} role="img" aria-label={`${label} from injector to exit, maximum ${format(max)}`}
          onPointerMove={(e) => {
            const r = e.currentTarget.getBoundingClientRect();
            setHover(Math.max(0, Math.min(n - 1, Math.round(((e.clientX - r.left - pad) / (w - 2 * pad)) * (n - 1)))));
          }}
          onPointerLeave={() => setHover(null)}>
          <line x1={pad} x2={w - pad} y1={base} y2={base} stroke="var(--edge)" />
          {marks.map(([i, name, anchor]) => (
            <g key={name}>
              <line x1={X(i)} x2={X(i)} y1={pad} y2={base} stroke="var(--edge)" strokeDasharray="3 3" />
              <text x={X(i)} y={h - 4} className="axis" textAnchor={anchor}>{name}</text>
            </g>
          ))}
          <path d={`${path} L${X(n - 1).toFixed(1)},${base} L${X(0).toFixed(1)},${base} Z`} fill={color} opacity="0.12" />
          <path d={path} fill="none" stroke={color} strokeWidth="2" strokeLinejoin="round" />
          {hover !== null && <line x1={X(hover)} x2={X(hover)} y1={pad} y2={base} stroke="var(--ink)" strokeOpacity="0.5" />}
          {hover !== null && <circle cx={X(hover)} cy={Y(values[hover])} r="4.5" fill={color} stroke="var(--field)" strokeWidth="2" />}
        </svg>
      </div>
    </div>
  );
}

function exitAssessment(candidate: Candidate): string {
  if (candidate.solution.Pa === 0) return 'Vacuum, so there is no ambient pressure to match';
  const ratio = candidate.solution.Pe / candidate.solution.Pa;
  if (ratio > 1.08) return `Underexpanded, Pe/Pa\u00a0${ratio.toFixed(2)}`;
  if (ratio < 0.92) return `Overexpanded, Pe/Pa\u00a0${ratio.toFixed(2)}`;
  return `Near matched, Pe/Pa\u00a0${ratio.toFixed(2)}`;
}

export default function Generator() {
  useEffect(() => { document.title = 'Synthesis | OpenRPL'; }, []);
  const [goal, setGoal] = useState<Goal>('balanced');
  const [propellant, setPropellant] = useState('lox-rp1');
  const [of, setOf] = useState(combustionTable('lox-rp1')?.ofDefault);
  const [efficiency, setEfficiency] = useState(TYPICAL_EFFICIENCY);
  const pickPropellant = (id: string) => {
    const t = combustionTable(id);
    setPropellant(id);
    setOf(t?.ofDefault);
    setEfficiency(t ? TYPICAL_EFFICIENCY : 1);
  };
  const [atmosphere, setAtmosphere] = useState('Sea level');
  const [targetThrustKn, setTargetThrustKn] = useState(25);
  const [maxPressureMpa, setMaxPressureMpa] = useState(8);
  const [maxThroatMm, setMaxThroatMm] = useState(90);
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [run, setRun] = useState<RunConfig>({
    id: 1, goal: 'balanced', propellant, of, efficiency, atmosphere: 'Sea level',
    targetThrustKn: 25, maxPressureMpa: 8, maxThroatMm: 90,
  });
  const atmosphereInfo = ATMOSPHERES.find((item) => item.name === run.atmosphere) ?? ATMOSPHERES[0];
  const results = useMemo(() => optimize(run, atmosphereInfo.pressure), [run, atmosphereInfo.pressure]);
  const selected = results[selectedIndex] ?? results[0];
  const selectedPropellant = PROPELLANTS.find((item) => item.id === run.propellant) ?? PROPELLANTS[0];

  const submit = () => {
    setSelectedIndex(0);
    setRun((current) => ({
      id: current.id + 1, goal, propellant, of, efficiency, atmosphere,
      targetThrustKn, maxPressureMpa, maxThroatMm,
    }));
  };

  const openInWorkbench = (view: 'quasi1d' | 'studio') => {
    if (!selected) return;
    const scaledPoints = selected.points.map((point) => ({
      x: point.x * selected.scale,
      r: point.r * selected.scale,
    }));
    localStorage.setItem(GENERATED_KEY, JSON.stringify({
      points: scaledPoints,
      gas: {
        ...missionGas(run, selected.pressure),
        P0: selected.pressure,
        Pa: atmosphereInfo.pressure,
      },
    }));
    window.location.assign(`/?view=${view}&generated=1`);
  };

  // on a stacked layout the candidate sits below the list, so bring it into view
  const mainRef = useRef<HTMLElement>(null);
  const pick = (index: number) => {
    setSelectedIndex(index);
    if (matchMedia('(max-width: 1000px)').matches) mainRef.current?.scrollIntoView({ block: 'start' });
  };

  const edited = goal !== run.goal || propellant !== run.propellant || of !== run.of || efficiency !== run.efficiency || atmosphere !== run.atmosphere
    || targetThrustKn !== run.targetThrustKn || maxPressureMpa !== run.maxPressureMpa || maxThroatMm !== run.maxThroatMm;
  const table = combustionTable(propellant);
  const gas = missionGas({ propellant, of, efficiency }, maxPressureMpa * 1e6);
  const s = selected?.solution;
  const regime = s?.regime.replaceAll('-', ' ');

  return (
    <div className="app">
      <AppHeader current="synthesis"><span className="spacer" /></AppHeader>
      <main className="app-body synth" id="workspace" tabIndex={-1}>
        <aside className="setup" aria-label="Mission">
          <div className="setup-scroll"><div className="setup-pad">
            <h1 className="synth-title">Find a nozzle for the mission</h1>
            <p className="note">Set the limits and search. Every candidate is solved with the full quasi-1D off-design model, and any of them opens in Quasi-1D or Studio.</p>

            <h2 className="subhead">Objective</h2>
            <Seg<Goal> full value={goal} label="Objective" onChange={setGoal}
              options={[{ v: 'efficiency', label: 'Efficiency' }, { v: 'balanced', label: 'Balanced' }, { v: 'compact', label: 'Compact' }]} />
            <p className="note">{GOAL_COPY[goal]}</p>

            <h2 className="subhead">Engine</h2>
            <div className="row">
              <label className="lbl" htmlFor="propellant">Propellant</label>
              <select id="propellant" value={propellant} onChange={(event) => pickPropellant(event.target.value)}>
                {PROPELLANTS.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
              </select>
            </div>
            {table && of !== undefined && (
              <Num label="Mixture ratio" value={of} min={table.ofMin} max={table.ofMax} step={0.1} onCommit={setOf}
                tip="Oxidiser mass burned per unit of fuel mass. Gas properties come from NASA CEA at this ratio and each chamber pressure searched." />
            )}
            <Num label="Efficiency" unit="%" scale={100} value={efficiency} min={0.5} max={1} step={1} onCommit={setEfficiency}
              tip="Share of the ideal exhaust speed the engine delivers. Real engines manage roughly 91 to 98 %." />
            <p className="note">γ {fmtNum(gas.gamma, 2)}, Tc {fmtNum(gas.Tc, 0)} K, molecular weight {fmtNum(gas.mw, 1)}{table ? ' at the pressure ceiling' : ''}</p>
            <div className="row">
              <label className="lbl" htmlFor="atmosphere">Environment</label>
              <select id="atmosphere" value={atmosphere} onChange={(event) => setAtmosphere(event.target.value)}>
                {ATMOSPHERES.map((item) => <option key={item.name} value={item.name}>{item.name}</option>)}
              </select>
            </div>
            <p className="note">Ambient pressure {ATMOSPHERES.find((item) => item.name === atmosphere)?.note}</p>

            <h2 className="subhead">Limits</h2>
            <Num label="Target thrust" unit="kN" value={targetThrustKn} min={0.1} max={1000} step={1} onCommit={setTargetThrustKn} />
            <Num label="Pressure ceiling" unit="MPa" value={maxPressureMpa} min={0.2} max={30} step={0.1} onCommit={setMaxPressureMpa} />
            <Num label="Largest throat ⌀" unit="mm" value={maxThroatMm} min={5} max={500} step={1} onCommit={setMaxThroatMm} />
          </div></div>
          <div className="setup-foot">
            <button className="btn primary" onClick={submit}>Search designs</button>
            <p className="note" role="status">{edited
              ? 'The mission changed. Search again to update the candidates.'
              : `${SEARCH_POINTS} solves: ${SHAPES.length} contour families at ${PRESSURE_STEPS} chamber pressures, across all 6 flow regimes.`}</p>
          </div>
        </aside>

        <section className="synth-main" ref={mainRef} aria-label="Selected candidate">
          {selected && s ? (
            <div>
              <div className="cand-head">
                <div>
                  <h2>{selected.name}</h2>
                  <p>Rank {selectedIndex + 1} in search {run.id}. {selectedPropellant.name}, {run.atmosphere.toLowerCase()}, {regime}.</p>
                </div>
                <div className="cand-actions">
                  <button className="btn" onClick={() => openInWorkbench('quasi1d')}>Open in Quasi-1D</button>
                  <button className="btn primary" onClick={() => openInWorkbench('studio')}>Run in Studio</button>
                </div>
              </div>

              <Contour candidate={selected} />

              <div className="cand-numbers">
                <div className="headline"><span>Thrust</span><strong>{fmtForce(s.thrust)}</strong></div>
                <div className="headline"><span>Specific impulse</span><strong>{fmtNum(s.isp, 1)} s</strong></div>
                <div className="headline"><span>Mission fit</span><strong>{selected.fit}</strong></div>
              </div>

              <div className="cand-tables">
                <div><h3 className="subhead">Flow</h3><div className="kv">
                  <span className="k">Flow state</span><span className="v">{regime}</span>
                  <span className="k">Exit match</span><span className="v">{exitAssessment(selected)}</span>
                  <span className="k">Separation</span><span className={`v ${s.separationWarning ? 'bad' : 'good'}`}>{s.separationWarning ? 'Likely' : 'Clear'}</span>
                  <span className="k">Mass flow</span><span className="v">{fmtNum(s.mdot, 2)} kg/s</span>
                  <span className="k">Exit Mach</span><span className="v">{fmtNum(s.Me, 2)}</span>
                  <span className="k">Exit velocity</span><span className="v">{fmtNum(s.Ve, 0)} m/s</span>
                  <span className="k">Exit pressure</span><span className="v">{fmtPressure(s.Pe)}</span>
                </div></div>
                <div><h3 className="subhead">Engine</h3><div className="kv">
                  <span className="k">Chamber pressure</span><span className="v">{fmtPressure(selected.pressure)}</span>
                  <span className="k">Characteristic velocity</span><span className="v">{fmtNum(s.cstar, 0)} m/s</span>
                  <span className="k">Thrust coefficient</span><span className="v">{fmtNum(s.cf, 3)}</span>
                  <span className="k">Expansion ratio ε</span><span className="v">{fmtNum(s.epsilon, 1)}</span>
                  <span className="k">Throat ⌀</span><span className="v">{fmtNum(selected.throatDiameter, 1)} mm</span>
                  <span className="k">Exit ⌀</span><span className="v">{fmtNum(selected.exitDiameter, 0)} mm</span>
                  <span className="k">Concept length</span><span className="v">{fmtNum(selected.length * 1000, 0)} mm</span>
                </div></div>
                <div><h3 className="subhead">Where the thrust comes from</h3><div className="kv">
                  <span className="k">Momentum</span><span className="v">{fmtForce(selected.momentumThrust)}</span>
                  <span className="k">Exit pressure</span><span className="v">{fmtForce(selected.pressureThrust)}</span>
                </div>
                <p className="note">The search picked ε {fmtNum(s.epsilon, 1)} at {fmtPressure(selected.pressure)}, then scaled the throat to {fmtNum(selected.throatDiameter, 1)} mm to hit the thrust. Scaling keeps the shape, so the Mach, pressure and temperature along the engine stay the same.</p></div>
              </div>

              <div className="cand-strips">
                <StationChart values={s.M} throat={selected.profile.throatIndex} label="Mach number" color="var(--s2)" format={(value) => value.toFixed(2)} />
                <StationChart values={s.P} throat={selected.profile.throatIndex} label="Static pressure" color="var(--s1)" format={fmtPressure} />
              </div>
            </div>
          ) : (
            <div className="synth-empty">
              <h2>No stable candidate fits these limits</h2>
              <p>Raise the pressure ceiling or the largest throat, then search again.</p>
            </div>
          )}

          <div className="models">
            <h2>How far to trust each model</h2>
            <div className="models-grid">
              <div><h3>Quasi-1D, used by this search</h3><p>All six operating regimes, choking, normal shocks, separation warnings, pressure thrust and station distributions. {SEARCH_POINTS} solves for each search.</p></div>
              <div><h3>Axisymmetric Euler, in Studio</h3><p>A finite-volume half-plane revolved around the centreline, which replaces millions of redundant 3D cells with 12k to 51k.</p></div>
              <div><h3>Navier–Stokes-lite, optional in Studio</h3><p>Adds effective momentum and thermal diffusion (ν and Pr) with no-slip walls. Approximate, and labelled that way.</p></div>
            </div>
            <p className="note">Educational preliminary-design estimates only. Real hardware needs reacting chemistry, heat transfer, structural, combustion-stability and qualified safety analysis.</p>
          </div>
        </section>

        <aside className="results" aria-label="Ranked candidates">
          <h2 className="subhead">Ranked candidates</h2>
          <p className="note">The best operating point for each contour family, ordered by the objective. Fit scores the throat limit, exit match and flow state on their own, so its order can differ.</p>
          {results.length === 0 && <p className="note">Nothing to rank yet.</p>}
          <ol className="ranked">
            {results.map((candidate, index) => (
              <li key={`${candidate.name}-${candidate.pressure}`}>
                <button aria-pressed={index === selectedIndex} onClick={() => pick(index)}>
                  <span className="ranked-name"><b>{index + 1}</b> {candidate.name}</span>
                  <span className="ranked-fit" aria-hidden="true"><i style={{ width: `${Math.max(0, Math.min(100, candidate.fit))}%` }} /></span>
                  <span className="ranked-meta"><span>Fit {candidate.fit}</span><span>{fmtNum(candidate.solution.isp, 1)} s</span><span>{fmtPressure(candidate.pressure)}</span></span>
                </button>
              </li>
            ))}
          </ol>
        </aside>
      </main>
    </div>
  );
}
