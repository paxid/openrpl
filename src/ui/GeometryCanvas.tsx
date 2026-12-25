import { useCallback, useEffect, useRef, useState } from 'react';
import type { ControlPoint, GeometryResult } from '../physics/geometry';
import type { EngineSolution } from '../physics/engine';
import type { PlumeModel } from '../physics/plume';
import { MACH_SCALE_MAX, sectionColor } from './colormap';
import { useSize } from './useSize';

interface Props {
  points: ControlPoint[];
  onChange(points: ControlPoint[]): void;
  geometry: GeometryResult;
  solution: EngineSolution | null;
  plume: PlumeModel | null;
  fire: { t: number; phase: string } | null;
}

const PHASE_LABEL: Record<string, string> = {
  PRESTAGE: 'prestage', IGNITION: 'ignition', 'RAMP-UP': 'ramp-up', MAINSTAGE: 'mainstage', SHUTDOWN: 'shutdown', COMPLETE: 'complete',
};


// Turbulence texture: soft, axially stretched streaks on a tile that wraps in
// both directions, so translating it by exactly one tile width loops without
// a seam. Scrolled downstream by CSS inside the plume clip, it reads as gas
// convecting through a steady envelope.
const STREAK_W = 240, STREAK_H = 96;
const streakTile: string = (() => {
  if (typeof document === 'undefined') return '';
  const c = document.createElement('canvas');
  c.width = STREAK_W; c.height = STREAK_H;
  const g = c.getContext('2d');
  if (!g) return '';
  let seed = 1234567;
  const rand = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
  for (let n = 0; n < 70; n++) {
    const x = rand() * STREAK_W, y = rand() * STREAK_H;
    const len = 18 + rand() * 60, thick = 2 + rand() * 5;
    const a = 0.08 + rand() * 0.22;
    for (const dx of [-STREAK_W, 0, STREAK_W]) {
      for (const dy of [-STREAK_H, 0, STREAK_H]) {
        g.save();
        g.translate(x + dx, y + dy);
        g.scale(len / thick, 1);
        const grad = g.createRadialGradient(0, 0, 0, 0, 0, thick);
        grad.addColorStop(0, `rgba(255, 244, 222, ${a})`);
        grad.addColorStop(1, 'rgba(255, 244, 222, 0)');
        g.fillStyle = grad;
        g.fillRect(-thick, -thick, 2 * thick, 2 * thick);
        g.restore();
      }
    }
  }
  return c.toDataURL();
})();

function smoothPath(pts: { x: number; y: number }[]): string {
  if (pts.length < 3) {
    return `M ${pts.map((p) => `${p.x.toFixed(2)},${p.y.toFixed(2)}`).join(' L ')}`;
  }
  let d = `M ${pts[0].x.toFixed(2)},${pts[0].y.toFixed(2)}`;
  for (let i = 1; i < pts.length - 1; i++) {
    const mx = (pts[i].x + pts[i + 1].x) / 2, my = (pts[i].y + pts[i + 1].y) / 2;
    d += ` Q ${pts[i].x.toFixed(2)},${pts[i].y.toFixed(2)} ${mx.toFixed(2)},${my.toFixed(2)}`;
  }
  const last = pts[pts.length - 1];
  d += ` L ${last.x.toFixed(2)},${last.y.toFixed(2)}`;
  return d;
}

