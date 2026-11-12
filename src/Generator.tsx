import { useMemo, useState } from 'react';
import { PROPELLANTS } from './physics/propellants';
import {
  ATMOSPHERES, PRESSURE_STEPS, SEARCH_POINTS, SHAPES, optimize,
  type Candidate, type Goal, type RunConfig,
} from './physics/synthesis';
import { fmtForce, fmtNum, fmtPressure } from './ui/format';
import './generator.css';

const GENERATED_KEY = 'openrpl-generated-candidate';
const GOAL_COPY: Record<Goal, string> = {
  efficiency: 'Maximize modeled specific impulse and expansion quality.',
  balanced: 'Trade efficiency against pressure, length, and packaging.',
  compact: 'Minimize envelope and exit diameter while preserving performance.',
};

function Contour({ candidate }: { candidate: Candidate }) {
  const points = candidate.points;
  const minX = points[0].x;
  const maxX = points[points.length - 1].x;
  const maxR = Math.max(...points.map((point) => point.r));
  const x = (value: number) => 38 + ((value - minX) / (maxX - minX)) * 604;
  const y = (value: number) => 120 - (value / maxR) * 88;
  const top = points.map((point) => `${x(point.x)},${y(point.r)}`).join(' ');
  const bottom = [...points].reverse().map((point) => `${x(point.x)},${240 - y(point.r)}`).join(' ');
  return (
    <svg className="generator-contour" viewBox="0 0 680 240" role="img" aria-label={`${candidate.name} contour`}>
      <defs>
        <linearGradient id="candidate-flow" x1="0" x2="1">
          <stop offset="0" stopColor="#10092d" />
          <stop offset="42%" stopColor="#57106e" />
          <stop offset="66%" stopColor="#bc3754" />
          <stop offset="86%" stopColor="#f98c0a" />
          <stop offset="100%" stopColor="#fcffa4" />
        </linearGradient>
      </defs>
      <line x1="20" y1="120" x2="660" y2="120" stroke="#465372" strokeDasharray="18 7 3 7" />
      <polygon points={`${top} ${bottom}`} fill="url(#candidate-flow)" opacity="0.85" />
      <polyline points={top} fill="none" stroke="#dce3f5" strokeWidth="2" />
      <polyline points={bottom} fill="none" stroke="#dce3f5" strokeWidth="2" />
      <text x="40" y="27">CHAMBER</text><text x="315" y="27">THROAT</text><text x="590" y="27">EXIT</text>
    </svg>
  );
}

function StationChart({
  values, label, color, format,
}: {
  values: Float64Array; label: string; color: string; format(value: number): string;
}) {
  const width = 420, height = 112, pad = 10;
  let min = Infinity, max = -Infinity;
  for (const value of values) { min = Math.min(min, value); max = Math.max(max, value); }
  if (!(max > min)) max = min + 1;
  const path = Array.from(values, (value, index) => {
    const x = pad + index / Math.max(1, values.length - 1) * (width - 2 * pad);
    const y = height - pad - (value - min) / (max - min) * (height - 2 * pad);
    return `${index ? 'L' : 'M'}${x.toFixed(1)},${y.toFixed(1)}`;
  }).join(' ');
  return (
    <div className="station-card">
      <div><span>{label}</span><strong>{format(max)}</strong></div>
      <svg viewBox={`0 0 ${width} ${height}`}><path d={path} fill="none" stroke={color} strokeWidth="2" /></svg>
    </div>
  );
}

function exitAssessment(candidate: Candidate): string {
  if (candidate.solution.Pa === 0) return 'Vacuum expansion — no ambient matching target';
  const ratio = candidate.solution.Pe / candidate.solution.Pa;
  if (ratio > 1.08) return `Underexpanded · Pe/Pa ${ratio.toFixed(2)}`;
  if (ratio < 0.92) return `Overexpanded · Pe/Pa ${ratio.toFixed(2)}`;
  return `Near matched · Pe/Pa ${ratio.toFixed(2)}`;
}

