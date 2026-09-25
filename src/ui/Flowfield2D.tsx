import { useEffect, useRef, useState } from 'react';
import type { GeometryResult, Profile } from '../physics/geometry';
import { RU } from '../physics/gas';
import { MIN_AMBIENT_P, type Grid2D, type SimConfig } from '../physics2d/euler2d';
import { buildGrid } from '../physics2d/nozzleGrid';
import type { FieldName, FramePayload, WorkerCommand } from '../physics2d/sim.worker';
import { turboRGB, infernoRGB, pressureRGB } from './colormap';
import type { GasState } from './ControlPanel';

type Quality = 'fast' | 'fine' | 'ultra';
type FlowModel = 'euler' | 'viscous';

interface Props { geometry: GeometryResult; gas: GasState; throttle: number }

interface ViewWindow { z0: number; span: number }
interface CanvasSize { w: number; h: number; dpr: number }

interface Bundle {
  grid: Grid2D; cfg: SimConfig; profile: Profile;
  worker: Worker;
  off: HTMLCanvasElement; img: ImageData;
  domainZ0: number; domainLen: number;
  lastFrame: { steps: number; wall: number; sps: number };
  latest: FramePayload | null;
}

// Grid aspect matches the canvas aspect, so at FIT the entire visible box is
// simulated fluid — no dead letterbox bands above/below the engine.
const QUALITY: Record<Quality, { nx: number; ny: number }> = {
  fast: { nx: 288, ny: 74 },
  fine: { nx: 400, ny: 103 },
  ultra: { nx: 544, ny: 140 },
};
const PLUME_FRACTION = 5.0;   // long domain: watch the jet run far past the exit
const DEFAULT_ASPECT = 620 / 1200; // canvas height/width before the first measurement
const PRESSURE_DECADES = 1.5; // ± decades of log10(p/Pa) across the diverging palette
const BODY_RGB: [number, number, number] = [42, 51, 82];

// Engineering-drawing section hatch: marks the engine as cut solid material,
// readable against every field palette.
let hatchCache: CanvasPattern | null = null;
function bodyHatch(ctx: CanvasRenderingContext2D): CanvasPattern | null {
  if (hatchCache) return hatchCache;
  const tile = document.createElement('canvas');
  tile.width = 10; tile.height = 10;
  const t = tile.getContext('2d')!;
  t.fillStyle = `rgb(${BODY_RGB[0]},${BODY_RGB[1]},${BODY_RGB[2]})`;
  t.fillRect(0, 0, 10, 10);
  t.strokeStyle = 'rgba(139, 150, 181, 0.45)';
  t.lineWidth = 1;
  t.beginPath();
  t.moveTo(-1, 11); t.lineTo(11, -1);
  t.moveTo(-1, 1); t.lineTo(1, -1);
  t.moveTo(9, 11); t.lineTo(11, 9);
  t.stroke();
  hatchCache = ctx.createPattern(tile, 'repeat');
  return hatchCache;
}

// 256-entry colormap LUTs: ~10x cheaper than per-pixel polynomial evaluation.
const LUTS: Record<'turbo' | 'inferno' | 'pressure', Uint8Array> = (() => {
  const make = (fn: (t: number) => [number, number, number]) => {
    const lut = new Uint8Array(768);
    for (let i = 0; i < 256; i++) {
      const [r, g, b] = fn(i / 255);
      lut[i * 3] = r; lut[i * 3 + 1] = g; lut[i * 3 + 2] = b;
    }
    return lut;
  };
  return { turbo: make(turboRGB), inferno: make(infernoRGB), pressure: make(pressureRGB) };
})();