export function GeometryCanvas({ points, onChange, geometry, solution, plume, fire }: Props) {
  const svgRef = useRef<SVGSVGElement>(null);
  // drawn 1:1 with the window, so labels and handles keep their size on a phone
  const { ref: frameRef, w: VB_W, h: VB_H } = useSize<HTMLDivElement>(200, 160);
  const PAD = Math.min(70, Math.max(24, 0.07 * VB_W));
  const LX = Math.max(18, PAD - 30); // left edge of the clock and legend
  const [drag, setDrag] = useState<number | null>(null);
  const [focused, setFocused] = useState<number | null>(null); // keyboard focus only

  // after a keyboard add or remove, focus follows to the point being worked on
  const focusNext = useRef<number | null>(null);
  useEffect(() => {
    if (focusNext.current === null) return;
    svgRef.current?.querySelectorAll<SVGCircleElement>('.ctl-pt')[focusNext.current]?.focus();
    focusNext.current = null;
  }, [points]);

  const firing = fire !== null;

  // World -> view transform; horizontal space is reserved for the plume so the
  // framing doesn't jump when regimes change mid-firing.
  const xMin = Math.min(...points.map((p) => p.x));
  const xMax = Math.max(...points.map((p) => p.x));
  const rMax = Math.max(...points.map((p) => p.r), 0.02);
  const xSpan = Math.max(1e-6, xMax - xMin);
  const kx = (VB_W - 2 * PAD) / (xSpan * 2.2); // nozzle + 1.2x span of plume room
  const ky = (VB_H / 2 - PAD) / (rMax * 1.35);
  const k = Math.min(kx, ky);
  const cy = VB_H / 2;
  const sx = (x: number) => PAD + (x - xMin) * k;
  const sy = (r: number) => cy - r * k;   // top wall; bottom is mirrored

  const toWorld = useCallback((e: { clientX: number; clientY: number }) => {
    const svg = svgRef.current!;
    const pt = new DOMPoint(e.clientX, e.clientY).matrixTransform(
      svg.getScreenCTM()!.inverse(),
    );
    return { x: (pt.x - PAD) / k + xMin, r: Math.abs(cy - pt.y) / k };
  }, [k, xMin, cy, PAD]);

  const movePoint = (i: number, x: number, r: number) => {
    const next = points.slice();
    const loX = i > 0 ? points[i - 1].x + 2e-3 : points[i].x;
    const hiX = i < points.length - 1 ? points[i + 1].x - 2e-3 : points[i].x;
    next[i] = {
      x: i === 0 || i === points.length - 1
        ? points[i].x                                // endpoints keep x
        : Math.min(hiX, Math.max(loX, x)),
      r: Math.min(0.25, Math.max(0.004, r)),
    };
    onChange(next);
  };

  // finger to point centre, so an off-centre grab does not jerk the wall
  const grabOffset = useRef({ x: 0, r: 0 });
  const grab = (i: number, e: React.PointerEvent) => {
    const w = toWorld(e);
    grabOffset.current = { x: points[i].x - w.x, r: points[i].r - w.r };
    setDrag(i);
    try {
      (e.target as Element).setPointerCapture(e.pointerId);
    } catch {
      // pointer already lost (pen/touch): drag still tracks via svg moves
    }
  };
  /** A finger covers several points near the throat: take the closest one. */
  const grabNearest = (e: React.PointerEvent) => {
    const w = toWorld(e);
    const d2 = (p: ControlPoint) => (p.x - w.x) ** 2 + (p.r - w.r) ** 2;
    grab(points.reduce((best, p, i) => (d2(p) < d2(points[best]) ? i : best), 0), e);
  };

  const onPointerMove = (e: React.PointerEvent) => {
    if (drag === null) return;
    const w = toWorld(e);
    movePoint(drag, w.x + grabOffset.current.x, w.r + grabOffset.current.r);
  };

  /** Keyboard editing: arrows nudge (Shift ×10), Enter adds a point after, Delete removes. */
  const onPointKey = (i: number, e: React.KeyboardEvent) => {
    const p = points[i], d = e.shiftKey ? 5e-3 : 5e-4;
    if (e.key === 'ArrowUp') movePoint(i, p.x, p.r + d);
    else if (e.key === 'ArrowDown') movePoint(i, p.x, p.r - d);
    else if (e.key === 'ArrowRight') movePoint(i, p.x + d, p.r);
    else if (e.key === 'ArrowLeft') movePoint(i, p.x - d, p.r);
    else if (e.key === 'Enter' && i < points.length - 1) {
      const q = points[i + 1];
      focusNext.current = i + 1;
      onChange([...points.slice(0, i + 1), { x: (p.x + q.x) / 2, r: (p.r + q.r) / 2 }, ...points.slice(i + 1)]);
    } else if ((e.key === 'Delete' || e.key === 'Backspace') && points.length > 4) {
      focusNext.current = Math.min(i, points.length - 2);
      onChange(points.filter((_, j) => j !== i));
    } else return;
    e.preventDefault();
  };

  const onDoubleClick = (e: React.MouseEvent) => {
    const w = toWorld(e);
    if (w.x <= xMin + 1e-3 || w.x >= xMax - 1e-3) return;
    const next = [...points, { x: w.x, r: Math.min(0.25, Math.max(0.004, w.r)) }]
      .sort((a, b) => a.x - b.x);
    onChange(next);
  };

  const removePoint = (i: number, e: React.MouseEvent) => {
    if (!e.altKey || points.length <= 4) return;
    e.stopPropagation();
    onChange(points.filter((_, j) => j !== i));
  };

  const profile = geometry.ok ? geometry.profile : null;

  // Inner contour (gas side) and wall band (hardware) paths
  const tw = Math.max(0.005, 0.07 * rMax);   // wall thickness, m
  let innerPath = '', bandTop = '', bandBot = '', seamTop = '', seamBot = '';
  if (profile) {
    const n = profile.n;
    const pt = (i: number, r: number, sign: 1 | -1) =>
      `${sx(profile.x[i]).toFixed(2)},${(cy - sign * r * k).toFixed(2)}`;
    const inner = (sign: 1 | -1) =>
      Array.from({ length: n }, (_, i) => pt(i, profile.r[i], sign));
    const outer = (sign: 1 | -1) =>
      Array.from({ length: n }, (_, i) => pt(i, profile.r[i] + tw, sign));
    const seam = (sign: 1 | -1) =>
      Array.from({ length: n }, (_, i) => pt(i, profile.r[i] + 0.5 * tw, sign));
    innerPath = `M ${inner(1).join(' L ')} L ${inner(-1).reverse().join(' L ')} Z`;
    bandTop = `M ${outer(1).join(' L ')} L ${inner(1).reverse().join(' L ')} Z`;
    bandBot = `M ${outer(-1).join(' L ')} L ${inner(-1).reverse().join(' L ')} Z`;
    seamTop = `M ${seam(1).join(' L ')}`;
    seamBot = `M ${seam(-1).join(' L ')}`;
  }

  // Flowfield gradient: one stop every 6 stations, colored by local Mach.
  // The interior flows visually into the orange exhaust.
  const stops = profile && solution
    ? Array.from({ length: Math.ceil(profile.n / 6) }, (_, j) => {
        const i = Math.min(profile.n - 1, j * 6);
        return {
          off: (i / (profile.n - 1)) * 100,
          color: sectionColor(solution.M[i] / MACH_SCALE_MAX),
        };
      })
    : [];

  // Plume envelopes (world x measured from the exit plane). The envelope is
  // the steady shock-cell shape from the plume model — real jets hold their
  // cell structure still; the motion is gas convecting through it (streak
  // texture below), not the boundary snaking around.
  const xe = profile ? profile.x[profile.n - 1] : 0;
  const exitColor = solution ? sectionColor(solution.Me / MACH_SCALE_MAX) : 'rgb(0,0,0)';
  const plumeReserve = 1.2 * xSpan;
  const psf = plume && plume.length > 0 ? Math.min(1, plumeReserve / plume.length) : 1;
  let plumeBody = '', plumeMid = '', plumeHalo = '', corePath = '';
  if (profile && plume && plume.nodes.length > 1) {
    const reWorld = Math.max(1e-6, profile.r[profile.n - 1]);
    const nodes = plume.nodes;
    // cosine easing between nodes: smooth necks and barrels, no kinks
    const rAt = (xw: number): number => {
      if (xw <= nodes[0].x) return nodes[0].r;
      for (let i = 1; i < nodes.length; i++) {
        if (xw <= nodes[i].x) {
          const f = (xw - nodes[i - 1].x) / Math.max(1e-9, nodes[i].x - nodes[i - 1].x);
          const e = (1 - Math.cos(Math.PI * f)) / 2;
          return nodes[i - 1].r + (nodes[i].r - nodes[i - 1].r) * e;
        }
      }
      return nodes[nodes.length - 1].r;
    };
    // Smooth trend: the cell-by-cell necking averaged over one shock-cell
    // wavelength, pinned to the exit radius at the lip. The shock structure
    // shows in the core; the outer boundary is a smooth mixing layer.
    const Lf = plume.length;
    const lambda = nodes.length > 3 ? Math.max(1e-9, nodes[2].x - nodes[0].x) : Lf / 4;
    const NS = 240;
    const raw = new Float64Array(NS + 1);
    for (let i = 0; i <= NS; i++) raw[i] = rAt((i / NS) * Lf);
    const half = Math.max(1, Math.round((lambda / Lf) * NS / 2));
    const smooth = new Float64Array(NS + 1);
    for (let i = 0; i <= NS; i++) {
      let sum = 0, cnt = 0;
      for (let j = Math.max(0, i - half); j <= Math.min(NS, i + half); j++) { sum += raw[j]; cnt++; }
      smooth[i] = sum / cnt;
    }
    const at = (arr: Float64Array, xw: number): number => {
      const t = Math.max(0, Math.min(NS, (xw / Lf) * NS));
      const i = Math.min(NS - 1, Math.floor(t)), f = t - i;
      return arr[i] * (1 - f) + arr[i + 1] * f;
    };
    const re0 = raw[0];
    const trendAt = (xw: number): number => {
      const pin = Math.min(1, xw / (0.5 * lambda));
      const e = (1 - Math.cos(Math.PI * pin)) / 2;
      return re0 + (at(smooth, xw) - re0) * e;
    };

    // Layers never cross: every layer is trend + modulation × (raw − trend),
    // scaled out from exactly 1 at the lip, so all meet the exit flush.
    const env = (rScale: number, lengthFrac: number, mod: number, spread: number): string => {
      const L = Lf * lengthFrac;
      const M = 64;
      const top: { x: number; y: number }[] = [];
      const bot: { x: number; y: number }[] = [];
      for (let s = 0; s <= M; s++) {
        const xw = (s / M) * L;
        const fanIn = Math.min(1, (xw / reWorld) / 1.2);
        const layerScale = 1 + (rScale - 1) * (rScale > 1 ? fanIn : 1) + spread * (xw / Lf);
        const taper = lengthFrac < 1 ? 1 - 0.7 * Math.pow(s / M, 3) : 1; // close short envelopes
        const tr = trendAt(xw);
        const r = (tr + mod * (at(raw, xw) - tr)) * layerScale * taper;
        const xv = sx(xe + psf * xw);
        top.push({ x: xv, y: cy - r * k });
        bot.push({ x: xv, y: cy + r * k });
      }
      bot.reverse();
      return `${smoothPath(top)} ${smoothPath(bot).replace(/^M/, 'L')} Z`;
    };
    plumeBody = env(1, 1, 0.3, 0);
    plumeMid = env(1.12, 1, 0, 0.12);
    plumeHalo = env(1.26, 1, 0, 0.3);
    corePath = env(0.45, 0.72, 0.85, 0);
  }

  const engineOn = solution && solution.regime !== 'no-flow' && solution.regime !== 'unchoked';

  const exitTop = cy - (rMax + tw) * k;

  return (
    <div className="geometry-frame" ref={frameRef}><svg
      ref={svgRef} className={`geometry-canvas${firing ? ' firing' : ''}`}
      width={VB_W} height={VB_H}
      onPointerMove={onPointerMove}
      onPointerUp={() => setDrag(null)}
      onPointerCancel={() => setDrag(null)}
      onDoubleClick={onDoubleClick}
      role="group" aria-label="Nozzle wall editor"
    >
      <defs>
        <linearGradient
          id="flowmap" gradientUnits="userSpaceOnUse"
          x1={sx(xMin)} x2={sx(xMax)} y1="0" y2="0"
        >
          {stops.map((s, i) => (
            <stop key={i} offset={`${s.off}%`} stopColor={s.color} />
          ))}
        </linearGradient>
        <linearGradient
          id="plumeGrad" gradientUnits="userSpaceOnUse"
          x1={sx(xe)} x2={sx(xe + psf * (plume?.length ?? 1))} y1="0" y2="0"
        >
          <stop offset="0%" stopColor={exitColor} stopOpacity="0.85" />
          <stop offset="40%" stopColor={exitColor} stopOpacity="0.5" />
          <stop offset="100%" stopColor={exitColor} stopOpacity="0" />
        </linearGradient>
        <linearGradient
          id="coreGrad" gradientUnits="userSpaceOnUse"
          x1={sx(xe)} x2={sx(xe + psf * 0.72 * (plume?.length ?? 1))} y1="0" y2="0"
        >
          <stop offset="0%" stopColor="#fff8ec" stopOpacity="0.95" />
          <stop offset="45%" stopColor="#ffd9a0" stopOpacity="0.55" />
          <stop offset="100%" stopColor="#ffb45e" stopOpacity="0" />
        </linearGradient>
        {/* brushed-metal shading across the engine, symmetric about the axis */}
        <linearGradient
          id="metal" gradientUnits="userSpaceOnUse"
          x1="0" y1={cy - (rMax + tw) * k} x2="0" y2={cy + (rMax + tw) * k}
        >
          <stop offset="0%" stopColor="#26312e" />
          <stop offset="10%" stopColor="#6d7a75" />
          <stop offset="22%" stopColor="#b9c6c0" />
          <stop offset="38%" stopColor="#4b5854" />
          <stop offset="50%" stopColor="#2f3b37" />
          <stop offset="62%" stopColor="#4b5854" />
          <stop offset="78%" stopColor="#b9c6c0" />
          <stop offset="90%" stopColor="#6d7a75" />
          <stop offset="100%" stopColor="#26312e" />
        </linearGradient>
        <radialGradient id="flashGrad">
          <stop offset="0%" stopColor="#fff6e0" stopOpacity="0.9" />
          <stop offset="45%" stopColor="#ffb45e" stopOpacity="0.5" />
          <stop offset="100%" stopColor="#ffb45e" stopOpacity="0" />
        </radialGradient>
        <linearGradient id="legendGrad">
          {[0, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 1].map((f) => (
            <stop key={f} offset={`${f * 100}%`} stopColor={sectionColor(f)} />
          ))}
        </linearGradient>
        <radialGradient id="diamondHalo">
          <stop offset="0%" stopColor="#ffd9a0" stopOpacity="0.75" />
          <stop offset="60%" stopColor="#ffb45e" stopOpacity="0.28" />
          <stop offset="100%" stopColor="#ffb45e" stopOpacity="0" />
        </radialGradient>
        <pattern id="grid" width="40" height="40" patternUnits="userSpaceOnUse">
          <path d="M 40 0 L 0 0 0 40" fill="none" stroke="var(--window-grid)" strokeWidth="1" />
        </pattern>
        <pattern id="streaks" width={STREAK_W} height={STREAK_H} patternUnits="userSpaceOnUse">
          <image href={streakTile} width={STREAK_W} height={STREAK_H} />
        </pattern>
        <pattern id="streaksWide" width={STREAK_W} height={STREAK_H} patternUnits="userSpaceOnUse"
          patternTransform="scale(1.6 1.3)">
          <image href={streakTile} width={STREAK_W} height={STREAK_H} />
        </pattern>
        {/* streak visibility: clipped to the envelope, fading downstream */}
        <linearGradient
          id="streakFade" gradientUnits="userSpaceOnUse"
          x1={sx(xe)} x2={sx(xe + psf * (plume?.length ?? 1))} y1="0" y2="0"
        >
          <stop offset="0%" stopColor="#fff" />
          <stop offset="55%" stopColor="#777" />
          <stop offset="100%" stopColor="#000" />
        </linearGradient>
        <mask id="plumeStreakMask" maskUnits="userSpaceOnUse" x="0" y="0" width={VB_W} height={VB_H}>
          <path d={plumeBody} fill="url(#streakFade)" />
        </mask>
        <mask id="coreStreakMask" maskUnits="userSpaceOnUse" x="0" y="0" width={VB_W} height={VB_H}>
          <path d={corePath} fill="url(#streakFade)" />
        </mask>
      </defs>

      <rect width={VB_W} height={VB_H} fill="url(#grid)" />

      <g className={firing ? 'rumble' : undefined}>
        {/* exhaust: nested envelopes make a filter-free soft edge; turbulent
            streaks convect through it (slower in the outer shear layer, fast
            in the core); white-hot core; then Mach disks with gradient halos */}
        {plumeBody && (() => {
          const x0 = sx(xe) - STREAK_W * 1.6;
          const w = psf * (plume?.length ?? 0) * k + STREAK_W * 3.2;
          const h = 4 * (rMax + tw) * k;
          return (
            <g>
              <path d={plumeHalo} fill="url(#plumeGrad)" opacity="0.14" />
              <path d={plumeMid} fill="url(#plumeGrad)" opacity="0.26" />
              <path d={plumeBody} fill="url(#plumeGrad)" opacity="0.85" />
              {engineOn && (
                <g mask="url(#plumeStreakMask)">
                  <rect className="exhaust-flow wide" x={x0} y={cy - h / 2} width={w} height={h}
                    fill="url(#streaksWide)" />
                </g>
              )}
              {corePath && engineOn && (
                <path d={corePath} fill="url(#coreGrad)" />
              )}
              {corePath && engineOn && (
                <g mask="url(#coreStreakMask)">
                  <rect className="exhaust-flow core" x={x0} y={cy - h / 2} width={w} height={h}
                    fill="url(#streaks)" />
                </g>
              )}
            </g>
          );
        })()}
        {plumeBody && (
          <g>
            {plume!.diamonds.map((d, i) => {
              const cxx = sx(xe + psf * d.x), rr = 0.55 * d.r * k, dx = 1.1 * rr;
              const pts = `${(cxx - dx).toFixed(1)},${cy} ${cxx.toFixed(1)},${(cy - rr).toFixed(1)} ${(cxx + dx).toFixed(1)},${cy} ${cxx.toFixed(1)},${(cy + rr).toFixed(1)}`;
              return (
                <g key={i} opacity={0.3 + 0.7 * d.strength}>
                  <circle cx={cxx} cy={cy} r={2.2 * rr} fill="url(#diamondHalo)" />
                  <polygon points={pts} fill="#ffb45e" opacity="0.85" />
                  <polygon points={pts} className="diamond-core" fill="#fff2dd" opacity="0.7"
                    transform={`translate(${cxx} ${cy}) scale(0.55) translate(${-cxx} ${-cy})`} />
                </g>
              );
            })}
          </g>
        )}

        {/* combustion gas inside the nozzle */}
        {profile && solution && solution.regime !== 'no-flow' && (
          <path d={innerPath} fill="url(#flowmap)" opacity="0.92" />
        )}
        {profile && (!solution || solution.regime === 'no-flow') && (
          <path d={innerPath} fill="var(--window-body)" />
        )}

        {/* ignition flash at the throat */}
        {profile && fire?.phase === 'IGNITION' && (
          <circle cx={sx(profile.xThroat)} cy={cy} r={0.9 * k * rMax} fill="url(#flashGrad)" />
        )}

        {/* engine hardware: wall bands, seams, injector head, flange */}
        {profile && (
          <g>
            <path d={bandTop} fill="url(#metal)" stroke="var(--window)" strokeWidth="0.5" />
            <path d={bandBot} fill="url(#metal)" stroke="var(--window)" strokeWidth="0.5" />
            <path d={seamTop} fill="none" stroke="rgba(10, 20, 17, 0.45)" strokeWidth="1" />
            <path d={seamBot} fill="none" stroke="rgba(10, 20, 17, 0.45)" strokeWidth="1" />
            {/* bright gas-side lip line */}
            <path d={innerPath} fill="none" stroke="var(--window-ink)" strokeWidth="1.2" opacity="0.85" />
            {/* injector head plate + bolts */}
            {(() => {
              const rc = profile.r[0] + tw;
              const wPlate = Math.max(8, 0.045 * xSpan * k);
              const x0v = sx(profile.x[0]);
              return (
                <g>
                  <rect
                    x={x0v - wPlate} y={cy - rc * k} width={wPlate} height={2 * rc * k}
                    rx="3" fill="url(#metal)" stroke="var(--window)" strokeWidth="0.5"
                  />
                  {[-0.65, 0, 0.65].map((f) => (
                    <circle key={f} cx={x0v - wPlate / 2} cy={cy + f * rc * k * 0.8}
                      r="2.4" fill="var(--window-body)" stroke="var(--window-muted)" strokeWidth="0.8" />
                  ))}
                  {/* chamber flange ring */}
                  <rect
                    x={x0v + 0.055 * xSpan * k} y={cy - rc * k - 2}
                    width="5" height={2 * rc * k + 4}
                    rx="2" fill="url(#metal)" stroke="var(--window)" strokeWidth="0.5"
                  />
                </g>
              );
            })()}
          </g>
        )}
      </g>

      {/* centerline: engineering dash-dot */}
      <line
        x1={PAD - 30} y1={cy} x2={VB_W - PAD + 30} y2={cy}
        stroke="var(--window-muted)" strokeWidth="1" strokeDasharray="18 6 3 6" opacity="0.9"
      />

      {/* throat marker: the label clears the whole engine, a leader drops to the wall */}
      {profile && (
        <g className="throat-mark">
          <line
            x1={sx(profile.xThroat)} y1={exitTop - 14}
            x2={sx(profile.xThroat)} y2={sy(profile.r[profile.throatIndex] + tw) - 10}
          />
          <text x={sx(profile.xThroat)} y={exitTop - 20} textAnchor="middle">
            Throat ⌀ {(2000 * profile.r[profile.throatIndex]).toFixed(1)} mm
          </text>
        </g>
      )}

      {/* shock marker */}
      {profile && solution?.shockX != null && (
        <g>
          <line
            x1={sx(solution.shockX)} y1={cy - 0.98 * k * rMax}
            x2={sx(solution.shockX)} y2={cy + 0.98 * k * rMax}
            stroke="#ff8a7a" strokeWidth="1.5" strokeDasharray="6 4"
          />
          <text x={sx(solution.shockX)} y={cy + (rMax + tw) * k + 18} textAnchor="middle" fontSize="12" fill="#ff8a7a">
            Normal shock
          </text>
        </g>
      )}

      {/* firing clock */}
      {fire && (
        <text
          x={LX} y={32} fontSize="20" fontWeight="700"
          fill="var(--window-mark)"
        >
          T+{fire.t.toFixed(2)} s, {PHASE_LABEL[fire.phase] ?? fire.phase}
        </text>
      )}

      {/* Mach legend, in the corner of the window */}
      <g fontSize="12" fill="var(--window-muted)">
        <text x={LX} y={VB_H - 44}>Mach number</text>
        <rect x={LX} y={VB_H - 37} width="140" height="8" fill="url(#legendGrad)" rx="2" />
        <text x={LX} y={VB_H - 15}>0</text>
        <text x={LX + 140} y={VB_H - 15} textAnchor="end">{MACH_SCALE_MAX}+</text>
      </g>

      {/* no valid wall to draw: show the handles joined up, so it can be put right */}
      {!profile && (
        <polyline className="broken-wall" points={points.map((p) => `${sx(p.x)},${sy(p.r)}`).join(' ')} />
      )}

      {/* control points */}
      {points.map((p, i) => (
        <circle
          key={i} className={`ctl-pt${drag === i ? ' held' : ''}`} cx={sx(p.x)} cy={sy(p.r)} r="7"
          tabIndex={0} role="button"
          aria-label={`Wall point ${i + 1} of ${points.length}: ${(1000 * p.x).toFixed(0)} mm along, radius ${(1000 * p.r).toFixed(1)} mm`}
          onKeyDown={(e) => onPointKey(i, e)}
          onFocus={(e) => setFocused(e.currentTarget.matches(':focus-visible') ? i : null)}
          onBlur={() => setFocused(null)}
          onPointerDown={(e) => grab(i, e)}
          onClick={(e) => removePoint(i, e)}
        />
      ))}
      {points.map((p, i) => <circle key={`hit${i}`} className="ctl-hit" cx={sx(p.x)} cy={sy(p.r)} r="20" onPointerDown={grabNearest} />)}
      {/* painted last: near the throat the points overlap and would hide the focused one */}
      {focused !== null && points[focused] && (
        <circle className="ctl-focus" cx={sx(points[focused].x)} cy={sy(points[focused].r)} r="8" />
      )}
    </svg></div>
  );
}
