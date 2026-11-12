import { useMemo, useState } from 'react';
import { G0 } from '../../physics/gas';
import type { ResolvedCase, CaseSpec } from '../case';
import type { RunMeta } from '../runtime';
import type { FlowState, FieldId } from '../../physics2d/fields';
import { FIELDS, computeField, fieldDef } from '../../physics2d/fields';
import {
  centerlineProfile, wallProfile, exitPlaneProfile, lineProfile, exitPlaneIntegrals,
  massFlowAt, classifyConvergence, type Profile1D,
} from '../../physics2d/analysis';
import { screenSeparation } from '../../physics/separation';
import { SOLVER_VERSION, MIN_AMBIENT_P } from '../../physics2d/euler2d';
import type { MeshStats } from '../../physics2d/mesh';
import { Chart, ChartLegend, type Series } from './Chart';
import { Seg, fmt, fmtP, fmtF, fmtLen, pct } from '../ui';
import { toCsv } from '../../export/csv';
import { downloadText, timestampSlug } from '../../export/download';

export interface ProbeTrack {
  id: number; z: number; r: number; color: string;
  t: number[]; mach: number[]; p: number[]; T: number[];
}

type Tab = 'residuals' | 'profiles' | 'probes' | 'verify' | 'mesh' | 'bcs' | 'prov';

const PROFILE_FIELDS: FieldId[] = ['mach', 'pressure', 'temperature', 'density', 'speed', 'pratio', 'ptotal', 'entropy'];

/** 2D-vs-1D verification numbers for one frame. */
export function verification(frame: FlowState, resolved: ResolvedCase) {
  const ex = exitPlaneIntegrals(frame);
  const p = resolved.geometry.ok ? resolved.geometry.profile : null;
  const mdotThroat = p ? massFlowAt(frame, p.xThroat) : NaN;
  const cl = centerlineProfile(frame, 'mach');
  const m = frame.mesh;
  const exitM = m.exitColumn !== undefined ? cl.values[m.exitColumn - 1] : NaN;
  const wallP = wallProfile(frame, 'pressure');
  const wallM = wallProfile(frame, 'mach');
  let sep2D = null;
  if (wallP && wallM && p) {
    let start = 0;
    while (start < wallP.x.length && wallP.x[start] < p.xThroat) start++;
    sep2D = {
      summerfield: screenSeparation(wallP.x, wallP.values, wallM.values, frame.Pa, 'summerfield', start),
      schmucker: screenSeparation(wallP.x, wallP.values, wallM.values, frame.Pa, 'schmucker', start),
    };
  }
  return {
    thrust: ex?.thrust ?? NaN,
    momentum: ex?.momentum ?? NaN,
    pressureThrust: ex?.pressure ?? NaN,
    mdotExit: ex?.mdot ?? NaN,
    mdotThroat,
    isp: ex ? ex.thrust / (ex.mdot * G0) : NaN,
    exitM,
    sep2D,
  };
}

