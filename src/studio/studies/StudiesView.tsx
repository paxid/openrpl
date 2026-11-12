import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { FIELDS, fieldDef, type ColormapId, type FieldId, type FlowState, type ScaleKind } from '../../physics2d/fields';
import { buildMesh, meshStats, MESH_PRESETS } from '../../physics2d/mesh';
import { meshSpecOf, solveHash, type CaseSpec, type ResolvedCase } from '../case';
import { COLORMAPS, colormapCss } from '../colormaps';
import { Seg, Num, Toggle, fmt, fmtF, fmtP, pct } from '../ui';
import { InfoTip } from '../../ui/InfoTip';
import { Chart, ChartLegend } from '../analysis/Chart';
import { downloadBlob, downloadText, timestampSlug } from '../../export/download';
import {
  DEFAULT_STUDY, MAX_STUDY_CASES, STUDY_PARAMS, studyCases, studyCsv, studyParam, studyValues,
  type StudyMesh, type StudyParamId, type StudySpec,
} from './study';
import { StudyRunner, type StudyJob } from './runner';
import { renderThumb, sharedRange, type ThumbStyle } from './thumbnail';
import '../studio.css';
import './studies.css';

type Patch = (fn: (c: CaseSpec) => CaseSpec) => void;

const SPEC_KEY = 'openrpl-study-v1';
const STYLE_KEY = 'openrpl-study-style-v1';
const DEFAULT_STYLE: ThumbStyle = { field: 'mach', colormap: 'turbo', scale: 'linear', sonic: true };
const THUMB_ASPECT = 0.42;
const CORES = typeof navigator !== 'undefined' ? navigator.hardwareConcurrency || 4 : 4;
const MAX_WORKERS = Math.max(1, Math.min(4, CORES - 1));

function load<T extends object>(key: string, fallback: T): T {
  try {
    const v = JSON.parse(localStorage.getItem(key) ?? 'null');
    return v && typeof v === 'object' ? { ...fallback, ...v } : fallback;
  } catch { return fallback; }
}
function save(key: string, v: unknown): void {
  try { localStorage.setItem(key, JSON.stringify(v)); } catch { /* storage blocked */ }
}

const STATUS_TEXT: Record<StudyJob['status'], string> = {
  queued: 'Queued', running: 'Running', done: 'Done', error: 'Error', stopped: 'Stopped',
};
/** Colour-bar label: values tiny next to the span read as 0. */
const tick = (v: number, r: [number, number]) =>
  Math.abs(v) < 1e-4 * Math.max(Math.abs(r[0]), Math.abs(r[1])) ? '0' : fmt(v, 3);

const STOP_TEXT = { plateau: 'thrust plateau', converged: 'residual converged', 'max-iters': 'iteration cap', stopped: 'stopped' };