export function Flowfield2D({ geometry, gas, throttle }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const bundleRef = useRef<Bundle | null>(null);
  const viewRef = useRef<ViewWindow | null>(null); // null = fit full domain
  const dragRef = useRef<{ x: number; z0: number } | null>(null);
  const meshRef = useRef(false);
  const modelRef = useRef<FlowModel>('euler');
  const unitRef = useRef<'ms' | 's'>('ms');
  const stageRef = useRef<HTMLDivElement>(null);
  const sizeRef = useRef<CanvasSize>({ w: 1200, h: 620, dpr: 1 });
  const [zoomed, setZoomed] = useState(false);
  // Grid radial extent tracks the panel's aspect in coarse buckets; crossing a
  // bucket rebuilds the grid so FIT always shows simulated fluid edge to edge.
  const [aspectKey, setAspectKey] = useState(0);
  const aspectKeyRef = useRef(0);

  const [running, setRunning] = useState(true);
  const [field, setField] = useState<FieldName>('mach');
  const [quality, setQuality] = useState<Quality>('fast');
  const [speed, setSpeed] = useState<1 | 2 | 4>(1);
  const [model, setModel] = useState<FlowModel>('euler');
  const [showMesh, setShowMesh] = useState(false);
  const [timeUnit, setTimeUnit] = useState<'ms' | 's'>('ms');
  meshRef.current = showMesh;
  modelRef.current = model;
  unitRef.current = timeUnit;

  const post = (cmd: WorkerCommand) => bundleRef.current?.worker.postMessage(cmd);

  // (Re)build grid + worker. Throttle/P0 changes are posted live instead.
  const gasKey = `${gas.gamma}|${gas.Tc}|${gas.mw}|${gas.Pa}|${quality}|${model}`;
  useEffect(() => {
    if (!geometry.ok) { bundleRef.current = null; return; }
    const { nx, ny } = QUALITY[quality];
    const p = geometry.profile;
    const rMaxWall = Math.max(...Array.from(p.r));
    const domainLen = (p.x[p.n - 1] - p.x[0]) * (1 + PLUME_FRACTION);
    // size the radial extent to the panel so FIT fills it with simulated fluid
    const st = stageRef.current?.getBoundingClientRect();
    const measured = st && st.width > 0 && st.height > 0 ? st.height / st.width : DEFAULT_ASPECT;
    const aspect = aspectBucket(measured);
    aspectKeyRef.current = aspect;
    const rLenTarget = (domainLen * aspect) / 2; // fill the canvas at FIT
    const grid = buildGrid(p, {
      nx, ny, plumeFraction: PLUME_FRACTION,
      rMargin: Math.max(1.4, rLenTarget / rMaxWall),
    });
    const cfg: SimConfig = {
      gamma: gas.gamma, R: RU / gas.mw, P0: gas.P0 * throttle, T0: gas.Tc,
      Pa: gas.Pa, Ta: 300,
      viscous: model === 'viscous',
      kinematicViscosity: 1.5e-3,
      prandtl: 0.72,
    };
    const worker = new Worker(
      new URL('../physics2d/sim.worker.ts', import.meta.url), { type: 'module' },
    );
    const off = document.createElement('canvas');
    off.width = nx; off.height = 2 * ny;
    const bundle: Bundle = {
      grid, cfg, profile: geometry.profile, worker,
      off, img: new ImageData(nx, 2 * ny),
      domainZ0: grid.z0, domainLen: nx * grid.dz,
      lastFrame: { steps: 0, wall: performance.now(), sps: 0 },
      latest: null,
    };
    bundleRef.current = bundle;
    viewRef.current = null; // fit
    worker.onmessage = (e: MessageEvent<FramePayload>) => {
      if (e.data.type !== 'frame') return;
      const cvs = canvasRef.current;
      if (cvs && bundleRef.current === bundle) {
        const now = performance.now();
        const dSteps = e.data.steps - bundle.lastFrame.steps;
        const dWall = (now - bundle.lastFrame.wall) / 1000;
        if (dSteps > 0 && dWall > 0.2) {
          bundle.lastFrame = { steps: e.data.steps, wall: now, sps: dSteps / dWall };
        }
        const previous = bundle.latest;
        bundle.latest = e.data;
        draw(bundle, cvs, sizeRef.current, e.data, viewRef.current, meshRef.current, modelRef.current, unitRef.current);
        const recycle = previous?.data;
        if (recycle) {
          worker.postMessage(
            { type: 'frame-ready', recycle } satisfies WorkerCommand,
            [recycle],
          );
        } else {
          worker.postMessage({ type: 'frame-ready' } satisfies WorkerCommand);
        }
      }
    };
    worker.postMessage({ type: 'init', grid, cfg } satisfies WorkerCommand);
    return () => worker.terminate();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [geometry, gasKey, aspectKey]);

  // Live throttle into the running simulation.
  useEffect(() => { post({ type: 'p0', value: gas.P0 * throttle }); }, [gas.P0, throttle]);
  useEffect(() => { post({ type: 'running', value: running }); }, [running]);
  useEffect(() => { post({ type: 'field', value: field }); }, [field]);
  useEffect(() => { post({ type: 'speed', value: speed }); }, [speed]);

  // Match the canvas bitmap to its on-screen box (and device pixel ratio) so
  // the flowfield is never stretched or blurred, whatever the panel's shape.
  useEffect(() => {
    const stage = stageRef.current, cvs = canvasRef.current;
    if (!stage || !cvs) return;
    const fit = () => {
      const r = stage.getBoundingClientRect();
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const w = Math.max(1, Math.round(r.width)), h = Math.max(1, Math.round(r.height));
      sizeRef.current = { w, h, dpr };
      cvs.width = Math.round(w * dpr);
      cvs.height = Math.round(h * dpr);
      redraw();
      const key = aspectBucket(h / w);
      window.clearTimeout(rebuildTimer);
      if (key !== aspectKeyRef.current) {
        rebuildTimer = window.setTimeout(() => setAspectKey(key), 450);
      }
    };
    let rebuildTimer = 0;
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(stage);
    return () => { ro.disconnect(); window.clearTimeout(rebuildTimer); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [geometry.ok]);

  // Wheel zoom (non-passive so we can stop the page from scrolling).
  useEffect(() => {
    const cvs = canvasRef.current;
    if (!cvs) return;
    const onWheel = (e: WheelEvent) => {
      const B = bundleRef.current;
      if (!B) return;
      e.preventDefault();
      const rect = cvs.getBoundingClientRect();
      const fx = (e.clientX - rect.left) / rect.width;
      const cur = viewRef.current ?? { z0: B.domainZ0, span: B.domainLen };
      const zA = cur.z0 + fx * cur.span;
      const f = Math.exp(e.deltaY * 0.0015);
      const span = clampSpan(B, cur.span * f);
      const z0 = clampZ0(B, zA - fx * span, span);
      viewRef.current = span >= B.domainLen ? null : { z0, span };
      setZoomed(viewRef.current !== null);
      redraw();
    };
    cvs.addEventListener('wheel', onWheel, { passive: false });
    return () => cvs.removeEventListener('wheel', onWheel);
  }, [geometry.ok]);

  const redraw = () => {
    const B = bundleRef.current, cvs = canvasRef.current;
    if (B?.latest && cvs) {
      draw(B, cvs, sizeRef.current, B.latest, viewRef.current, meshRef.current, modelRef.current, unitRef.current);
    }
  };

  const zoomBy = (f: number) => {
    const B = bundleRef.current;
    if (!B) return;
    const cur = viewRef.current ?? { z0: B.domainZ0, span: B.domainLen };
    const center = cur.z0 + cur.span / 2;
    const span = clampSpan(B, cur.span * f);
    const z0 = clampZ0(B, center - span / 2, span);
    viewRef.current = span >= B.domainLen ? null : { z0, span };
    setZoomed(viewRef.current !== null);
    redraw();
  };

  const onPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const B = bundleRef.current;
    if (!B || !viewRef.current) return; // nothing to pan when fitted
    (e.target as Element).setPointerCapture?.(e.pointerId);
    dragRef.current = { x: e.clientX, z0: viewRef.current.z0 };
  };
  const onPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const B = bundleRef.current, d = dragRef.current, v = viewRef.current;
    const cvs = canvasRef.current;
    if (!B || !d || !v || !cvs) return;
    const rect = cvs.getBoundingClientRect();
    const dz = (-(e.clientX - d.x) / rect.width) * v.span;
    viewRef.current = { z0: clampZ0(B, d.z0 + dz, v.span), span: v.span };
    redraw();
  };

  return (
    <div className="flowfield">
      <div className="flow-bar">
        <div className="flow-group">
          <button className={running ? 'active' : ''} onClick={() => setRunning(!running)}>
            {running ? 'PAUSE' : 'RUN'}
          </button>
          <button onClick={() => post({ type: 'reset' })}>RESET</button>
        </div>
        <div className="flow-group">
          <span className="flow-label">MODEL</span>
          <div className="seg">
            <button className={model === 'euler' ? 'active' : ''} onClick={() => setModel('euler')}>
              EULER
            </button>
            <button className={model === 'viscous' ? 'active' : ''} onClick={() => setModel('viscous')}>
              VISCOUS-LITE
            </button>
          </div>
        </div>
        <div className="flow-group">
          <span className="flow-label">FIELD</span>
          <div className="seg">
            {(['mach', 'pressure', 'temperature'] as FieldName[]).map((f) => (
              <button key={f} className={field === f ? 'active' : ''} onClick={() => setField(f)}>
                {f === 'temperature' ? 'TEMP' : f.toUpperCase()}
              </button>
            ))}
          </div>
        </div>
        <div className="flow-group">
          <span className="flow-label">GRID</span>
          <div className="seg">
            {(['fast', 'fine', 'ultra'] as Quality[]).map((q) => (
              <button key={q} className={quality === q ? 'active' : ''} onClick={() => setQuality(q)}>
                {q.toUpperCase()}
              </button>
            ))}
          </div>
          <button className={showMesh ? 'active' : ''} onClick={() => {
            setShowMesh((value) => !value);
            requestAnimationFrame(redraw);
          }}>MESH</button>
        </div>
        <div className="flow-group">
          <span className="flow-label">SPEED</span>
          <div className="seg">
            {([1, 2, 4] as const).map((sp) => (
              <button key={sp} className={speed === sp ? 'active' : ''} onClick={() => setSpeed(sp)}>
                {sp}×
              </button>
            ))}
          </div>
        </div>
        <div className="flow-group">
          <span className="flow-label">CLOCK</span>
          <div className="seg">
            {(['ms', 's'] as const).map((u) => (
              <button key={u} className={timeUnit === u ? 'active' : ''}
                onClick={() => { setTimeUnit(u); requestAnimationFrame(redraw); }}>
                {u.toUpperCase()}
              </button>
            ))}
          </div>
        </div>
        <div className="flow-group">
          <span className="flow-label">VIEW</span>
          <div className="seg">
            <button onClick={() => zoomBy(1.6)} aria-label="Zoom out">−</button>
            <button onClick={() => zoomBy(1 / 1.6)} aria-label="Zoom in">+</button>
            <button onClick={() => { viewRef.current = null; setZoomed(false); redraw(); }}>FIT</button>
          </div>
          <span className="flow-note">
            scroll to zoom{zoomed ? ' · drag to pan' : ''}
            {gas.Pa < MIN_AMBIENT_P ? ` · ambient clamped to ${MIN_AMBIENT_P} Pa` : ''}
          </span>
        </div>
      </div>
      {geometry.ok ? (
        <div className="flow-stage" ref={stageRef}>
          <canvas
            ref={canvasRef} className={`flow-canvas${zoomed ? ' pannable' : ''}`}
            onPointerDown={onPointerDown} onPointerMove={onPointerMove}
            onPointerUp={() => { dragRef.current = null; }}
          />
        </div>
      ) : (
        <div className="flow-invalid">INVALID GEOMETRY — fix the contour in DESIGN view</div>
      )}
    </div>
  );
}

const aspectBucket = (a: number): number =>
  Math.round(Math.min(1.1, Math.max(0.3, a)) * 8) / 8;

const clampSpan = (B: Bundle, span: number): number =>
  Math.min(B.domainLen, Math.max(8 * B.grid.dz, span));
const clampZ0 = (B: Bundle, z0: number, span: number): number =>
  Math.min(B.domainZ0 + B.domainLen - span, Math.max(B.domainZ0, z0));

function draw(
  B: Bundle, cvs: HTMLCanvasElement, size: CanvasSize, frame: FramePayload,
  view: ViewWindow | null, showMesh: boolean, model: FlowModel,
  timeUnit: 'ms' | 's' = 'ms',
): void {
  const { grid, cfg, profile, off, img } = B;
  const { nx, ny } = grid;
  const { w: W, h: H, dpr } = size;
  const buf = new Float32Array(frame.data);
  const field = frame.field;

  const paEff = Math.max(cfg.Pa, MIN_AMBIENT_P);
  // Pressure: symmetric log around ambient — t = 0.5 ± log10(p/Pa)/decades.
  // Ambient sits on the palette's neutral center; compressions go warm,
  // rarefactions go blue, the chamber saturates at the cream end.
  const scale = (v: number): number => {
    if (field === 'mach') return v / 5;
    if (field === 'pressure') {
      const d = Math.log10(Math.max(v, 1e-2) / paEff) / PRESSURE_DECADES;
      return 0.5 + 0.5 * Math.max(-1, Math.min(1, d));
    }
    return v / cfg.T0;
  };
  const lut = field === 'mach' ? LUTS.turbo
    : field === 'pressure' ? LUTS.pressure : LUTS.inferno;
  const ambientValue = field === 'mach' ? 0 : field === 'pressure' ? paEff : cfg.Ta;
  const ai = Math.max(0, Math.min(255, Math.round(scale(ambientValue) * 255))) * 3;
  const ambientRGB: [number, number, number] = [lut[ai], lut[ai + 1], lut[ai + 2]];

  // Paint one pixel per finite-volume cell; canvas scaling handles presentation.
  const d = img.data;
  for (let j = 0; j < ny; j++) {
    const row = j * nx;
    for (let i = 0; i < nx; i++) {
      const cell = row + i;
      let r: number, g: number, b: number;
      if (grid.solid[cell]) {
        r = BODY_RGB[0]; g = BODY_RGB[1]; b = BODY_RGB[2];
      } else {
        const v = buf[cell];
        let t = scale(v) * 255;
        if (!(t > 0)) t = 0; else if (t > 255) t = 255;
        const li = (t | 0) * 3;
        r = lut[li]; g = lut[li + 1]; b = lut[li + 2];
      }
      const yTop = ny - 1 - j, yBot = ny + j;
      let o = (yTop * nx + i) * 4;
      d[o] = r; d[o + 1] = g; d[o + 2] = b; d[o + 3] = 255;
      o = (yBot * nx + i) * 4;
      d[o] = r; d[o + 1] = g; d[o + 2] = b; d[o + 3] = 255;
    }
  }
  off.getContext('2d')!.putImageData(img, 0, 0);

  // View window in world coords (fit = whole domain). Vertical extent follows
  // the canvas aspect, so cells stay square on screen at any panel shape.
  const v = view ?? { z0: B.domainZ0, span: B.domainLen };
  const rViewHalf = (v.span * H) / W / 2;

  const ctx = cvs.getContext('2d')!;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  // beyond the simulated box: quiescent ambient far field
  ctx.fillStyle = `rgb(${ambientRGB[0]},${ambientRGB[1]},${ambientRGB[2]})`;
  ctx.fillRect(0, 0, W, H);

  const sx0 = (v.z0 - grid.z0) / grid.dz;
  const sw = v.span / grid.dz;
  const srcHalf = rViewHalf / grid.dr;
  if (srcHalf <= ny) {
    ctx.drawImage(off, sx0, ny - srcHalf, sw, 2 * srcHalf, 0, 0, W, H);
  } else {
    const dstH = H * (ny / srcHalf);
    ctx.drawImage(off, sx0, 0, sw, 2 * ny, 0, (H - dstH) / 2, W, dstH);
  }

  const px = (z: number) => ((z - v.z0) / v.span) * W;
  const py = (r: number, sign: 1 | -1) => H / 2 - sign * (r / rViewHalf) * (H / 2);

  if (showMesh) {
    ctx.strokeStyle = 'rgba(220, 227, 245, 0.12)';
    ctx.lineWidth = 1;
    const zStride = Math.max(1, Math.ceil(nx / 34));
    const rStride = Math.max(1, Math.ceil(ny / 14));
    ctx.beginPath();
    for (let i = 0; i <= nx; i += zStride) {
      const x = px(grid.z0 + i * grid.dz);
      ctx.moveTo(x, 0); ctx.lineTo(x, H);
    }
    for (let j = 0; j <= ny; j += rStride) {
      const yTop = py(j * grid.dr, 1), yBottom = py(j * grid.dr, -1);
      ctx.moveTo(0, yTop); ctx.lineTo(W, yTop);
      if (j > 0) { ctx.moveTo(0, yBottom); ctx.lineTo(W, yBottom); }
    }
    ctx.stroke();
  }

  // Engine body, drawn to the same geometry the solver walls off: everything
  // outside the gas-side contour, upstream of the exit plane, ending in a flat
  // base. Extends past the canvas edge; the canvas clips it.
  const ze = profile.x[profile.n - 1];
  const rFar = Math.max(ny * grid.dr, rViewHalf) * 2;
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  for (const sign of [1, -1] as const) {
    ctx.beginPath();
    for (let i = 0; i < profile.n; i++) {
      const x = px(profile.x[i]), y = py(profile.r[i], sign);
      if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    }
    ctx.lineTo(px(ze), py(rFar, sign));
    ctx.lineTo(px(grid.z0) - 20, py(rFar, sign));
    ctx.lineTo(px(grid.z0) - 20, py(profile.r[0], sign));
    ctx.closePath();
    ctx.fillStyle = bodyHatch(ctx) ?? `rgb(${BODY_RGB[0]},${BODY_RGB[1]},${BODY_RGB[2]})`;
    ctx.fill();
  }
  ctx.strokeStyle = '#aab4d4';
  ctx.lineWidth = 1.6;
  for (const sign of [1, -1] as const) {
    ctx.beginPath();
    for (let i = 0; i < profile.n; i++) {
      const x = px(profile.x[i]), y = py(profile.r[i], sign);
      if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    }
    ctx.lineTo(px(ze), py(rFar, sign)); // base face at the exit plane
    ctx.stroke();
  }
  ctx.strokeStyle = 'rgba(120, 130, 168, 0.5)';
  ctx.lineWidth = 1;
  ctx.setLineDash([16, 6, 3, 6]);
  ctx.beginPath();
  ctx.moveTo(0, H / 2); ctx.lineTo(W, H / 2);
  ctx.stroke();
  ctx.setLineDash([]);

  // readouts
  const mono = 'ui-monospace, "SF Mono", Consolas, monospace';
  const pad = W < 640 ? 14 : 24;
  ctx.textAlign = 'left';
  ctx.font = `14px ${mono}`;
  ctx.fillStyle = '#ffa02e';
  const clock = timeUnit === 'ms'
    ? `t = ${(frame.t * 1000).toFixed(2)} ms`
    : `t = ${frame.t.toFixed(4)} s`;
  ctx.fillText(clock, pad, 26);
  ctx.font = `11px ${mono}`;
  ctx.fillStyle = '#8b96b5';
  const modelLabel = model === 'euler' ? 'EULER · INVISCID' : 'NAVIER–STOKES-LITE';
  const info = W < 760
    ? `${modelLabel} · ${grid.nx}×${grid.ny} · ${Math.round(B.lastFrame.sps)} steps/s`
    : `R–Z AXISYMMETRIC · ${modelLabel} · ${grid.nx}×${grid.ny} (${grid.nx * grid.ny} CELLS) · ${Math.round(B.lastFrame.sps)} steps/s`;
  ctx.fillText(info, pad, 44);
  if (frame.t < 0.0025 && W >= 700) {
    ctx.font = `11px ${mono}`;
    const label = 'STARTUP TRANSIENT · WAVEFRONT';
    const tw = ctx.measureText(label).width + 24;
    ctx.fillStyle = 'rgba(8, 12, 25, 0.82)';
    ctx.fillRect(W - pad - tw, 12, tw, 24);
    ctx.strokeStyle = 'rgba(255, 160, 46, 0.5)';
    ctx.strokeRect(W - pad - tw + 0.5, 12.5, tw - 1, 23);
    ctx.fillStyle = '#d7a35d';
    ctx.fillText(label, W - pad - tw + 12, 28);
  }

  // colour scale
  const barW = Math.min(180, W * 0.28), barH = 7;
  const bx = pad, by = H - 30;
  ctx.fillStyle = 'rgba(8, 12, 25, 0.72)';
  ctx.fillRect(bx - 8, by - 20, barW + 16, 44);
  for (let x = 0; x < barW; x++) {
    const li = Math.round((x / (barW - 1)) * 255) * 3;
    ctx.fillStyle = `rgb(${lut[li]},${lut[li + 1]},${lut[li + 2]})`;
    ctx.fillRect(bx + x, by, 1.5, barH);
  }
  ctx.font = `9px ${mono}`;
  ctx.fillStyle = '#8b96b5';
  const title = field === 'mach' ? 'MACH' : field === 'pressure' ? 'PRESSURE / AMBIENT' : 'TEMPERATURE';
  ctx.fillText(title, bx, by - 7);
  const dec = Math.pow(10, PRESSURE_DECADES);
  const [lo, mid, hi] = field === 'mach' ? ['0', '2.5', '5+']
    : field === 'pressure' ? [`÷${dec.toFixed(0)}`, 'AMBIENT', `×${dec.toFixed(0)}`]
      : ['0 K', `${Math.round(cfg.T0 / 2)} K`, `${Math.round(cfg.T0)} K`];
  ctx.textAlign = 'left'; ctx.fillText(lo, bx, by + barH + 12);
  ctx.textAlign = 'center'; ctx.fillText(mid, bx + barW / 2, by + barH + 12);
  ctx.textAlign = 'right'; ctx.fillText(hi, bx + barW, by + barH + 12);
  if (W >= 560) {
    ctx.fillStyle = '#56617c';
    ctx.fillText('OPENRPL — FLOWFIELD', W - pad, H - 14);
  }
  ctx.textAlign = 'left';
}