export function AnalysisDock(
  {
    c, resolved, meta, frame, residualHistory, residualStride, stats, memMB, probes, onRemoveProbe,
    onClearProbes, line, stale, stepsPerSec, simRate,
  }: {
    c: CaseSpec;
    resolved: ResolvedCase;
    meta: RunMeta | null;
    frame: FlowState | null;
    residualHistory: number[];
    residualStride: number;
    stats: MeshStats | null;
    memMB: number;
    probes: ProbeTrack[];
    onRemoveProbe(id: number): void;
    onClearProbes(): void;
    line: [[number, number], [number, number]] | null;
    stale: boolean;
    stepsPerSec: number;
    simRate: number;
  },
) {
  const [tab, setTab] = useState<Tab>(() => (localStorage.getItem('openrpl-dock-tab') as Tab) || 'residuals');
  const choose = (t: Tab) => { setTab(t); try { localStorage.setItem('openrpl-dock-tab', t); } catch { /* blocked */ } };
  const [pField, setPField] = useState<FieldId>('mach');
  const [pWhere, setPWhere] = useState<'center' | 'wall' | 'exit' | 'line'>('center');
  const [probeField, setProbeField] = useState<'mach' | 'p' | 'T'>('p');
  const mode = c.solver.mode;

  const conv = classifyConvergence(residualHistory, mode, c.solver.tolOrders);
  const ver = useMemo(() => (frame ? verification(frame, resolved) : null), [frame, resolved]);

  const profile: Profile1D | null = useMemo(() => {
    if (!frame) return null;
    if (pWhere === 'center') return centerlineProfile(frame, pField);
    if (pWhere === 'wall') return wallProfile(frame, pField);
    if (pWhere === 'exit') return exitPlaneProfile(frame, pField);
    return line ? lineProfile(frame, pField, line[0], line[1]) : null;
  }, [frame, pField, pWhere, line]);

  const oneD: Series | null = useMemo(() => {
    const s = resolved.oneD;
    if (!s || !resolved.geometry.ok || !(pWhere === 'center' || pWhere === 'wall')) return null;
    const p = resolved.geometry.profile;
    const R = c.gas.mw > 0 ? 8314.462618 / c.gas.mw : 287;
    let y: Float64Array | null = null;
    if (pField === 'mach') y = s.M;
    else if (pField === 'pressure') y = s.P;
    else if (pField === 'temperature') y = s.T;
    else if (pField === 'density') y = s.P.map((pp, i) => pp / (R * s.T[i]));
    else if (pField === 'pratio') y = s.P.map((pp) => pp / Math.max(c.operating.Pa, MIN_AMBIENT_P));
    if (!y) return null;
    return { label: 'Quasi-1D', color: '#8b96b5', x: p.x, y, dash: '5 4' };
  }, [resolved, pField, pWhere, c.gas.mw, c.operating.Pa]);

  const def = fieldDef(pField);
  const logY = pField === 'pressure' || pField === 'density' || pField === 'ptotal';
  const xIsLen = pWhere !== 'exit';
  const exportProfile = () => {
    if (!profile) return;
    const rows = Array.from(profile.x, (x, i) => [x, profile.values[i]]);
    downloadText(toCsv([xIsLen ? (pWhere === 'line' ? 's_m' : 'z_m') : 'r_m', `${pField}_${def.unit || '-'}`], rows),
      `openrpl_profile_${pWhere}_${pField}_${timestampSlug()}.csv`, 'text/csv');
  };
  const exportResiduals = () => {
    downloadText(toCsv(['iteration', 'log10_residual'], residualHistory.map((v, i) => [i * residualStride, v])),
      `openrpl_residuals_${timestampSlug()}.csv`, 'text/csv');
  };
  const exportProbes = () => {
    const rows: (number | string)[][] = [];
    for (const pr of probes) for (let i = 0; i < pr.t.length; i++) rows.push([`P${pr.id}`, pr.z, pr.r, pr.t[i], pr.mach[i], pr.p[i], pr.T[i]]);
    downloadText(toCsv(['probe', 'z_m', 'r_m', 't_s', 'mach', 'p_Pa', 'T_K'], rows), `openrpl_probes_${timestampSlug()}.csv`, 'text/csv');
  };

  const tabs: [Tab, string][] = [
    ['residuals', 'RESIDUALS'], ['profiles', 'PROFILES'], ['probes', `PROBES${probes.length ? ` (${probes.length})` : ''}`],
    ['verify', 'VERIFICATION'], ['mesh', 'MESH & COST'], ['bcs', 'BOUNDARIES'], ['prov', 'PROVENANCE'],
  ];

  return (
    <section className="dock" aria-label="Analysis" data-tour="dock">
      <div className="tabs" role="tablist">
        {tabs.map(([id, label]) => (
          <button key={id} role="tab" aria-selected={tab === id} className={tab === id ? 'on' : ''} onClick={() => choose(id)}>{label}</button>
        ))}
      </div>
      <div className="dock-body">
        {tab === 'residuals' && (
          <div className="dock-split">
            <Chart xLabel="iteration" yLabel="log₁₀ residual"
              series={[{ label: 'ρ residual', color: '#58a6ff', x: residualHistory.map((_, i) => i * residualStride), y: residualHistory }]}
              yFmt={(v) => v.toFixed(1)} empty="Run the solver to see its residual history." />
            <div className="dock-side">
              <div className="kv">
                <span className="k">State</span><span className="v">{conv.label}</span>
                <span className="k">Drop</span><span className="v">{conv.orders.toFixed(2)} decades</span>
                <span className="k">Trend</span><span className="v">{conv.slope.toFixed(2)} dec/1k</span>
                <span className="k">Iterations</span><span className="v">{frame ? frame.steps.toLocaleString() : '—'}</span>
                {mode === 'steady' && (<><span className="k">Target</span><span className="v">{c.solver.tolOrders} decades</span></>)}
              </div>
              <p className="note">RMS of ∂ρ/∂t over fluid cells, normalized by its early peak. {mode === 'transient'
                ? 'In a transient run it tracks real time variation, so it is a monitor, not a convergence test.'
                : 'Plume shear layers are unsteady in inviscid flow and can hold the residual up even when the nozzle interior has converged — check Verification.'}</p>
              <button className="btn" onClick={exportResiduals} disabled={!residualHistory.length}>EXPORT CSV</button>
            </div>
          </div>
        )}

        {tab === 'profiles' && (
          <div className="dock-split">
            <div style={{ display: 'grid', gridTemplateRows: 'auto minmax(0,1fr)', height: '100%' }}>
              <ChartLegend series={[{ label: '2D solution', color: '#ffa02e' }, ...(oneD ? [{ label: 'Quasi-1D', color: '#8b96b5' }] : [])]} />
              <Chart xLabel={xIsLen ? (pWhere === 'line' ? 'distance (mm)' : 'z (mm)') : 'r (mm)'}
                yLabel={`${def.short}${def.unit ? ` (${def.unit})` : ''}`} logY={logY}
                xFmt={(v) => (v * 1000).toFixed(0)}
                series={[
                  ...(profile ? [{ label: '2D', color: '#ffa02e', x: profile.x, y: profile.values }] : []),
                  ...(oneD ? [oneD] : []),
                ]}
                empty={pWhere === 'line' && !line ? 'Pick the LINE tool in the toolbar and click two points.' : 'Run the solver to sample profiles.'} />
            </div>
            <div className="dock-side">
              <div className="subhead">Location</div>
              <Seg full value={pWhere} label="Profile location" onChange={(v) => setPWhere(v)}
                options={[{ v: 'center', label: 'AXIS' }, { v: 'wall', label: 'WALL' }, { v: 'exit', label: 'EXIT' }, { v: 'line', label: 'LINE' }]} />
              <div className="subhead">Field</div>
              <select className="wide" value={pField} onChange={(e) => setPField(e.target.value as FieldId)}
                style={{ width: '100%', background: 'var(--bg)', color: 'var(--text)', border: '1px solid var(--line)', borderRadius: 4, padding: 5, font: '11px var(--mono)' }}>
                {PROFILE_FIELDS.map((f) => <option key={f} value={f}>{fieldDef(f).label}</option>)}
              </select>
              <p className="note">Dashed: the quasi-1D solution on the same contour. Differences near the wall and exit show 2D effects the 1D model cannot.</p>
              <button className="btn" onClick={exportProfile} disabled={!profile}>EXPORT CSV</button>
            </div>
          </div>
        )}

        {tab === 'probes' && (
          <div className="dock-split">
            <div style={{ display: 'grid', gridTemplateRows: 'auto minmax(0,1fr)', height: '100%' }}>
              <ChartLegend series={probes.map((p) => ({ label: `P${p.id}`, color: p.color }))} />
              <Chart xLabel={mode === 'transient' ? 't (ms)' : 'iteration'}
                yLabel={probeField === 'mach' ? 'Mach' : probeField === 'p' ? 'p (Pa)' : 'T (K)'}
                logY={probeField === 'p'} xFmt={(v) => (mode === 'transient' ? (v * 1000).toFixed(2) : v.toFixed(0))}
                series={probes.map((p) => ({
                  label: `P${p.id}`, color: p.color, x: p.t,
                  y: probeField === 'mach' ? p.mach : probeField === 'p' ? p.p : p.T,
                }))}
                empty="Pick the PROBE tool in the toolbar and click the flowfield to place probes." />
            </div>
            <div className="dock-side">
              <Seg full value={probeField} label="Probe field" onChange={(v) => setProbeField(v)}
                options={[{ v: 'p', label: 'PRESSURE' }, { v: 'mach', label: 'MACH' }, { v: 'T', label: 'TEMP' }]} />
              <div className="kv">
                {probes.map((p) => (
                  <span key={p.id} style={{ display: 'contents' }}>
                    <span className="k" style={{ color: p.color }}>P{p.id} · {(p.z * 1000).toFixed(0)}, {(p.r * 1000).toFixed(0)} mm</span>
                    <span className="v"><button className="chip" onClick={() => onRemoveProbe(p.id)}>×</button></span>
                  </span>
                ))}
              </div>
              <div style={{ display: 'flex', gap: 6 }}>
                <button className="btn" onClick={exportProbes} disabled={!probes.length}>CSV</button>
                <button className="btn" onClick={onClearProbes} disabled={!probes.length}>CLEAR</button>
              </div>
            </div>
          </div>
        )}

        {tab === 'verify' && (
          <div className="dock-split">
            <table className="tbl">
              <thead><tr><th>Quantity</th><th>2D</th><th>Quasi-1D</th><th>Δ</th><th>Meaning</th></tr></thead>
              <tbody>
                {ver && resolved.oneD ? (
                  <>
                    <Row q="Mass flow at throat" a={ver.mdotThroat} b={resolved.oneD.mdot} f={(v) => `${fmt(v, 4)} kg/s`} tol={0.02}
                      note="Choking: should match within ~1–2 % once the startup has passed the throat." />
                    <Row q="Mass flow at exit plane" a={ver.mdotExit} b={resolved.oneD.mdot} f={(v) => `${fmt(v, 4)} kg/s`} tol={0.02}
                      note="Conservation: equals the throat value at steady state." />
                    <Row q="Thrust (exit plane)" a={ver.thrust} b={resolved.oneD.thrust} f={fmtF} tol={0.05}
                      note="2D is lower by the divergence loss (non-axial exit flow) the 1D model ignores." />
                    <Row q="Specific impulse" a={ver.isp} b={resolved.oneD.isp} f={(v) => `${fmt(v, 4)} s`} tol={0.05} note="Thrust per propellant weight flow." />
                    <Row q="Exit Mach (axis)" a={ver.exitM} b={resolved.oneD.Me} f={(v) => fmt(v, 3)} tol={0.08}
                      note="Axis Mach exceeds the 1D mean in conical nozzles; bells straighten the flow." />
                    <tr><td>Momentum / pressure thrust</td><td className="n">{fmtF(ver.momentum)} / {fmtF(ver.pressureThrust)}</td><td colSpan={3}>Split of the exit-plane integral ∫(ρu² + p − Pa) dA.</td></tr>
                    <tr><td>Separation (2D wall)</td>
                      <td className={ver.sep2D?.schmucker.separates ? 'warn' : 'good'} colSpan={2}>
                        {ver.sep2D ? `${ver.sep2D.summerfield.separates ? 'Summerfield trips' : 'Summerfield clear'} · ${ver.sep2D.schmucker.separates ? 'Schmucker trips' : 'Schmucker clear'}` : '—'}
                      </td><td colSpan={2}>Empirical screens on the 2D wall pressure. Euler cannot model the separated flow itself.</td></tr>
                  </>
                ) : (
                  <tr><td colSpan={5}>Run the solver to compare the 2D solution with quasi-1D theory.</td></tr>
                )}
              </tbody>
            </table>
            <div className="dock-side">
              <p className="note">Compares the 2D flowfield with the quasi-1D solution on the same contour and operating point. Mass flow is a conservation check; thrust and exit Mach differences are real 2D physics.</p>
              {stats && stats.cellsAcrossThroat < 8 && <p className="note warn">Only {stats.cellsAcrossThroat} rows across the throat — choose FINE or ULTRA for tighter agreement.</p>}
              {stale && <p className="note warn">Results are stale: the case changed since this run.</p>}
            </div>
          </div>
        )}

        {tab === 'mesh' && stats && (
          <table className="tbl">
            <tbody>
              <tr><td>Cells (fluid)</td><td className="n">{stats.cells.toLocaleString()} ({stats.fluidCells.toLocaleString()})</td><td>Body-fitted: radial lines follow the wall, so the contour is an exact grid line.</td></tr>
              <tr><td>Columns × rows</td><td className="n">{meta ? `${meta.mesh.nx} × ${meta.mesh.ny}` : '—'}</td><td>Rows inside the nozzle: {meta?.mesh.nozzleRows ?? '—'}</td></tr>
              <tr><td>Rows across throat</td><td className={`n ${stats.cellsAcrossThroat >= 12 ? 'good' : stats.cellsAcrossThroat >= 8 ? '' : 'warn'}`}>{stats.cellsAcrossThroat}</td><td>Resolution of the sonic line.</td></tr>
              <tr><td>Finest axial / radial cell</td><td className="n">{fmtLen(stats.dzMin)} / {fmtLen(stats.hrMin)}</td><td>The smallest cell sets the time step.</td></tr>
              <tr><td>Largest cell</td><td className="n">{fmtLen(stats.hMax)}</td><td>Far field (geometric growth {fmt(c.mesh.growth, 3)}).</td></tr>
              <tr><td>Domain</td><td className="n">{fmtLen(stats.zLength)} × {fmtLen(stats.rLength)}</td><td>Axial length × radius (half-plane; the view mirrors it).</td></tr>
              <tr><td>Solver memory</td><td className="n">≈ {memMB.toFixed(0)} MB</td><td>{meta?.backend === 'gpu' ? 'GPU buffers' : '~30 floats per cell on the CPU path'}.</td></tr>
              <tr><td>Throughput</td><td className="n">{stepsPerSec > 0 ? `${stepsPerSec.toFixed(0)} steps/s` : '—'}</td><td>{simRate > 0 ? `${(simRate * 1000).toFixed(3)} ms simulated per second of wall time` : 'Run to measure.'}</td></tr>
              <tr><td>Backend</td><td className="n">{meta?.backend?.toUpperCase() ?? '—'}</td><td>{meta?.fallbackReason ?? (meta?.backend === 'gpu' ? 'WebGPU compute path.' : 'CPU worker path.')}</td></tr>
            </tbody>
          </table>
        )}

        {tab === 'bcs' && (
          <table className="tbl">
            <thead><tr><th>Boundary</th><th>Condition</th><th>Values</th></tr></thead>
            <tbody>
              <tr><td>Injector face (inlet)</td><td>Total-pressure reservoir</td><td>P0 {fmtP(c.operating.P0 * c.operating.throttle)}, T0 {c.gas.Tc.toFixed(0)} K, axial inflow{c.bc.start === 'ramp' && mode === 'transient' ? `, ramped over ${(c.bc.rampTime * 1000).toFixed(2)} ms` : ''}</td></tr>
              <tr><td>Nozzle wall</td><td>{c.solver.model === 'viscous' ? 'No-slip, adiabatic (viscous-lite)' : 'Slip (inviscid)'}</td><td>Exact contour (body-fitted)</td></tr>
              <tr><td>{c.mesh.body === 'base' ? 'Base face' : 'Nozzle exterior'}</td><td>Slip wall</td><td>{c.mesh.body === 'base' ? 'Flat base at the exit plane' : 'Thin shell, open air outside'}</td></tr>
              <tr><td>Axis</td><td>Symmetry</td><td>Zero-area faces; v odd, others even</td></tr>
              <tr><td>Outlet and far field</td><td>Pressure outlet / ambient inflow</td><td>Pa {fmtP(Math.max(c.operating.Pa, MIN_AMBIENT_P))}{c.operating.Pa < MIN_AMBIENT_P ? ' (vacuum clamped)' : ''}, Ta {c.operating.Ta.toFixed(0)} K; supersonic outflow extrapolates</td></tr>
              <tr><td>Initial state</td><td>Quiescent ambient</td><td>The startup blast develops from rest</td></tr>
            </tbody>
          </table>
        )}

        {tab === 'prov' && (
          <table className="tbl">
            <tbody>
              <tr><td>Solver</td><td className="n">OpenRPL axisymmetric FV v{SOLVER_VERSION}</td></tr>
              <tr><td>Model</td><td className="n">{c.solver.model === 'euler' ? 'Euler (inviscid)' : `Navier–Stokes-lite, ν ${c.solver.kinematicViscosity}`}</td></tr>
              <tr><td>Scheme</td><td className="n">{c.solver.flux.toUpperCase()} · {c.solver.order === 2 ? `MUSCL ${c.solver.limiter}` : '1st order'} · SSP-RK{c.solver.rk} · CFL {c.solver.cfl}</td></tr>
              <tr><td>Mode</td><td className="n">{mode === 'steady' ? `Steady (local time stepping, target ${c.solver.tolOrders} decades)` : 'Transient (global time step)'}</td></tr>
              <tr><td>Execution</td><td className="n">{meta?.backend ? `${meta.backend.toUpperCase()}${meta.fallbackReason ? ` — ${meta.fallbackReason}` : ''}` : '—'}</td></tr>
              <tr><td>Case hash</td><td className="n">{meta?.caseHash ?? '—'}{stale ? ' (stale)' : ''}</td></tr>
              <tr><td>Run started</td><td className="n">{meta ? meta.startedAt.toLocaleString() : '—'}</td></tr>
              <tr><td>Iterations / simulated time</td><td className="n">{frame ? `${frame.steps.toLocaleString()} / ${(frame.t * 1000).toFixed(4)} ms` : '—'}</td></tr>
              <tr><td>Thermochemistry</td><td className="n">Calorically perfect gas: γ {c.gas.gamma}, Tc {c.gas.Tc} K, M {c.gas.mw} kg/kmol ({c.gas.propellant})</td></tr>
              <tr><td>Fields available</td><td className="n">{FIELDS.length} derived from (ρ, ρu, ρv, E)</td></tr>
              <tr><td>Status</td><td className="n">{meta ? `${meta.status}${meta.doneReason ? ` (${meta.doneReason})` : ''}${meta.error ? ` — ${meta.error}` : ''}` : 'Not run'}</td></tr>
            </tbody>
          </table>
        )}
      </div>
    </section>
  );
}

