import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import type { Mesh } from '../../physics2d/mesh';
import {
  computeField, fieldDef, fieldRange, makeScaler, primitives,
  type ColormapId, type FieldId, type FlowState, type ScaleKind, type Primitives,
} from '../../physics2d/fields';
import { FieldRenderer, type View } from './fieldRenderer';
import { clampView, fitView } from './camera';
import {
  makeVT, worldAt, px, py, drawAxis, drawBody, drawMeshLines, drawIsolines, drawStreamlines,
  drawVectors, drawProbes, drawSegment, drawLegend, drawScaleBar, defaultSeeds, sampleField, type VT,
} from './overlays';
import { hexRgb, usePalette, windowInk } from '../../ui/theme';
import { colormapLUT } from '../colormaps';

export interface Overlays {
  mesh: boolean; sonic: boolean; contours: boolean; streamlines: boolean;
  vectors: boolean; probes: boolean; scaleBar: boolean; legend: boolean;
}

export interface DisplayState {
  field: FieldId;
  colormap: ColormapId;
  scale: ScaleKind;
  rangeMode: 'auto' | 'locked';
  locked: [number, number] | null;
  smooth: boolean;
  overlays: Overlays;
  contourCount: number;
}

export interface Probe { id: number; z: number; r: number; color: string }

export type Tool = 'pan' | 'probe' | 'line' | 'shape';

export interface RenderInfo { range: [number, number]; scale: ScaleKind }

export interface ViewerHandle {
  field: HTMLCanvasElement | null;
  overlay: HTMLCanvasElement | null;
  /** Compose field + overlays at the current size into one canvas. */
  compose(): HTMLCanvasElement | null;
  /** Zoom about the view centre (factor > 1 zooms out). */
  zoom(f: number): void;
  /** Stage element (for fullscreen). */
  stage: HTMLDivElement | null;
}

const DECADES = 1.5;

function tickLabels(scale: ScaleKind, range: [number, number], unit: string): [string, string, string] {
  const span = Math.max(Math.abs(range[0]), Math.abs(range[1]));
  const f = (v: number) => {
    const a = Math.abs(v);
    if (scale !== 'log' && a < span * 1e-4) return '0';
    if (a !== 0 && (a < 1e-2 || a >= 1e5)) return v.toExponential(1);
    return a >= 100 ? v.toFixed(0) : a >= 10 ? v.toFixed(1) : v.toFixed(2);
  };
  const u = unit ? ` ${unit}` : '';
  if (scale === 'diverging') {
    const d = Math.pow(10, DECADES);
    return [`÷${d.toFixed(0)}`, 'ambient', `×${d.toFixed(0)}`];
  }
  if (scale === 'schlieren') return ['0', '|∇ρ|', `${f(range[1])}${u}`];
  if (scale === 'log') return [`${f(range[0])}`, `${f(Math.sqrt(range[0] * range[1]))}`, `${f(range[1])}${u}`];
  return [`${f(range[0])}`, `${f((range[0] + range[1]) / 2)}`, `${f(range[1])}${u}`];
}

