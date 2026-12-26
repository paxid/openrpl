import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { buildMesh, cellAt, meshStats } from '../physics2d/mesh';
import type { FlowState } from '../physics2d/fields';
import { fieldDef } from '../physics2d/fields';
import { classifyConvergence } from '../physics2d/analysis';
import type { Speed } from '../physics2d/sim.worker';
import {
  meshSpecOf, simConfigOf, solveHash, parseProject, runLimits, type CaseSpec, type ResolvedCase,
} from './case';
import { Runtime, type LiveFrame } from './runtime';
import { Recorder } from './recorder';
import { Viewer, type DisplayState, type Tool, type ViewerHandle } from './viewer/Viewer';
import type { View } from './viewer/fieldRenderer';
import { SetupPanel } from './SetupPanel';
import { ToolRail, ViewerToolbar } from './ViewerToolbar';
import { ShapeTool } from './viewer/ShapeTool';
import { fitView, type FitTarget } from './viewer/camera';
import { PlaybackStrip, type Playback } from './PlaybackStrip';
import { ResultsRail, type StudioStatus } from './ResultsRail';
import { AnalysisDock, sampleProbes, type ProbeTrack } from './analysis/AnalysisDock';
import { verification } from './verification';
import { reportHtml } from './report';
import { ReportOverlay } from './ReportOverlay';
import {
  exportDXF, exportFieldCSV, exportPNG, exportProject, exportSequence, exportVideo, exportVTK,
} from './exporters';
import { fmtTime } from './ui';
import './studio.css';

type Patch = (fn: (c: CaseSpec) => CaseSpec) => void;

const DISPLAY_KEY = 'openrpl-display-v1';
const PREFS_KEY = 'openrpl-studio-prefs-v1';
// one set that reads on the dark window and on the charts in both themes
const PROBE_COLORS = ['#2f86cc', '#cc6f12', '#2a9470', '#a866d6', '#d6517a', '#8a8000'];

const DEFAULT_DISPLAY: DisplayState = {
  field: 'mach', colormap: 'turbo', scale: 'linear', rangeMode: 'auto', locked: null, smooth: true,
  overlays: {
    mesh: false, sonic: true, contours: false, streamlines: false, vectors: false,
    probes: true, scaleBar: true, legend: true,
  },
  contourCount: 12,
};

function load<T>(key: string, fallback: T): T {
  try {
    const v = JSON.parse(localStorage.getItem(key) ?? 'null');
    return v && typeof v === 'object' ? { ...fallback, ...v } : fallback;
  } catch { return fallback; }
}
function save(key: string, v: unknown): void {
  try { localStorage.setItem(key, JSON.stringify(v)); } catch { /* storage blocked */ }
}

const nextFrame = () => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r())));

interface Snapshot {
  rho: Float32Array; mu: Float32Array; mv: Float32Array; E: Float32Array;
  t: number; steps: number;
}