function Row({ q, a, b, f, tol, note }: { q: string; a: number; b: number; f(v: number): string; tol: number; note: string }) {
  const d = Math.abs((a - b) / b);
  const cls = !Number.isFinite(d) ? '' : d <= tol ? 'good' : d <= 2 * tol ? 'warn' : 'bad';
  return (
    <tr>
      <td>{q}</td>
      <td className="n">{f(a)}</td>
      <td className="n">{f(b)}</td>
      <td className={`n ${cls}`}>{pct(a, b)}</td>
      <td>{note}</td>
    </tr>
  );
}

/** Values at the probe cells for one frame. */
export function sampleProbes(
  frame: FlowState, probes: ProbeTrack[], cellOf: (z: number, r: number) => number,
  mode: 'transient' | 'steady',
) {
  if (probes.length === 0) return;
  const M = computeField('mach', frame), P = computeField('pressure', frame), T = computeField('temperature', frame);
  const x = mode === 'transient' ? frame.t : frame.steps;
  for (const p of probes) {
    const k = cellOf(p.z, p.r);
    if (k < 0) continue;
    if (p.t.length && p.t[p.t.length - 1] === x) continue;
    p.t.push(x); p.mach.push(M[k]); p.p.push(P[k]); p.T.push(T[k]);
    if (p.t.length > 4000) { p.t.splice(0, 1000); p.mach.splice(0, 1000); p.p.splice(0, 1000); p.T.splice(0, 1000); }
  }
}