export function StudiesView(
  { c, patch, resolved, onOpenInStudio }:
  { c: CaseSpec; patch: Patch; resolved: ResolvedCase; onOpenInStudio(): void },
) {
  const [spec, setSpecState] = useState<StudySpec>(() => {
    const s = load(SPEC_KEY, DEFAULT_STUDY);
    return { ...s, workers: Math.min(s.workers, MAX_WORKERS) };
  });
  const setSpec = (p: Partial<StudySpec>) => setSpecState((s) => { const n = { ...s, ...p }; save(SPEC_KEY, n); return n; });
  const [style, setStyleState] = useState<ThumbStyle>(() => load(STYLE_KEY, DEFAULT_STYLE));
  const setStyle = (p: Partial<ThumbStyle>) => setStyleState((s) => { const n = { ...s, ...p }; save(STYLE_KEY, n); return n; });
  const [sharedScale, setSharedScale] = useState(true);
  const [, setTick] = useState(0);
  const [ranHash, setRanHash] = useState<string | null>(null);
  const [ranSpec, setRanSpec] = useState<StudySpec | null>(null);
  const [startedAt, setStartedAt] = useState(0);
  const [now, setNow] = useState(() => performance.now());

  const runnerRef = useRef<StudyRunner | null>(null);
  const pending = useRef(false);
  if (!runnerRef.current) {
    runnerRef.current = new StudyRunner(() => {
      if (pending.current) return;
      pending.current = true;
      requestAnimationFrame(() => { pending.current = false; setTick((t) => t + 1); });
    });
  }
  const runner = runnerRef.current;
  useEffect(() => () => runner.dispose(), [runner]);

  const def = studyParam(spec.param);
  const values = studyValues(spec);
  const jobs = runner.jobs;
  const active = runner.active;
  const done = jobs.filter((j) => j.status === 'done');
  const stale = ranHash !== null && ranHash !== solveHash(c);

  useEffect(() => {
    if (!active) return;
    const id = setInterval(() => setNow(performance.now()), 500);
    return () => clearInterval(id);
  }, [active]);

  // cost estimate from the base case meshed at the study resolution
  const estimate = useMemo(() => {
    if (!resolved.geometry.ok) return null;
    const m = buildMesh(resolved.geometry.profile, meshSpecOf({ ...c, mesh: { ...c.mesh, preset: spec.mesh } }));
    return meshStats(m, resolved.geometry.profile.xThroat);
  }, [resolved.geometry, c, spec.mesh]);

  const pickParam = (id: StudyParamId) => {
    const d = studyParam(id);
    setSpec({ param: id, from: d.defFrom, to: d.defTo, spacing: d.defSpacing });
  };

  const run = () => {
    runner.start(studyCases(c, spec), spec);
    setRanHash(solveHash(c));
    setRanSpec(spec);
    setStartedAt(performance.now());
    setNow(performance.now());
  };

  // ---- gallery rendering -------------------------------------------------
  const canvases = useRef(new Map<number, HTMLCanvasElement>());
  const lastLive = useRef(0);
  const drawGallery = useCallback((force: boolean) => {
    const t = performance.now();
    const live = runner.jobs.some((j) => j.status === 'running');
    if (!force && live && t - lastLive.current < 900) return;
    lastLive.current = t;
    const states: { job: StudyJob; s: FlowState | null }[] = runner.jobs.map((job) => ({ job, s: runner.liveState(job) }));
    const all = states.map((x) => x.s).filter((s): s is FlowState => !!s);
    const range = sharedScale ? sharedRange(all, style) : null;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    for (const { job, s } of states) {
      const cv = canvases.current.get(job.sc.index);
      if (!cv) continue;
      const W = cv.clientWidth || 320;
      renderThumb(cv, s, job.mesh ?? null, job.sc.c.mesh.body, style, range, W, Math.round(W * THUMB_ASPECT), dpr);
    }
  }, [runner, style, sharedScale]);

  const doneCount = done.length;
  useEffect(() => { drawGallery(true); }, [drawGallery, doneCount, jobs.length]);
  useEffect(() => { drawGallery(false); });
  useEffect(() => {
    const ro = new ResizeObserver(() => drawGallery(true));
    const el = document.querySelector('.study-gallery');
    if (el) ro.observe(el);
    return () => ro.disconnect();
  }, [drawGallery, jobs.length]);

  const range = useMemo(() => {
    const all = done.map((j) => j.state!).filter(Boolean);
    return sharedScale && all.length ? sharedRange(all, style) : null;
  }, [done, style, sharedScale]); // eslint-disable-line react-hooks/exhaustive-deps

  // ---- exports --------------------------------------------------------------
  const exportCsv = () => {
    if (!ranSpec) return;
    downloadText(studyCsv(ranSpec.param, done.map((j) => j.row!)), `openrpl-study-${ranSpec.param}-${timestampSlug()}.csv`, 'text/csv');
  };
  const exportSheet = () => {
    if (!ranSpec || jobs.length === 0) return;
    const cols = Math.min(3, jobs.length), rows = Math.ceil(jobs.length / cols);
    const tw = 560, th = Math.round(tw * THUMB_ASPECT), pad = 18, head = 64, cap = 40, foot = 54;
    const W = pad + cols * (tw + pad), H = head + rows * (th + cap + pad) + foot;
    const out = document.createElement('canvas');
    out.width = W * 2; out.height = H * 2;
    const g = out.getContext('2d')!;
    g.scale(2, 2);
    g.fillStyle = '#0b0f1c'; g.fillRect(0, 0, W, H);
    g.fillStyle = '#e6eaf5'; g.font = '600 15px ui-monospace, "SF Mono", Consolas, monospace';
    g.fillText(`OPENRPL · ${studyParam(ranSpec.param).label.toUpperCase()} STUDY`, pad, 28);
    g.fillStyle = '#8b96b5'; g.font = '11px ui-monospace, "SF Mono", Consolas, monospace';
    g.fillText(`${c.name} · ${fieldDef(style.field).label} · ${new Date().toLocaleString()}`, pad, 48);
    const all = jobs.map((j) => runner.liveState(j)).filter((s): s is FlowState => !!s);
    const r = sharedScale ? sharedRange(all, style) : null;
    const tmp = document.createElement('canvas');
    jobs.forEach((job, k) => {
      const x = pad + (k % cols) * (tw + pad), y = head + Math.floor(k / cols) * (th + cap + pad);
      renderThumb(tmp, runner.liveState(job), job.mesh ?? null, job.sc.c.mesh.body, style, r, tw, th, 2);
      g.drawImage(tmp, x, y, tw, th);
      g.strokeStyle = '#232b47'; g.strokeRect(x + 0.5, y + 0.5, tw - 1, th - 1);
      g.fillStyle = '#ffa02e'; g.font = '600 12px ui-monospace, "SF Mono", Consolas, monospace';
      g.fillText(job.sc.label, x, y + th + 17);
      g.fillStyle = '#8b96b5'; g.font = '11px ui-monospace, "SF Mono", Consolas, monospace';
      const row = job.row;
      g.fillText(row ? `F ${fmtF(row.thrust2D)} (1D ${fmtF(row.thrust1D)}) · Isp ${fmt(row.isp2D, 3)} s${row.sep1D || row.sep2D ? ' · SEPARATION RISK' : ''}` : STATUS_TEXT[job.status],
        x, y + th + 32);
    });
    // colour bar
    const by = H - foot + 14, bw = Math.min(360, W - 2 * pad);
    for (let q = 0; q < bw; q++) { g.fillStyle = colormapCss(style.colormap, q / (bw - 1)); g.fillRect(pad + q, by, 1.2, 10); }
    g.fillStyle = '#8b96b5'; g.font = '10px ui-monospace, "SF Mono", Consolas, monospace';
    const d = fieldDef(style.field);
    g.fillText(r ? tick(r[0], r) : 'per-case range', pad, by + 24);
    g.textAlign = 'right'; g.fillText(r ? `${tick(r[1], r)} ${d.unit}` : '', pad + bw, by + 24);
    g.textAlign = 'left'; g.fillText(`${d.label}${style.scale === 'log' ? ' (log)' : ''}`, pad + bw + 14, by + 9);
    out.toBlob((b) => b && downloadBlob(b, `openrpl-study-${ranSpec.param}-${timestampSlug()}.png`), 'image/png');
  };

  const openCase = (job: StudyJob) => {
    const d = studyParam((ranSpec ?? spec).param);
    patch((cur) => d.apply(cur, job.sc.value));
    onOpenInStudio();
  };

  // ---- charts ----------------------------------------------------------------
  const rows = done.map((j) => j.row!).sort((a, b) => a.value - b.value);
  const xs = rows.map((r) => r.value);
  const ranDef = studyParam((ranSpec ?? spec).param);
  const elapsed = startedAt ? (now - startedAt) / 1000 : 0;
  const total = jobs.length;
  const finished = jobs.filter((j) => j.status !== 'queued' && j.status !== 'running').length;
  const fd = fieldDef(style.field);

  return (
    <div className="studies">
      <aside className="setup study-setup" aria-label="Study setup" data-tour="study-setup">
        <div className="sec-body" style={{ paddingTop: 14 }}>
          <div className="subhead" style={{ marginTop: 0 }}>Parameter study</div>
          <p className="note">Runs the current case several times, changing one input each time, and lines the results up side by side. Each case runs the steady solver until thrust and mass flow stop changing.</p>
          <div className="row">
            <label>Sweep<InfoTip text={def.tip} /></label>
            <select value={spec.param} onChange={(e) => pickParam(e.target.value as StudyParamId)} aria-label="Swept parameter">
              {STUDY_PARAMS.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
            </select>
          </div>
          <Num label="From" value={spec.from} min={def.min} max={def.max} step={0.1} unit={def.unit} onCommit={(v) => setSpec({ from: v })} />
          <Num label="To" value={spec.to} min={def.min} max={def.max} step={0.1} unit={def.unit} onCommit={(v) => setSpec({ to: v })} />
          <Num label="Cases" value={spec.count} min={1} max={MAX_STUDY_CASES} step={1} onCommit={(v) => setSpec({ count: Math.round(v) })} />
          <div className="row">
            <span className="lbl">Spacing<InfoTip text="Logarithmic spacing suits ratios like NPR and ε, where each step should be a similar multiple." /></span>
            <Seg value={spec.spacing} label="Spacing" onChange={(v) => setSpec({ spacing: v })}
              options={[{ v: 'linear', label: 'LIN' }, { v: 'log', label: 'LOG' }]} />
          </div>
          <div className="chips study-values">
            {values.map((v, k) => <span key={k} className="chip static">{def.fmt(v)}</span>)}
          </div>

          <div className="subhead">Solver per case</div>
          <div className="row">
            <span className="lbl">Mesh<InfoTip text="FAST is fine for comparing plume shapes. Use FINE when you want thrust numbers to trust to about a percent." /></span>
            <Seg value={spec.mesh} label="Mesh" onChange={(v: StudyMesh) => setSpec({ mesh: v })}
              options={(Object.keys(MESH_PRESETS) as StudyMesh[]).map((k) => ({ v: k, label: k.toUpperCase() }))} />
          </div>
          <Num label="Max iterations" value={spec.maxIters} min={1000} max={60000} step={500} onCommit={(v) => setSpec({ maxIters: Math.round(v) })}
            tip="Hard cap per case. Most cases stop earlier, when thrust and mass flow plateau." />
          <Num label="Plateau band" value={spec.tol} min={0.0005} max={0.05} step={0.1} scale={100} unit="%"
            onCommit={(v) => setSpec({ tol: v })}
            tip="A case stops when exit thrust and mass flow stay within ± this band for 1500 iterations." />
          <div className="row">
            <span className="lbl">Parallel runs<InfoTip text={`Cases solved at the same time, each on its own CPU core. This machine reports ${CORES} cores.`} /></span>
            <Seg value={Math.min(spec.workers, MAX_WORKERS)} label="Parallel runs" onChange={(v: number) => setSpec({ workers: v })}
              options={Array.from({ length: MAX_WORKERS }, (_, k) => ({ v: k + 1, label: String(k + 1) }))} />
          </div>
          {estimate && (
            <p className="note">{values.length} case{values.length > 1 ? 's' : ''} × {(estimate.cells / 1000).toFixed(1)}k cells
              {spec.param === 'expansion' ? ' (base ε; each case meshes its own contour)' : ''}.</p>
          )}

          <div className="subhead">Base case</div>
          <div className="kv">
            <span className="k">Case</span><span className="v">{c.name}</span>
            <span className="k">Chamber</span><span className="v">{fmtP(c.operating.P0 * c.operating.throttle)}</span>
            <span className="k">Ambient</span><span className="v">{c.operating.Pa === 0 ? 'vacuum' : fmtP(c.operating.Pa)}</span>
            <span className="k">ε</span><span className="v">{fmt(c.geometry.expansionRatio, 3)}</span>
          </div>
          <p className="note">Edit the base case in the Studio tab. OPEN on a result loads that case back into the Studio.</p>
        </div>
        <div className="run-bar">
          <div className="run-buttons" style={{ gridTemplateColumns: '1fr 1fr' }}>
            <button className="btn primary" onClick={run} disabled={!resolved.geometry.ok}>{total ? 'RUN AGAIN' : 'RUN STUDY'}</button>
            <button className="btn danger" onClick={() => runner.stop()} disabled={!active}>STOP</button>
          </div>
          {total > 0 && (
            <>
              <div className="study-progress"><i style={{ width: `${(finished / total) * 100}%` }} /></div>
              <div className="note" style={{ margin: 0 }}>
                {finished}/{total} cases · {elapsed.toFixed(0)} s{active ? '' : ' · finished'}
              </div>
            </>
          )}
        </div>
      </aside>

      <section className="study-main">
        <div className="vbar" role="toolbar" aria-label="Gallery" data-tour="study-bar">
          <div className="vgroup">
            <span className="vlabel">FIELD</span>
            <select value={style.field} aria-label="Field" onChange={(e) => {
              const d = fieldDef(e.target.value as FieldId);
              setStyle({ field: d.id, colormap: d.colormap, scale: d.scale });
            }}>
              {FIELDS.map((f) => <option key={f.id} value={f.id}>{f.label}</option>)}
            </select>
            <select value={style.colormap} aria-label="Colormap" onChange={(e) => setStyle({ colormap: e.target.value as ColormapId })}>
              {COLORMAPS.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
            </select>
            <Seg value={style.scale} label="Scale" onChange={(v: ScaleKind) => setStyle({ scale: v })}
              options={[{ v: 'linear', label: 'LIN' }, { v: 'log', label: 'LOG' }, { v: 'diverging', label: 'DIV' }, { v: 'schlieren', label: 'SCH' }]} />
          </div>
          <div className="vgroup">
            <Toggle label="Sonic line" checked={style.sonic} onChange={(v) => setStyle({ sonic: v })} />
            <Toggle label="Shared colour range" checked={sharedScale} onChange={setSharedScale} />
          </div>
          <span className="spacer" />
          <div className="vgroup">
            <button className="chip" onClick={exportSheet} disabled={!total}>CONTACT SHEET (PNG)</button>
            <button className="chip" onClick={exportCsv} disabled={!done.length}>TABLE (CSV)</button>
          </div>
        </div>

        <div className="study-scroll" data-tour="study-gallery">
          {stale && <div className="note warn study-stale">The base case changed since this study ran. Run it again to compare the current design.</div>}
          {total === 0 ? (
            <div className="study-empty">
              <div className="study-empty-title">No study yet</div>
              <p>Pick what to sweep on the left, then RUN STUDY. Try <b>Altitude 0 → 30 km</b> to watch the plume go from pinched and shock-studded at sea level to wide open near vacuum.</p>
            </div>
          ) : (
            <>
              <div className="study-gallery">
                {jobs.map((job) => (
                  <figure key={`${startedAt}-${job.sc.index}`} className={`study-card ${job.status}`}>
                    <canvas ref={(el) => { if (el) canvases.current.set(job.sc.index, el); else canvases.current.delete(job.sc.index); }}
                      style={{ aspectRatio: `${1 / THUMB_ASPECT}` }} />
                    <figcaption>
                      <div className="study-card-head">
                        <span className="study-card-label">{job.sc.label}</span>
                        {job.row && (job.row.sep1D || job.row.sep2D) && <span className="study-flag" title="Wall pressure falls below a separation criterion">SEP RISK</span>}
                        {job.row?.stop === 'max-iters' && <span className="study-flag bad" title="Hit the iteration cap before thrust and mass flow settled. Raise Max iterations.">UNSETTLED</span>}
                        <span className="spacer" />
                        <button className="chip" onClick={() => openCase(job)} title="Load this case into the Studio">OPEN</button>
                      </div>
                      <div className="study-card-meta">
                        {job.row
                          ? <>F {fmtF(job.row.thrust2D)} <span className="dim">· 1D {fmtF(job.row.thrust1D)} · Δ {pct(job.row.thrust2D, job.row.thrust1D)}</span></>
                          : job.status === 'running'
                            ? <>iter {job.steps.toLocaleString()} · F {fmtF(job.thrust)}</>
                            : job.error ?? STATUS_TEXT[job.status]}
                      </div>
                    </figcaption>
                  </figure>
                ))}
              </div>
              <div className="study-colorbar">
                <span>{fd.label}{style.scale === 'log' ? ' (log)' : ''}</span>
                <i style={{ background: `linear-gradient(90deg, ${Array.from({ length: 12 }, (_, q) => colormapCss(style.colormap, q / 11)).join(',')})` }} />
                <span>{range ? `${tick(range[0], range)} – ${tick(range[1], range)} ${fd.unit}` : sharedScale ? '' : 'each case scaled to itself'}</span>
              </div>

              {rows.length > 0 && (
                <div className="study-results">
                  <div className="study-charts">
                    <div className="study-chart">
                      <div className="subhead">Thrust</div>
                      <ChartLegend series={[{ label: '2D exit plane', color: '#ffa02e' }, { label: 'Quasi-1D', color: '#8b96b5' }]} />
                      <Chart xLabel={`${ranDef.label} (${ranDef.unit})`} yLabel="kN"
                        series={[
                          { label: '2D', color: '#ffa02e', x: xs, y: rows.map((r) => r.thrust2D / 1000) },
                          { label: '1D', color: '#8b96b5', x: xs, y: rows.map((r) => r.thrust1D / 1000), dash: '4 3' },
                        ]} />
                    </div>
                    <div className="study-chart">
                      <div className="subhead">Specific impulse</div>
                      <ChartLegend series={[{ label: '2D exit plane', color: '#58a6ff' }, { label: 'Quasi-1D', color: '#8b96b5' }]} />
                      <Chart xLabel={`${ranDef.label} (${ranDef.unit})`} yLabel="s"
                        series={[
                          { label: '2D', color: '#58a6ff', x: xs, y: rows.map((r) => r.isp2D) },
                          { label: '1D', color: '#8b96b5', x: xs, y: rows.map((r) => r.isp1D), dash: '4 3' },
                        ]} />
                    </div>
                  </div>
                  <table className="tbl study-table">
                    <thead>
                      <tr>
                        <th>{ranDef.label}</th><th>Thrust 2D</th><th>Thrust 1D</th><th>Δ</th><th>Isp 2D</th><th>Isp 1D</th>
                        <th>ṁ throat</th><th>ṁ 1D</th><th>Exit M</th><th>1D regime</th><th>Separation</th><th>Iterations</th><th>Stop</th><th>Time</th>
                      </tr>
                    </thead>
                    <tbody>
                      {rows.map((r) => (
                        <tr key={r.value}>
                          <td>{r.label}</td>
                          <td className="n">{fmtF(r.thrust2D)}</td>
                          <td className="n">{fmtF(r.thrust1D)}</td>
                          <td className="n">{pct(r.thrust2D, r.thrust1D)}</td>
                          <td className="n">{fmt(r.isp2D, 3)}</td>
                          <td className="n">{fmt(r.isp1D, 3)}</td>
                          <td className={`n ${Math.abs(r.mdotThroat / r.mdot1D - 1) < 0.02 ? 'good' : 'warn'}`}>{fmt(r.mdotThroat, 4)}</td>
                          <td className="n">{fmt(r.mdot1D, 4)}</td>
                          <td className="n">{fmt(r.exitM2D, 3)}</td>
                          <td>{r.regime1D}</td>
                          <td className={r.sep1D || r.sep2D ? 'warn' : ''}>{r.sep1D || r.sep2D ? `risk (${[r.sep1D && '1D', r.sep2D && '2D'].filter(Boolean).join(', ')})` : 'none'}</td>
                          <td className="n">{r.iters.toLocaleString()}</td>
                          <td className={r.stop === 'max-iters' ? 'bad' : ''}>{STOP_TEXT[r.stop]}</td>
                          <td className="n">{r.wallSeconds.toFixed(1)} s</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  {rows.some((r) => r.stop === 'max-iters') && (
                    <p className="note bad">Cases marked UNSETTLED hit the iteration cap while thrust was still moving: their numbers still carry start-up transients. Raise Max iterations (8000 is a safe start on FAST).</p>
                  )}
                  <p className="note">Thrust is integrated over the 2D exit plane (momentum + pressure). The quasi-1D line assumes perfectly axial exit flow, so 2D sits a few percent lower: that gap is the divergence loss of the real contour. Mass flow in green is within 2 % of choked-flow theory.</p>
                </div>
              )}
            </>
          )}
        </div>
      </section>
    </div>
  );
}