export function StudioView({ c, patch, resolved }: { c: CaseSpec; patch: Patch; resolved: ResolvedCase }) {
  const rtRef = useRef<Runtime | null>(null);
  if (!rtRef.current) rtRef.current = new Runtime();
  const rt = rtRef.current;
  const recorder = useRef(new Recorder()).current;
  const handle = useRef<ViewerHandle | null>(null);
  const viewerBox = useRef<HTMLDivElement>(null);
  const probes = useRef<ProbeTrack[]>([]);
  const probeId = useRef(1);
  const snaps = useRef<Snapshot[]>([]);
  const snapSlot = useRef(0);
  const cRef = useRef(c); cRef.current = c;
  const clickedRef = useRef<Element | null>(null); // last control pressed with a pointer

  const [display, setDisplayState] = useState<DisplayState>(() => {
    const d = load(DISPLAY_KEY, DEFAULT_DISPLAY);
    return { ...d, overlays: { ...DEFAULT_DISPLAY.overlays, ...d.overlays } };
  });
  const setDisplay = useCallback((p: Partial<DisplayState>) => {
    setDisplayState((d) => { const n = { ...d, ...p }; save(DISPLAY_KEY, n); return n; });
  }, []);
  const [prefs, setPrefsState] = useState(() => load(PREFS_KEY, { autoRun: true, speed: 2 as Speed, unit: 'ms' as 'ms' | 's' }));
  const setPrefs = (p: Partial<typeof prefs>) => setPrefsState((x) => { const n = { ...x, ...p }; save(PREFS_KEY, n); return n; });
  const [view, setView] = useState<View | null>(null);
  const [tool, setToolState] = useState<Tool>('pan');
  const [line, setLine] = useState<[[number, number], [number, number]] | null>(null);
  const [pb, setPbState] = useState<Playback>({ live: true, index: 0, playing: false, loop: true, fps: 15 });
  const setPb = useCallback((p: Partial<Playback>) => setPbState((x) => ({ ...x, ...p })), []);
  const [presentation, setPresentation] = useState(false);
  const [report, setReport] = useState<string | null>(null);
  const closeReport = useCallback(() => setReport(null), []);
  const [tick, setTick] = useState(0);
  const [aTick, setATick] = useState(0);
  const [metaVer, setMetaVer] = useState(0);
  const [, setProbeVer] = useState(0);
  const [busy, setBusy] = useState<string | null>(null);
  const [rangeShown, setRangeShown] = useState<[number, number]>([0, 1]);

  // --- mesh: rebuilt only when geometry-affecting inputs change --------------
  const sizedByPerformance = c.sizing.mode !== 'throat';
  const meshKey = JSON.stringify({
    g: c.geometry, s: c.sizing, m: c.mesh,
    gas: sizedByPerformance ? c.gas : null,
    op: sizedByPerformance ? [c.operating.P0, c.operating.Pa] : null,
  });
  const geomRef = useRef(resolved.geometry); geomRef.current = resolved.geometry;
  const mesh = useMemo(() => {
    const g = geomRef.current;
    return g.ok ? buildMesh(g.profile, meshSpecOf(cRef.current)) : null;
  }, [meshKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const stats = useMemo(() => {
    const g = geomRef.current;
    return mesh && g.ok ? meshStats(mesh, g.profile.xThroat) : null;
  }, [mesh]);
  const memMB = stats ? (stats.cells * 30 * 4) / 2 ** 20 : 0;
  const hash = solveHash(c);

  // --- run control ------------------------------------------------------------
  const startRun = useCallback((auto: boolean) => {
    const cc = cRef.current;
    if (!mesh) return;
    recorder.reset(mesh.nx * mesh.ny, cc.solver.mode);
    for (const p of probes.current) { p.t = []; p.mach = []; p.p = []; p.T = []; }
    snaps.current = [];
    setPb({ live: true, playing: false });
    rt.start(mesh, simConfigOf(cc), {
      cfl: cc.solver.cfl, ...runLimits(cc), tolOrders: cc.solver.tolOrders, backend: cc.solver.backend,
    }, solveHash(cc), auto);
    rt.setSpeed(prefs.speed);
  }, [mesh, rt, recorder, setPb, prefs.speed]);

  // frames → recorder, probes, throttled renders
  useEffect(() => {
    let lastView = 0, lastAnalysis = 0;
    let trailing: ReturnType<typeof setTimeout> | null = null;
    const takeSnapshot = (f: LiveFrame) => {
      const n = f.rho.length;
      const slot = (snapSlot.current = (snapSlot.current + 1) % 2);
      let s = snaps.current[slot];
      if (!s || s.rho.length !== n) {
        s = { rho: new Float32Array(n), mu: new Float32Array(n), mv: new Float32Array(n), E: new Float32Array(n), t: 0, steps: 0 };
        snaps.current[slot] = s;
      }
      s.rho.set(f.rho); s.mu.set(f.mu); s.mv.set(f.mv); s.E.set(f.E);
      s.t = f.t; s.steps = f.steps;
    };
    const flush = () => {
      const f = rt.latest;
      if (!f) return;
      takeSnapshot(f);
      lastView = performance.now();
      setTick((x) => x + 1);
      if (lastView - lastAnalysis > 240) { lastAnalysis = lastView; setATick((x) => x + 1); }
    };
    const unsub = rt.subscribe((kind) => {
      if (kind === 'meta') { setMetaVer((x) => x + 1); return; }
      const f = rt.latest, meta = rt.meta;
      if (!f || !meta) { setTick((x) => x + 1); return; }
      recorder.offer(f.t, f.steps, meta.cfg.gamma, f.rho, f.mu, f.mv, f.E);
      if (probes.current.length) {
        sampleProbes(stateOf(meta, f, f), probes.current, (z, r) => cellAt(meta.mesh, z, r), cRef.current.solver.mode);
      }
      if (trailing) { clearTimeout(trailing); trailing = null; }
      if (performance.now() - lastView > 66) flush();
      else trailing = setTimeout(flush, 70);
    });
    return () => { unsub(); if (trailing) clearTimeout(trailing); };
  }, [rt, recorder]);

  useEffect(() => () => rt.dispose(), [rt]);

  // auto-run: start on mount and restart after case edits (debounced)
  useEffect(() => {
    if (!prefs.autoRun || !mesh) return;
    const meta = rt.meta;
    if (meta && meta.caseHash === hash && meta.mesh === mesh) return;
    const id = setTimeout(() => startRun(true), meta ? 400 : 50);
    return () => clearTimeout(id);
  }, [hash, mesh, prefs.autoRun, rt, startRun]);

  // live throttle: the running solver follows chamber pressure without restarting
  useEffect(() => {
    const meta = rt.meta;
    if (meta && meta.caseHash === solveHash(cRef.current)) rt.setP0(c.operating.P0 * c.operating.throttle);
  }, [c.operating.throttle, c.operating.P0, rt]);

  // live stopping criteria: a longer run length extends the current run (and
  // resumes it if it had stopped on the old limit)
  const lim = runLimits(c);
  useEffect(() => {
    const meta = rt.meta;
    if (!meta || meta.caseHash !== solveHash(cRef.current)) return;
    if (meta.settings.maxIters === lim.maxIters && meta.settings.endTime === lim.endTime) return;
    rt.setLimits(lim.maxIters, lim.endTime);
    const f = rt.latest;
    if (meta.status === 'done' && meta.doneReason !== 'converged' && f
      && f.steps < lim.maxIters && f.t < lim.endTime) rt.setRunning(true);
  }, [lim.maxIters, lim.endTime, rt]);

  // playback timer
  useEffect(() => {
    if (!pb.playing) return;
    const id = setInterval(() => {
      setPbState((p) => {
        const n = recorder.frames.length;
        if (n < 2) return { ...p, playing: false };
        const next = p.index + 1;
        if (next >= n) return p.loop ? { ...p, index: 0 } : { ...p, playing: false, index: n - 1 };
        return { ...p, index: next };
      });
    }, 1000 / pb.fps);
    return () => clearInterval(id);
  }, [pb.playing, pb.fps, recorder]);

  // --- displayed frame --------------------------------------------------------
  const meta = rt.meta;
  const frame: FlowState | null = useMemo(() => {
    if (!meta) return null;
    const n = meta.mesh.nx * meta.mesh.ny;
    if (!pb.live && recorder.frames.length > 0) {
      const i = Math.min(pb.index, recorder.frames.length - 1);
      const arr = { rho: new Float32Array(n), mu: new Float32Array(n), mv: new Float32Array(n), E: new Float32Array(n) };
      const f = recorder.read(i, meta.cfg.gamma, arr.rho, arr.mu, arr.mv, arr.E);
      return f ? stateOf(meta, arr, f) : null;
    }
    const s = snaps.current[snapSlot.current];
    return s && s.rho.length === n ? stateOf(meta, s, s) : null;
  }, [meta, tick, pb.live, pb.index, recorder]); // eslint-disable-line react-hooks/exhaustive-deps

  // analysis runs at a lower rate than the viewer
  const analysisFrame = useMemo(() => frame, [aTick, pb.live, pb.index, metaVer]); // eslint-disable-line react-hooks/exhaustive-deps
  const ver = useMemo(() => (analysisFrame ? verification(analysisFrame, resolved) : null), [analysisFrame, resolved]);
  const latest = rt.latest;
  const residualHistory = latest?.residualHistory ?? [];
  const conv = classifyConvergence(residualHistory, c.solver.mode, c.solver.tolOrders);
  const stale = !!meta && meta.caseHash !== hash;
  const status: StudioStatus = meta ? meta.status : 'idle';

  // --- interactions -------------------------------------------------------------
  // A run that reached its end time or iteration cap can continue for another
  // chunk of the same length; a converged or stale run starts over.
  const canContinue = !!meta && !stale && status === 'done' && meta.doneReason !== 'converged';
  const onRun = () => {
    if (canContinue && meta) {
      const lim = runLimits(c);
      const t = latest?.t ?? 0, steps = latest?.steps ?? 0;
      rt.setLimits(
        Number.isFinite(lim.maxIters) ? steps + lim.maxIters : Infinity,
        Number.isFinite(lim.endTime) ? t + lim.endTime : Infinity,
      );
      rt.setRunning(true);
      return;
    }
    if (!meta || stale || status === 'done' || status === 'error') startRun(true);
    else rt.setRunning(true);
  };
  const onPause = () => rt.setRunning(false);
  const onStep = () => {
    if (!meta) { startRun(false); return; }
    rt.step(c.solver.mode === 'steady' ? 50 : 10);
  };
  // Shape works close up on the wall; leaving it returns to the plume.
  const toolRef = useRef(tool); toolRef.current = tool;
  const setTool = useCallback((t: Tool) => {
    if (t === toolRef.current) return;
    if (t === 'shape') {
      if (mesh) setView(fitView('nozzle', mesh));
      handle.current?.stage?.scrollIntoView({ block: 'nearest' });
    } else if (toolRef.current === 'shape') setView(null);
    setToolState(t);
  }, [mesh]);
  const onFit = (t: FitTarget) => {
    // null is the default framing, so it follows the engine when its size changes
    setView(!mesh || t === 'plume' ? null : fitView(t, mesh));
  };
  const onProbe = (z: number, r: number) => {
    if (probes.current.length >= 6) probes.current.shift();
    const id = probeId.current++;
    probes.current.push({ id, z, r, color: PROBE_COLORS[(id - 1) % PROBE_COLORS.length], t: [], mach: [], p: [], T: [] });
    setProbeVer((x) => x + 1);
  };
  const onFullscreen = () => {
    const el = viewerBox.current;
    if (!el) return;
    if (document.fullscreenElement) void document.exitFullscreen();
    else void el.requestFullscreen?.();
  };

  useEffect(() => {
    const onPointer = (e: PointerEvent) => { clickedRef.current = (e.target as Element).closest?.('button, a') ?? null; };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Tab') clickedRef.current = null;
      const el = e.target as HTMLElement;
      const tag = el.tagName;
      if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA' || e.metaKey || e.ctrlKey) return;
      if (document.querySelector('dialog[open], .tour')) return;
      if (e.key === ' ') {
        // a control reached with Tab keeps its own Space; one that was clicked does not
        if ((tag === 'BUTTON' || tag === 'A') && el !== clickedRef.current) return;
        e.preventDefault();
        if (rt.meta?.status === 'running') rt.setRunning(false);
        else if (rt.meta && rt.meta.status === 'paused') rt.setRunning(true);
        else startRun(true);
      } else if (e.key === 'p' || e.key === 'P') setTool('probe');
      else if (e.key === 'l' || e.key === 'L') setTool('line');
      else if (e.key === 's' || e.key === 'S') setTool('shape');
      else if (e.key === 'Escape') { setTool('pan'); setPresentation(false); }
      else if (e.key === 'f' || e.key === 'F') setView(null);
    };
    window.addEventListener('pointerdown', onPointer, true);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('pointerdown', onPointer, true);
      window.removeEventListener('keydown', onKey);
    };
  }, [rt, startRun, setTool]);

  // --- exports ------------------------------------------------------------------
  const field = display.field;
  const renderAt = async (i: number) => {
    setPbState((p) => ({ ...p, live: false, playing: false, index: i }));
    await nextFrame();
    return handle.current?.compose() ?? null;
  };
  const withBusy = async (label: string, job: () => Promise<unknown>) => {
    const wasLive = pb.live;
    setBusy(label);
    try { await job(); } catch (err) { setBusy(`Export failed: ${String(err)}`); setTimeout(() => setBusy(null), 4000); return; }
    finally { if (wasLive) setPb({ live: true }); }
    setBusy(null);
  };
  const exports = {
    png: () => { void exportPNG(handle.current?.compose() ?? null, c.name, field); },
    sequence: () => void withBusy('Exporting frames…', () =>
      exportSequence(recorder.frames.length, renderAt, c.name, field,
        (d) => setBusy(`Exporting frames… ${d}/${recorder.frames.length}`))),
    video: () => void withBusy('Recording video…', () =>
      exportVideo(recorder.frames.length, renderAt, pb.fps, c.name, field,
        (d) => setBusy(`Recording video… ${d}/${recorder.frames.length}`))),
    vtk: () => { if (frame) exportVTK(frame, c.name); },
    fieldCsv: () => { if (frame) exportFieldCSV(frame, c.name); },
    project: () => exportProject(c),
    report: () => {
      const img = handle.current?.compose() ?? null;
      setReport(reportHtml({
        c, resolved, frame, meta: rt.meta, stats, convergence: conv.label,
        image: frame && img ? img.toDataURL('image/png') : null,
        fieldLabel: fieldDef(display.field).label, generated: new Date(),
      }));
    },
    openProject: (file: File) => {
      void file.text().then((text) => {
        const parsed = parseProject(text);
        if (parsed) patch(() => parsed);
        else { setBusy('Not an OpenRPL project file'); setTimeout(() => setBusy(null), 3000); }
      });
    },
    dxf: () => { if (resolved.polyline.length) exportDXF(resolved.polyline, c.name); },
  };

  // --- HUD and messages --------------------------------------------------------
  const def = fieldDef(display.field);
  const hud = frame ? {
    clock: c.solver.mode === 'transient' ? fmtTime(frame.t, prefs.unit) : `iteration ${frame.steps.toLocaleString()}`,
    sub: [def.label, `${(frame.mesh.nx * frame.mesh.ny / 1000).toFixed(1)}k cells`, latest?.stepsPerSec ? `${latest.stepsPerSec.toFixed(0)} steps/s` : '', pb.live ? '' : 'playback'].filter(Boolean).join(', '),
  } : null;
  let message: string | undefined;
  let messageKind: 'info' | 'bad' = 'info';
  if (!resolved.geometry.ok) { message = `Invalid geometry: ${resolved.geometry.error}`; messageKind = 'bad'; }
  else if (meta?.status === 'error') { message = `Solver error: ${meta.error}`; messageKind = 'bad'; }
  else if (!meta) message = prefs.autoRun ? 'Starting solver…' : 'Press Run, or the space bar, to start the solver.';
  else if (!frame) message = 'Initializing solver…';

  const banner = stale && !prefs.autoRun ? (
    <div className="stale-banner" role="status">The case changed since this run.
      <button className="chip" onClick={() => startRun(true)}>Run again</button></div>
  ) : undefined;

  return (
    <div className={`studio${presentation ? ' presentation' : ''}`}>
      <SetupPanel c={c} patch={patch} resolved={resolved} stats={stats} memMB={memMB}
        shaping={tool === 'shape'} onShape={() => setTool('shape')}
        run={{
          status, canContinue, autoRun: prefs.autoRun, speed: prefs.speed,
          onRun, onPause, onStep, onRestart: () => startRun(true),
          setAutoRun: (v) => setPrefs({ autoRun: v }),
          setSpeed: (s) => { setPrefs({ speed: s }); rt.setSpeed(s); },
        }} />
      <section className="viewer" ref={viewerBox} aria-label="Flowfield viewer">
        <ViewerToolbar display={display} setDisplay={setDisplay} presentation={presentation}
          setPresentation={setPresentation} onFullscreen={onFullscreen} exports={exports}
          canSequence={recorder.frames.length > 1 && !busy} busy={busy} rangeShown={rangeShown} />
        <ToolRail tool={tool} setTool={setTool} onFit={onFit} onZoom={(f) => handle.current?.zoom(f)} />
        <Viewer mesh={frame?.mesh ?? mesh} frame={frame} display={display} view={view} setView={setView}
          tool={tool} probes={probes.current} onProbe={onProbe} line={line} onLine={(a, b) => setLine([a, b])}
          hud={hud} message={message} messageKind={messageKind} banner={banner} body={c.mesh.body}
          shape={(vt) => <ShapeTool vt={vt} c={c} resolved={resolved} patch={patch} onDone={() => setTool('pan')} />}
          handleRef={handle} onRendered={(info) => {
            if (info.range[0] !== rangeShown[0] || info.range[1] !== rangeShown[1]) setRangeShown(info.range);
          }} />
        <PlaybackStrip pb={pb} setPb={setPb} count={recorder.frames.length}
          frameLabel={frame ? { t: frame.t, steps: frame.steps } : null}
          unit={prefs.unit} setUnit={(u) => setPrefs({ unit: u })}
          memMB={recorder.bytesUsed / 2 ** 20} budgetMB={recorder.budgetBytes / 2 ** 20} mode={c.solver.mode} />
      </section>
      <ResultsRail c={c} resolved={resolved} meta={meta} status={status} conv={conv} ver={ver} stats={stats}
        stale={stale} t={frame?.t ?? 0} steps={frame?.steps ?? 0}
        stepsPerSec={latest?.stepsPerSec ?? 0} simRate={latest?.simRate ?? 0} unit={prefs.unit} playback={!pb.live} />
      <AnalysisDock c={c} resolved={resolved} meta={meta} frame={analysisFrame}
        residualHistory={residualHistory} residualStride={latest?.residualStride ?? 1}
        stats={stats} memMB={memMB} probes={probes.current}
        onRemoveProbe={(id) => { probes.current = probes.current.filter((p) => p.id !== id); setProbeVer((x) => x + 1); }}
        onClearProbes={() => { probes.current = []; setProbeVer((x) => x + 1); }}
        line={line} stale={stale} stepsPerSec={latest?.stepsPerSec ?? 0} simRate={latest?.simRate ?? 0} />
      {report && <ReportOverlay html={report} name={c.name} onClose={closeReport} />}
    </div>
  );
}

function stateOf(
  meta: NonNullable<Runtime['meta']>,
  arr: { rho: Float32Array; mu: Float32Array; mv: Float32Array; E: Float32Array },
  when: { t: number; steps: number },
): FlowState {
  return {
    mesh: meta.mesh, rho: arr.rho, mu: arr.mu, mv: arr.mv, E: arr.E,
    gamma: meta.cfg.gamma, R: meta.cfg.R, Pa: meta.ambient, Ta: meta.cfg.Ta,
    P0: meta.cfg.P0, T0: meta.cfg.T0, t: when.t, steps: when.steps,
  };
}