export default function Generator() {
  const [goal, setGoal] = useState<Goal>('balanced');
  const [propellant, setPropellant] = useState('lox-rp1');
  const [atmosphere, setAtmosphere] = useState('Sea level');
  const [targetThrustKn, setTargetThrustKn] = useState(25);
  const [maxPressureMpa, setMaxPressureMpa] = useState(8);
  const [maxThroatMm, setMaxThroatMm] = useState(90);
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [run, setRun] = useState<RunConfig>({
    id: 1, goal: 'balanced', propellant: 'lox-rp1', atmosphere: 'Sea level',
    targetThrustKn: 25, maxPressureMpa: 8, maxThroatMm: 90,
  });
  const atmosphereInfo = ATMOSPHERES.find((item) => item.name === run.atmosphere) ?? ATMOSPHERES[0];
  const results = useMemo(() => optimize(run, atmosphereInfo.pressure), [run, atmosphereInfo.pressure]);
  const selected = results[selectedIndex] ?? results[0];
  const selectedPropellant = PROPELLANTS.find((item) => item.id === run.propellant) ?? PROPELLANTS[0];

  const submit = () => {
    setSelectedIndex(0);
    setRun((current) => ({
      id: current.id + 1, goal, propellant, atmosphere,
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
        propellant: selectedPropellant.id,
        gamma: selectedPropellant.gamma,
        Tc: selectedPropellant.Tc,
        mw: selectedPropellant.mw,
        P0: selected.pressure,
        Pa: atmosphereInfo.pressure,
      },
    }));
    window.location.assign(`/?view=${view}&generated=1`);
  };

  return (
    <main className="generator-page">
      <header className="generator-header">
        <a className="generator-brand" href="/">OPENRPL <span>/ SYNTHESIS LAB</span></a>
        <nav className="generator-nav" aria-label="Workbench views">
          <a href="/?view=studio">STUDIO</a><a href="/?view=quasi1d">QUASI-1D</a><a className="active" href="/generate">SYNTHESIS</a>
        </nav>
        <div className="generator-status"><i /> SOLVER STACK READY</div>
      </header>

      <section className="generator-hero">
        <div>
          <div className="generator-eyebrow">MISSION-DRIVEN PROPULSION SYNTHESIS</div>
          <h1>From requirements<br /><span>to a simulated candidate.</span></h1>
          <p>Search geometry and pressure space with the complete quasi-1D off-design solver, then launch the selected result directly into transient Design or axisymmetric CFD.</p>
        </div>
        <div className="hero-ledger">
          <div><strong>{SHAPES.length}</strong><span>CONTOUR FAMILIES</span></div>
          <div><strong>{SEARCH_POINTS}</strong><span>OPERATING POINTS</span></div>
          <div><strong>6</strong><span>FLOW REGIMES</span></div>
        </div>
      </section>

      <div className="generator-grid">
        <section className="generator-panel generator-inputs">
          <div className="generator-section-title"><span>01</span> Mission envelope</div>
          <label>Optimization objective</label>
          <div className="goal-grid">
            {(['efficiency', 'balanced', 'compact'] as Goal[]).map((item) => (
              <button key={item} className={goal === item ? 'active' : ''} onClick={() => setGoal(item)}>{item}</button>
            ))}
          </div>
          <p className="field-help">{GOAL_COPY[goal]}</p>

          <label htmlFor="propellant">Thermochemical preset</label>
          <select id="propellant" value={propellant} onChange={(event) => setPropellant(event.target.value)}>
            {PROPELLANTS.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
          </select>
          <div className="gas-strip">
            <span>γ {fmtNum(PROPELLANTS.find((item) => item.id === propellant)?.gamma ?? 0, 2)}</span>
            <span>Tc {fmtNum(PROPELLANTS.find((item) => item.id === propellant)?.Tc ?? 0, 0)} K</span>
            <span>Mw {fmtNum(PROPELLANTS.find((item) => item.id === propellant)?.mw ?? 0, 1)}</span>
          </div>

          <label htmlFor="atmosphere">Design environment</label>
          <select id="atmosphere" value={atmosphere} onChange={(event) => setAtmosphere(event.target.value)}>
            {ATMOSPHERES.map((item) => <option key={item.name} value={item.name}>{item.name} · {item.note}</option>)}
          </select>

          <div className="generator-fields">
            <label>Target thrust <span>kN</span><input type="number" min="0.1" max="1000" value={targetThrustKn} onChange={(event) => setTargetThrustKn(Number(event.target.value))} /></label>
            <label>Pressure ceiling <span>MPa</span><input type="number" min="0.2" max="30" step="0.1" value={maxPressureMpa} onChange={(event) => setMaxPressureMpa(Number(event.target.value))} /></label>
            <label>Max throat Ø <span>mm</span><input type="number" min="5" max="500" value={maxThroatMm} onChange={(event) => setMaxThroatMm(Number(event.target.value))} /></label>
          </div>

          <button className="generate-button" onClick={submit}>RUN DESIGN SEARCH <span>↗</span></button>
          <div className="search-footprint"><span /> FULL OFF-DESIGN SOLVE · {PRESSURE_STEPS} PRESSURES × {SHAPES.length} CONTOURS</div>
        </section>

        <section className="generator-panel generator-result">
          <div className="generator-section-title"><span>02</span> Candidate dossier</div>
          {selected ? (
            <div className="dossier" key={`${run.id}-${selectedIndex}`}>
              <div className="result-heading">
                <div>
                  <div className="result-kicker">RANK {String(selectedIndex + 1).padStart(2, '0')} · SEARCH {String(run.id).padStart(2, '0')}</div>
                  <h2>{selected.name}</h2>
                  <p>{selectedPropellant.name} · {run.atmosphere} · {selected.solution.regime.replaceAll('-', ' ')}</p>
                </div>
                <div className="result-score"><strong>{selected.fit}</strong><span>MISSION FIT</span></div>
              </div>

              <Contour candidate={selected} />

              <div className="result-actions">
                <button onClick={() => openInWorkbench('quasi1d')}>OPEN IN QUASI-1D</button>
                <button className="primary" onClick={() => openInWorkbench('studio')}>VALIDATE IN FLOWFIELD STUDIO →</button>
              </div>

              <div className="solution-status">
                <div><span>FLOW STATE</span><strong>{selected.solution.regime.replaceAll('-', ' ')}</strong></div>
                <div><span>EXIT MATCH</span><strong>{exitAssessment(selected)}</strong></div>
                <div className={selected.solution.separationWarning ? 'bad' : 'good'}><span>SEPARATION</span><strong>{selected.solution.separationWarning ? 'LIKELY' : 'CLEAR'}</strong></div>
              </div>

              <div className="metric-grid expanded">
                <div><span>THRUST</span><strong>{fmtForce(selected.solution.thrust)}</strong></div>
                <div><span>SPECIFIC IMPULSE</span><strong>{fmtNum(selected.solution.isp, 1)} s</strong></div>
                <div><span>MASS FLOW</span><strong>{fmtNum(selected.solution.mdot, 2)} kg/s</strong></div>
                <div><span>CHAMBER PRESSURE</span><strong>{fmtPressure(selected.pressure)}</strong></div>
                <div><span>CHARACTERISTIC VELOCITY</span><strong>{fmtNum(selected.solution.cstar, 0)} m/s</strong></div>
                <div><span>THRUST COEFFICIENT</span><strong>{fmtNum(selected.solution.cf, 3)}</strong></div>
                <div><span>EXIT MACH</span><strong>M {fmtNum(selected.solution.Me, 2)}</strong></div>
                <div><span>EXIT VELOCITY</span><strong>{fmtNum(selected.solution.Ve, 0)} m/s</strong></div>
                <div><span>EXIT PRESSURE</span><strong>{fmtPressure(selected.solution.Pe)}</strong></div>
                <div><span>THROAT Ø</span><strong>{fmtNum(selected.throatDiameter, 1)} mm</strong></div>
                <div><span>EXIT Ø</span><strong>{fmtNum(selected.exitDiameter, 0)} mm</strong></div>
                <div><span>CONCEPT LENGTH</span><strong>{fmtNum(selected.length * 1000, 0)} mm</strong></div>
              </div>

              <div className="station-grid">
                <StationChart values={selected.solution.M} label="MACH DISTRIBUTION" color="#65c7f7" format={(value) => `M ${value.toFixed(2)}`} />
                <StationChart values={selected.solution.P} label="STATIC PRESSURE" color="#ffa02e" format={fmtPressure} />
              </div>

              <div className="force-accounting">
                <div className="alternatives-title">THRUST ACCOUNTING</div>
                <div><span>MOMENTUM</span><strong>{fmtForce(selected.momentumThrust)}</strong></div>
                <div><span>PRESSURE</span><strong>{fmtForce(selected.pressureThrust)}</strong></div>
                <div><span>EXPANSION ε</span><strong>{fmtNum(selected.solution.epsilon, 1)}</strong></div>
              </div>

              <div className="why-box"><div>ENGINEERING READOUT</div><p>The solver selected ε={fmtNum(selected.solution.epsilon, 1)} at {fmtPressure(selected.pressure)}. Geometric similarity scales the throat to {fmtNum(selected.throatDiameter, 1)} mm while preserving the complete station-by-station Mach, pressure, and temperature solution.</p></div>

              <div className="alternatives">
                <div className="alternatives-title">RANKED TRADE SPACE · BEST OPERATING POINT PER CONTOUR FAMILY</div>
                {results.map((candidate, index) => (
                  <button className={`alternative-row${index === selectedIndex ? ' active' : ''}`} key={`${candidate.name}-${candidate.pressure}`} onClick={() => setSelectedIndex(index)}>
                    <span>{String(index + 1).padStart(2, '0')}</span><strong>{candidate.name}</strong><em>{candidate.fit} fit</em><em>{fmtNum(candidate.solution.isp, 1)} s</em><em>{fmtPressure(candidate.pressure)}</em>
                  </button>
                ))}
              </div>
            </div>
          ) : <div className="no-result">No stable candidate was found. Increase the pressure or throat envelope.</div>}
        </section>
      </div>

      <section className="physics-stack">
        <div className="stack-heading"><span>03</span><div><strong>Solver stack</strong><p>Progressive fidelity without pretending a browser is a supercomputer.</p></div></div>
        <div className="stack-grid">
          <article><b>01</b><span>ACTIVE IN SEARCH</span><h3>Full quasi-1D</h3><p>All six operating regimes, choking, normal shocks, separation warnings, pressure thrust, and station distributions.</p><em>{SEARCH_POINTS} solves / search</em></article>
          <article><b>02</b><span>WORKBENCH CFD</span><h3>Axisymmetric Euler</h3><p>A finite-volume R–Z half-plane is revolved mathematically around the centerline, replacing millions of redundant 3D cells.</p><em>12k–51k cells</em></article>
          <article><b>03</b><span>OPTIONAL MODEL</span><h3>Navier–Stokes-lite</h3><p>Operator-split effective momentum and thermal diffusion with no-slip walls and Prandtl coupling. Approximate, clearly labeled.</p><em>νeff + Pr transport</em></article>
        </div>
      </section>

      <footer className="generator-footer"><span>Educational preliminary-design estimates only. Real hardware requires reacting chemistry, heat transfer, structural, combustion-stability, and qualified safety analysis.</span><a href="/">RETURN TO WORKBENCH</a></footer>
    </main>
  );
}