export function Viewer(
  {
    mesh, frame, display, view, setView, tool, probes, onProbe, line, onLine, hud, message,
    messageKind, banner, body, handleRef, onRendered, shape,
  }: {
    mesh: Mesh | null;
    frame: FlowState | null;
    display: DisplayState;
    view: View | null;
    setView(v: View | null): void;
    tool: Tool;
    probes: Probe[];
    onProbe(z: number, r: number): void;
    line: [[number, number], [number, number]] | null;
    onLine(a: [number, number], b: [number, number]): void;
    hud: { clock: string; sub: string } | null;
    message?: string;
    messageKind?: 'info' | 'bad';
    banner?: ReactNode;
    body: 'base' | 'thin';
    handleRef?: { current: ViewerHandle | null };
    onRendered?(info: RenderInfo): void;
    /** wall handles, drawn over the flow while the shape tool is on */
    shape?(vt: VT): ReactNode;
  },
) {
  const stageRef = useRef<HTMLDivElement>(null);
  const fieldRef = useRef<HTMLCanvasElement>(null);
  const overRef = useRef<HTMLCanvasElement>(null);
  const rendererRef = useRef<FieldRenderer | null>(null);
  const meshRef = useRef<Mesh | null>(null);
  const [size, setSize] = useState({ W: 800, H: 500, dpr: 1 });
  const [glError, setGlError] = useState<string | null>(null);
  const lastField = useRef<{ f: Float32Array; frame: FlowState; id: FieldId } | null>(null);
  const [tip, setTip] = useState<{ x: number; y: number; text: string } | null>(null);
  const drag = useRef<{ x: number; y: number; view: View } | null>(null);
  const pendingLine = useRef<[number, number] | null>(null);
  const raf = useRef(0);

  // size tracking
  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const fit = () => {
      const r = el.getBoundingClientRect();
      setSize({ W: Math.max(50, Math.round(r.width)), H: Math.max(50, Math.round(r.height)), dpr: Math.min(2, window.devicePixelRatio || 1) });
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // renderer lifetime
  useEffect(() => {
    if (!fieldRef.current) return;
    try {
      rendererRef.current = new FieldRenderer(fieldRef.current);
    } catch (e) {
      setGlError(String(e));
    }
    return () => { rendererRef.current?.dispose(); rendererRef.current = null; meshRef.current = null; };
  }, []);

  const currentView = useCallback((): View | null => {
    if (!mesh) return null;
    return clampView(view ?? fitView('plume', mesh), mesh, size.W, size.H);
  }, [mesh, view, size]);

  const palette = usePalette();
  const draw = useCallback(() => {
    const ren = rendererRef.current;
    const oc = overRef.current;
    if (!oc) return;
    const { W, H, dpr } = size;
    if (oc.width !== Math.round(W * dpr) || oc.height !== Math.round(H * dpr)) {
      oc.width = Math.round(W * dpr); oc.height = Math.round(H * dpr);
    }
    const ctx = oc.getContext('2d')!;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    const v = currentView();
    if (!mesh || !v) {
      ren?.render({ z0: 0, span: 1, rc: 0 }, W, H, dpr, hexRgb(windowInk().bg));
      return;
    }
    if (ren && meshRef.current !== mesh) { ren.setMesh(mesh); meshRef.current = mesh; }
    ren?.setSmooth(display.smooth);
    const lut = colormapLUT(display.colormap);
    ren?.setColormap(lut);
    const vt = makeVT(v, W, H);
    const def = fieldDef(display.field);

    let range: [number, number] = [0, 1];
    let prims: Primitives | null = null;
    if (frame && frame.mesh === mesh) {
      prims = primitives(frame);
      const f = computeField(display.field, frame, undefined, prims);
      lastField.current = { f, frame, id: display.field };
      if (display.rangeMode === 'locked' && display.locked) range = display.locked;
      else if (display.scale === 'log') {
        const pos = f.map((x) => (x > 0 ? x : NaN));
        range = fieldRange(pos);
      } else if (display.scale === 'schlieren') {
        range = [0, fieldRange(f, 0, 0.995)[1]];
      } else {
        range = fieldRange(f);
      }
      const scaler = makeScaler(display.scale, range, DECADES);
      const t = new Float32Array(f.length);
      for (let k = 0; k < f.length; k++) t[k] = scaler(f[k]);
      ren?.setField(t);
      // background: the far-field corner value, so the domain blends into the page
      const corner = t[(mesh.ny - 1) * mesh.nx + mesh.nx - 1];
      const ci = Math.round(Math.min(1, Math.max(0, Number.isFinite(corner) ? corner : 0)) * 255) * 3;
      ren?.render(v, W, H, dpr, [lut[ci], lut[ci + 1], lut[ci + 2]]);

      const o = display.overlays;
      if (o.contours) {
        const N = display.contourCount;
        drawIsolines(ctx, vt, mesh, t, Array.from({ length: N }, (_, q) => (q + 1) / (N + 1)),
          'rgba(255, 255, 255, 0.35)', 0.8);
      }
      if (o.sonic) {
        const M = display.field === 'mach' ? f : computeField('mach', frame, undefined, prims);
        drawIsolines(ctx, vt, mesh, M, [1], 'rgba(255, 255, 255, 0.95)', 1.4, [5, 4]);
      }
      if (o.streamlines) drawStreamlines(ctx, vt, mesh, prims.u, prims.v, defaultSeeds(mesh), 'rgba(235, 240, 255, 0.55)');
      if (o.vectors) drawVectors(ctx, vt, mesh, prims.u, prims.v);
    } else {
      ren?.render(v, W, H, dpr, hexRgb(windowInk().bg));
    }
    if (display.overlays.mesh) drawMeshLines(ctx, vt, mesh);
    drawBody(ctx, vt, mesh, body);
    drawAxis(ctx, vt);
    if (display.overlays.probes) {
      drawProbes(ctx, vt, probes.map((p) => ({ z: p.z, r: p.r, label: `P${p.id}`, color: p.color })));
      if (line) drawSegment(ctx, vt, line[0], line[1], '#ffffff');
    }
    if (display.overlays.legend && frame) {
      drawLegend(ctx, W, H, lut, `${def.label}${display.scale === 'log' ? ' (log)' : ''}`, tickLabels(display.scale, range, def.unit));
    }
    if (display.overlays.scaleBar) drawScaleBar(ctx, vt);
    onRendered?.({ range, scale: display.scale });
  }, [size, mesh, frame, display, currentView, probes, line, body, onRendered]);

  useEffect(() => {
    cancelAnimationFrame(raf.current);
    raf.current = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf.current);
  }, [draw, palette]);

  // expose canvases for export
  useEffect(() => {
    if (!handleRef) return;
    handleRef.current = {
      field: fieldRef.current,
      overlay: overRef.current,
      compose: () => {
        const fc = fieldRef.current, ov = overRef.current;
        if (!fc || !ov) return null;
        draw();
        const out = document.createElement('canvas');
        out.width = ov.width; out.height = ov.height;
        const g = out.getContext('2d')!;
        g.drawImage(fc, 0, 0, out.width, out.height);
        g.drawImage(ov, 0, 0);
        return out;
      },
      zoom: (f: number) => {
        const v = currentView();
        if (!v || !mesh) return;
        const { span } = clampView({ ...v, span: v.span * f }, mesh, size.W, size.H);
        // zoom about the injector end while it is in sight, so the nozzle stays put
        const z0 = v.z0 <= mesh.zf[0] ? v.z0 : v.z0 + (v.span - span) / 2;
        setView(clampView({ z0, span, rc: v.rc }, mesh, size.W, size.H));
      },
      stage: stageRef.current,
    };
  }, [handleRef, draw, currentView, mesh, size, setView]);

  // interactions ------------------------------------------------------------
  const toWorld = (e: React.PointerEvent | React.WheelEvent | React.MouseEvent): [number, number] | null => {
    const v = currentView();
    const el = overRef.current;
    if (!v || !el) return null;
    const r = el.getBoundingClientRect();
    return worldAt(makeVT(v, size.W, size.H), e.clientX - r.left, e.clientY - r.top);
  };

  useEffect(() => {
    const el = stageRef.current; // not the canvas: wall handles lie over it
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      const v = currentView();
      if (!v || !mesh) return;
      e.preventDefault();
      const r = el.getBoundingClientRect();
      const fx = (e.clientX - r.left) / size.W, fy = (e.clientY - r.top) / size.H;
      const vt = makeVT(v, size.W, size.H);
      const [za, ra] = worldAt(vt, e.clientX - r.left, e.clientY - r.top);
      const f = Math.exp(e.deltaY * 0.0015);
      const { span } = clampView({ ...v, span: v.span * f }, mesh, size.W, size.H);
      const rHalf = (span * size.H) / size.W / 2;
      setView(clampView({ z0: za - fx * span, span, rc: ra - (0.5 - fy) * 2 * rHalf }, mesh, size.W, size.H));
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [currentView, mesh, size, setView]);

  const onPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const v = currentView();
    if (!v) return;
    if (tool === 'pan' || tool === 'shape') {
      e.currentTarget.setPointerCapture?.(e.pointerId);
      drag.current = { x: e.clientX, y: e.clientY, view: v };
    }
  };
  const onPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const d = drag.current;
    if (d && mesh) {
      const dz = (-(e.clientX - d.x) / size.W) * d.view.span;
      const rHalf = (d.view.span * size.H) / size.W / 2;
      const dr = ((e.clientY - d.y) / (size.H / 2)) * rHalf;
      setView(clampView({ z0: d.view.z0 + dz, span: d.view.span, rc: d.view.rc + dr }, mesh, size.W, size.H));
      return;
    }
    const w = toWorld(e);
    const lf = lastField.current;
    if (w && lf && mesh) {
      const val = sampleField(mesh, lf.f, w[0], w[1]);
      const def = fieldDef(lf.id);
      const rect = e.currentTarget.getBoundingClientRect();
      setTip(Number.isFinite(val) ? {
        x: e.clientX - rect.left, y: e.clientY - rect.top,
        text: `${def.label} ${Math.abs(val) >= 1e5 || (Math.abs(val) < 1e-2 && val !== 0) ? val.toExponential(3) : val.toFixed(3)}${def.unit ? ' ' + def.unit : ''} at z ${(w[0] * 1000).toFixed(0)} mm, r ${(Math.abs(w[1]) * 1000).toFixed(0)} mm`,
      } : null);
    }
  };
  const onPointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const d = drag.current;
    drag.current = null;
    if (d && Math.hypot(e.clientX - d.x, e.clientY - d.y) > 3) return;
    const w = toWorld(e);
    if (w) place(w);
  };
  const place = (w: [number, number]) => {
    if (tool === 'probe') onProbe(w[0], Math.abs(w[1]));
    if (tool === 'line') {
      if (!pendingLine.current) pendingLine.current = [w[0], Math.abs(w[1])];
      else { onLine(pendingLine.current, [w[0], Math.abs(w[1])]); pendingLine.current = null; }
    }
  };

  /** Keyboard equivalents of drag, scroll and double-click. */
  const onKeyDown = (e: React.KeyboardEvent) => {
    const v = currentView();
    if (!v || !mesh || e.metaKey || e.ctrlKey || e.altKey) return;
    const dz = 0.1 * v.span, dr = (0.1 * v.span * size.H) / size.W;
    const go = (n: View) => setView(clampView(n, mesh, size.W, size.H));
    if (e.key === 'ArrowLeft') go({ ...v, z0: v.z0 - dz });
    else if (e.key === 'ArrowRight') go({ ...v, z0: v.z0 + dz });
    else if (e.key === 'ArrowUp') go({ ...v, rc: v.rc + dr });
    else if (e.key === 'ArrowDown') go({ ...v, rc: v.rc - dr });
    else if (e.key === '+' || e.key === '=') handleRef?.current?.zoom(1 / 1.25);
    else if (e.key === '-') handleRef?.current?.zoom(1.25);
    else if (e.key === '0') setView(null);
    else if (e.key === 'Enter' && (tool === 'probe' || tool === 'line')) place([v.z0 + v.span / 2, v.rc]);
    else return;
    e.preventDefault();
  };

  const v = currentView();
  const vt = v ? makeVT(v, size.W, size.H) : null;
  return (
    <div className="stage" ref={stageRef} data-tour="stage">
      <canvas ref={fieldRef} aria-hidden="true" />
      <canvas
        ref={overRef} className={`overlay tool-${tool}`}
        role="application" tabIndex={0}
        aria-label="Flowfield window. Arrow keys pan, plus and minus zoom, 0 returns to the nozzle and plume. With Probe or Line, Enter places a point at the centre."
        onKeyDown={onKeyDown}
        onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp}
        onPointerCancel={() => { drag.current = null; }}
        onPointerLeave={() => { setTip(null); drag.current = null; }}
        onDoubleClick={() => setView(tool === 'shape' && mesh ? fitView('nozzle', mesh) : null)}
      />
      <span className="aim" aria-hidden="true" />
      {tool === 'shape' && vt && shape?.(vt)}
      {hud && (
        <div className="hud">
          <div className="clock">{hud.clock}</div>
          <div className="sub">{hud.sub}</div>
        </div>
      )}
      {tip && <div className="readout-tip" style={{ left: tip.x, top: tip.y }}>{tip.text}</div>}
      {banner}
      {(glError || (message && (tool !== 'shape' || messageKind === 'bad'))) && <div className={`stage-msg${messageKind === 'bad' || glError ? ' bad' : ''}`}>{glError ?? message}</div>}
      {vt && pendingLine.current && tool === 'line' && (
        <div className="readout-tip" style={{ left: px(vt, pendingLine.current[0]), top: py(vt, pendingLine.current[1]) }}>
          Click the second point
        </div>
      )}
    </div>
  );
}
