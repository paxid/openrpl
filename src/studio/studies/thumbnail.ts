import { clampView } from '../viewer/camera';
import {
  computeField, fieldRange, makeScaler, primitives, type ColormapId, type FieldId, type FlowState, type ScaleKind,
} from '../../physics2d/fields';
import type { Mesh } from '../../physics2d/mesh';
import { colormapLUT } from '../colormaps';
import { FieldRenderer, type View } from '../viewer/fieldRenderer';
import { drawAxis, drawBody, drawIsolines, makeVT } from '../viewer/overlays';
import { windowInk } from '../../ui/theme';

export interface ThumbStyle {
  field: FieldId;
  colormap: ColormapId;
  scale: ScaleKind;
  sonic: boolean;
}

const DECADES = 1.5;

/** One WebGL context shared by every thumbnail: browsers cap live contexts (~16). */
let shared: { canvas: HTMLCanvasElement; ren: FieldRenderer; mesh: Mesh | null } | null = null;
function renderer(): { canvas: HTMLCanvasElement; ren: FieldRenderer; mesh: Mesh | null } | null {
  if (shared) return shared;
  try {
    const canvas = document.createElement('canvas');
    shared = { canvas, ren: new FieldRenderer(canvas), mesh: null };
  } catch {
    return null;
  }
  return shared;
}

/** Nozzle plus near plume, framed the same way for every case that shares a mesh. */
export function thumbView(m: Mesh, W: number, H: number): View {
  const L = m.zf[m.exitColumn ?? m.nx] - m.zf[0];
  return clampView({ z0: m.zf[0], span: 3.4 * L, rc: 0 }, m, W, H);
}

/** Colour range shared by all cases, so equal colours mean equal values across the gallery. */
export function sharedRange(states: FlowState[], style: ThumbStyle): [number, number] | null {
  if (style.scale === 'diverging') return [0, 1];
  let lo = Infinity, hi = -Infinity;
  for (const s of states) {
    const f = computeField(style.field, s);
    let r: [number, number];
    if (style.scale === 'log') r = fieldRange(f.map((x) => (x > 0 ? x : NaN)));
    else if (style.scale === 'schlieren') r = [0, fieldRange(f, 0, 0.995)[1]];
    else r = fieldRange(f);
    lo = Math.min(lo, r[0]);
    hi = Math.max(hi, r[1]);
  }
  return Number.isFinite(lo) && Number.isFinite(hi) && hi > lo ? [lo, hi] : null;
}

/**
 * Paint one case into a 2D canvas of css size W×H. The field goes through the
 * shared WebGL renderer, then gets copied out in the same task (no
 * preserveDrawingBuffer needed).
 */
export function renderThumb(
  target: HTMLCanvasElement, state: FlowState | null, mesh: Mesh | null, body: 'base' | 'thin',
  style: ThumbStyle, range: [number, number] | null, W: number, H: number, dpr: number,
): void {
  const bw = Math.max(1, Math.round(W * dpr)), bh = Math.max(1, Math.round(H * dpr));
  if (target.width !== bw || target.height !== bh) { target.width = bw; target.height = bh; }
  const ctx = target.getContext('2d');
  if (!ctx) return;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = windowInk().bg;
  ctx.fillRect(0, 0, bw, bh);
  if (!mesh) return;
  const view = thumbView(mesh, W, H);
  const vt = makeVT(view, W, H);
  const g = renderer();
  const lut = colormapLUT(style.colormap);
  let mach: Float32Array | null = null;
  if (state && g) {
    if (g.mesh !== mesh) { g.ren.setMesh(mesh); g.mesh = mesh; }
    g.ren.setSmooth(true);
    g.ren.setColormap(lut);
    const prims = primitives(state);
    const f = computeField(style.field, state, undefined, prims);
    const r = range ?? (style.scale === 'log' ? fieldRange(f.map((x) => (x > 0 ? x : NaN))) : fieldRange(f));
    const scaler = makeScaler(style.scale, r, DECADES);
    const t = new Float32Array(f.length);
    for (let k = 0; k < f.length; k++) t[k] = scaler(f[k]);
    g.ren.setField(t);
    const corner = t[(mesh.ny - 1) * mesh.nx + mesh.nx - 1];
    const ci = Math.round(Math.min(1, Math.max(0, Number.isFinite(corner) ? corner : 0)) * 255) * 3;
    g.ren.render(view, W, H, dpr, [lut[ci], lut[ci + 1], lut[ci + 2]]);
    ctx.drawImage(g.canvas, 0, 0, bw, bh);
    if (style.sonic) mach = style.field === 'mach' ? f : computeField('mach', state, undefined, prims);
  }
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  if (mach) drawIsolines(ctx, vt, mesh, mach, [1], 'rgba(255, 255, 255, 0.9)', 1, [4, 3]);
  drawBody(ctx, vt, mesh, body);
  drawAxis(ctx, vt);
}
