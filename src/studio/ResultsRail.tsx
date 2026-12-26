import type { ResolvedCase, CaseSpec } from './case';
import type { RunMeta } from './runtime';
import type { ConvergenceReport } from '../physics2d/analysis';
import type { MeshStats } from '../physics2d/mesh';
import { MIN_AMBIENT_P } from '../physics2d/euler2d';
import { Meter, fmt, fmtF, fmtP, fmtTime } from './ui';
import { InfoTip } from '../ui/InfoTip';

export interface Verification {
  thrust: number; mdotExit: number; mdotThroat: number; isp: number; exitM: number;
}

export type StudioStatus = 'idle' | 'starting' | 'running' | 'paused' | 'done' | 'error';

const STATUS_LABEL: Record<StudioStatus, string> = {
  idle: 'Not run', starting: 'Starting', running: 'Running', paused: 'Paused', done: 'Finished', error: 'Error',
};

const KIND_LABEL = { warn: 'Warning', bad: 'Problem', ok: 'OK' };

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
    warnings.push({ kind: 'warn', text: `Separation screen (1D): ${(sep.schmucker.separates ? sep.schmucker : sep.summerfield).message}. The 2D flow stays attached to the exit anyway, so its thrust reads too low here.` });
  }
  if (oneD?.regime === 'shock-in-nozzle') warnings.push({ kind: 'warn', text: 'Quasi-1D predicts a normal shock inside the nozzle at this back-pressure.' });
  if (oneD?.regime === 'unchoked') warnings.push({ kind: 'bad', text: 'Quasi-1D predicts an unchoked throat. Raise the chamber pressure.' });
  if (c.operating.Pa < MIN_AMBIENT_P) warnings.push({ kind: 'warn', text: `Vacuum is clamped to ${MIN_AMBIENT_P} Pa ambient: the Euler equations need a back-pressure.` });
  if (stats && stats.cellsAcrossThroat < 8) warnings.push({ kind: 'warn', text: `Only ${stats.cellsAcrossThroat} rows across the throat. Use the Fine or Ultra mesh for verification-grade numbers.` });
  if (meta?.fallbackReason) warnings.push({ kind: 'warn', text: meta.fallbackReason });
  if (c.solver.mode === 'steady' && conv.state === 'stalled') warnings.push({ kind: 'warn', text: conv.label });
  if (status === 'done' && meta?.doneReason === 'converged') warnings.push({ kind: 'ok', text: `Converged to ${c.solver.tolOrders} decades.` });
  if (status === 'done' && meta?.doneReason === 'end-time') warnings.push({ kind: 'ok', text: `Reached the ${fmtTime(meta.settings.endTime, unit)} end time. Continue runs it longer; set Run length to ∞ to run until paused.` });
  if (status === 'done' && meta?.doneReason === 'max-iters') warnings.push({ kind: 'ok', text: `Reached ${meta.settings.maxIters.toLocaleString()} iterations. Continue runs more.` });
  if (ver && oneD && Math.abs(ver.mdotThroat / oneD.mdot - 1) < 0.02 && steps > 200) {
    warnings.push({ kind: 'ok', text: `Throat mass flow within ${(Math.abs(ver.mdotThroat / oneD.mdot - 1) * 100).toFixed(2)} % of choked-flow theory.` });
  }

  return (
    <aside className="results" aria-label="Run results" data-tour="results">
      <div className="row status-row">
        <span className={`status ${status}`} role="status"><i />{STATUS_LABEL[status]}</span>
        <span className="lbl">{meta?.backend ? `on ${meta.backend.toUpperCase()}` : ''}</span>
      </div>
      <p className="note">{status === 'idle' ? 'Press Run to start the solver.' : playback ? 'Showing a recorded frame.' : conv.label}</p>

      <h2 className="subhead">2D flow against 1D theory
        <InfoTip label="these meters" text="Each needle is the 2D flowfield compared with quasi-1D theory for the same contour. Centre is exact agreement, the ends are ±10 %, and the green band is the expected difference. Needles rest at the stop until the flow reaches the exit plane." /></h2>
      <Meter hero label="Thrust" tol={0.05} format={fmtF} value={ver?.thrust ?? null} theory={oneD?.thrust ?? null} />
      <Meter label="Throat mass flow" tol={0.02} format={(v) => `${fmt(v, 4)} kg/s`} value={ver?.mdotThroat ?? null} theory={oneD?.mdot ?? null} />
      <Meter label="Specific impulse" tol={0.05} format={(v) => `${fmt(v, 4)} s`} value={ver?.isp ?? null} theory={oneD?.isp ?? null} />
      <Meter label="Exit Mach on axis" tol={0.08} format={(v) => (Math.abs(v) < 0.01 ? '0' : v.toFixed(3))} value={ver?.exitM ?? null} theory={oneD?.Me ?? null} />

      {warnings.length > 0 && (
        <>
          <h2 className="subhead">Diagnostics</h2>
          <ul className="warnlist">
            {warnings.map((w) => (
              <li key={w.text} className={w.kind}><span className="sr-only">{KIND_LABEL[w.kind]}: </span>{w.text}</li>
            ))}
          </ul>
        </>
      )}

      <h2 className="subhead">Run</h2>
      <div className="kv">
        <span className="k">{c.solver.mode === 'transient' ? 'Simulated time' : 'Iterations'}</span>
        <span className="v">{c.solver.mode === 'transient' ? fmtTime(t, unit) : steps.toLocaleString()}</span>
        {c.solver.mode === 'transient' && (<><span className="k">Iterations</span><span className="v">{steps.toLocaleString()}</span></>)}
        <span className="k">Throughput</span><span className="v">{stepsPerSec > 0 ? `${stepsPerSec.toFixed(0)} steps/s` : '—'}</span>
        {c.solver.mode === 'transient' && (<><span className="k">Speed</span><span className="v">{simRate > 0 ? `${(simRate * 1000).toFixed(3)} ms/s` : '—'}</span></>)}
        <span className="k">Mesh</span><span className="v">{stats ? `${(stats.cells / 1000).toFixed(1)}k cells` : '—'}</span>
        <span className="k">Chamber</span><span className="v">{fmtP(c.operating.P0 * c.operating.throttle)}</span>
        <span className="k">Ambient</span><span className="v">{c.operating.Pa === 0 ? 'Vacuum' : fmtP(c.operating.Pa)}</span>
        <span className="k">1D regime</span><span className="v">{oneD?.regime ?? '—'}</span>
      </div>
    </aside>
  );
}
