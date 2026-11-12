import type { ResolvedCase, CaseSpec } from './case';
import type { RunMeta } from './runtime';
import type { ConvergenceReport } from '../physics2d/analysis';
import type { MeshStats } from '../physics2d/mesh';
import { MIN_AMBIENT_P } from '../physics2d/euler2d';
import { fmt, fmtF, fmtP, fmtTime, pct } from './ui';

export interface Verification {
  thrust: number; mdotExit: number; mdotThroat: number; isp: number; exitM: number;
}

export type StudioStatus = 'idle' | 'starting' | 'running' | 'paused' | 'done' | 'error';

const STATUS_LABEL: Record<StudioStatus, string> = {
  idle: 'Not run', starting: 'Starting', running: 'Running', paused: 'Paused', done: 'Finished', error: 'Error',
};

export function ResultsRail(
  {
    c, resolved, meta, status, conv, ver, stats, stale, t, steps, stepsPerSec, simRate, unit, playback,
  }: {
    c: CaseSpec;
    resolved: ResolvedCase;
    meta: RunMeta | null;
    status: StudioStatus;
    conv: ConvergenceReport;
    ver: Verification | null;
    stats: MeshStats | null;
    stale: boolean;
    t: number;
    steps: number;
    stepsPerSec: number;
    simRate: number;
    unit: 'ms' | 's';
    playback: boolean;
  },
) {
  const oneD = resolved.oneD;
  const warnings: { kind: 'warn' | 'bad' | 'ok'; text: string }[] = [];
  if (!resolved.geometry.ok) warnings.push({ kind: 'bad', text: resolved.geometry.error });
  if (meta?.error) warnings.push({ kind: 'bad', text: `Solver error: ${meta.error}` });
  if (stale) warnings.push({ kind: 'warn', text: 'Results are stale: the case changed since this run.' });
  const sep = resolved.separation;
  if (sep?.schmucker.separates || sep?.summerfield.separates) {
    warnings.push({ kind: 'warn', text: `Separation screen (1D): ${(sep.schmucker.separates ? sep.schmucker : sep.summerfield).message}. The inviscid solver will not show the separated flow.` });
  }
  if (oneD?.regime === 'shock-in-nozzle') warnings.push({ kind: 'warn', text: 'Quasi-1D predicts a normal shock inside the nozzle at this back-pressure.' });
  if (oneD?.regime === 'unchoked') warnings.push({ kind: 'bad', text: 'Quasi-1D predicts an unchoked throat — raise chamber pressure.' });
  if (c.operating.Pa < MIN_AMBIENT_P) warnings.push({ kind: 'warn', text: `Vacuum is clamped to ${MIN_AMBIENT_P} Pa ambient: the Euler equations need a back-pressure.` });
  if (stats && stats.cellsAcrossThroat < 8) warnings.push({ kind: 'warn', text: `Only ${stats.cellsAcrossThroat} rows across the throat — use FINE or ULTRA for verification-grade numbers.` });
  if (meta?.fallbackReason) warnings.push({ kind: 'warn', text: meta.fallbackReason });
  if (c.solver.mode === 'steady' && conv.state === 'stalled') warnings.push({ kind: 'warn', text: conv.label });
  if (status === 'done' && meta?.doneReason === 'converged') warnings.push({ kind: 'ok', text: `Converged to ${c.solver.tolOrders} decades.` });
  if (status === 'done' && meta?.doneReason === 'end-time') warnings.push({ kind: 'ok', text: `Reached the ${fmtTime(meta.settings.endTime, unit)} end time. CONTINUE runs it longer; set Run length to ∞ to run until paused.` });
  if (status === 'done' && meta?.doneReason === 'max-iters') warnings.push({ kind: 'ok', text: `Reached ${meta.settings.maxIters.toLocaleString()} iterations. CONTINUE runs more.` });
  if (ver && oneD && Math.abs(ver.mdotThroat / oneD.mdot - 1) < 0.02 && steps > 200) {
    warnings.push({ kind: 'ok', text: `Throat mass flow within ${(Math.abs(ver.mdotThroat / oneD.mdot - 1) * 100).toFixed(2)} % of choked-flow theory.` });
  }

  return (
    <aside className="results" aria-label="Run results" data-tour="results">
      <div className="row" style={{ marginTop: 0 }}>
        <span className={`status ${status === 'idle' ? 'paused' : status}`}><i />{STATUS_LABEL[status]}</span>
        <span className="vlabel">{meta?.backend ? `${meta.backend.toUpperCase()} PATH` : ''}</span>
      </div>
      <div className="note">{playback ? 'Showing a recorded frame.' : conv.label}</div>

      <div className="big">
        <div className="k">Thrust · 2D exit plane</div>
        <div className="v">{ver ? fmtF(ver.thrust) : '—'}</div>
        <div className="s">quasi-1D {oneD ? fmtF(oneD.thrust) : '—'}{ver && oneD ? ` · Δ ${pct(ver.thrust, oneD.thrust)}` : ''}</div>
      </div>
      <div className="kv">
        <span className="k">Mass flow (throat)</span><span className="v">{ver ? `${fmt(ver.mdotThroat, 4)} kg/s` : '—'}</span>
        <span className="k">Mass flow (1D)</span><span className="v dim">{oneD ? `${fmt(oneD.mdot, 4)} kg/s` : '—'}</span>
        <span className="k">Isp (2D / 1D)</span><span className="v">{ver ? fmt(ver.isp, 4) : '—'} / {oneD ? fmt(oneD.isp, 4) : '—'} s</span>
        <span className="k">Exit Mach (axis / 1D)</span><span className="v">{ver ? fmt(ver.exitM, 3) : '—'} / {oneD ? fmt(oneD.Me, 3) : '—'}</span>
        <span className="k">Chamber / ambient</span><span className="v">{fmtP(c.operating.P0 * c.operating.throttle)} / {c.operating.Pa === 0 ? 'vac' : fmtP(c.operating.Pa)}</span>
        <span className="k">1D regime</span><span className="v">{oneD?.regime ?? '—'}</span>
      </div>

      <div className="subhead">Run</div>
      <div className="kv">
        <span className="k">{c.solver.mode === 'transient' ? 'Simulated time' : 'Iterations'}</span>
        <span className="v">{c.solver.mode === 'transient' ? fmtTime(t, unit) : steps.toLocaleString()}</span>
        {c.solver.mode === 'transient' && (<><span className="k">Iterations</span><span className="v">{steps.toLocaleString()}</span></>)}
        <span className="k">Throughput</span><span className="v">{stepsPerSec > 0 ? `${stepsPerSec.toFixed(0)} steps/s` : '—'}</span>
        {c.solver.mode === 'transient' && (<><span className="k">Speed</span><span className="v">{simRate > 0 ? `${(simRate * 1000).toFixed(3)} ms/s` : '—'}</span></>)}
        <span className="k">Mesh</span><span className="v">{stats ? `${(stats.cells / 1000).toFixed(1)}k cells` : '—'}</span>
      </div>

      {warnings.length > 0 && (
        <>
          <div className="subhead">Diagnostics</div>
          <div className="warnlist">
            {warnings.map((w, i) => <div key={i} className={`warnitem${w.kind === 'warn' ? '' : ` ${w.kind}`}`}>{w.text}</div>)}
          </div>
        </>
      )}
    </aside>
  );
}
