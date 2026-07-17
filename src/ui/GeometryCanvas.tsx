import { useCallback, useEffect, useRef, useState } from 'react';
import type { ControlPoint, GeometryResult } from '../physics/geometry';
import type { EngineSolution } from '../physics/engine';
import type { PlumeModel } from '../physics/plume';
import { inferno } from './colormap';

interface Props {
  points: ControlPoint[];
  onChange(points: ControlPoint[]): void;
  geometry: GeometryResult;
  solution: EngineSolution | null;
  plume: PlumeModel | null;
  fire: { t: number; phase: string } | null;
}

const VB_W = 1000, VB_H = 520, PAD = 70;
const M_SCALE_MAX = 5; // Mach value mapped to top of colormap
const ANIM = typeof matchMedia !== 'undefined'
  && !matchMedia('(prefers-reduced-motion: reduce)').matches;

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
  const [drag, setDrag] = useState<number | null>(null);
  const [phase, setPhase] = useState(0);

  const firing = fire !== null;
  const plumeAlive = geometry.ok && !!plume && plume.nodes.length > 1;

  // Exhaust motion: traveling-wave wobble on the envelope, advanced by a cheap
  // interval instead of SVG filters (feTurbulence/feGaussianBlur rasterize on
  // the CPU every frame and were the main source of page lag).
  useEffect(() => {
    if (!ANIM || !plumeAlive) return;
    const id = window.setInterval(
      () => setPhase((p) => (p + 1) % 1_000_000),
      firing ? 40 : 90,
    );
    return () => window.clearInterval(id);
  }, [plumeAlive, firing]);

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
  }, [k, xMin, cy]);

  const onPointerMove = (e: React.PointerEvent) => {
    if (drag === null) return;
    const w = toWorld(e);
    const next = points.slice();
    const loX = drag > 0 ? points[drag - 1].x + 2e-3 : points[drag].x;
    const hiX = drag < points.length - 1 ? points[drag + 1].x - 2e-3 : points[drag].x;
    next[drag] = {
      x: drag === 0 || drag === points.length - 1
        ? points[drag].x                             // endpoints keep x
        : Math.min(hiX, Math.max(loX, w.x)),
      r: Math.min(0.25, Math.max(0.004, w.r)),
    };
    onChange(next);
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
  // Inferno palette: the interior flows visually into the orange exhaust.
  const stops = profile && solution
    ? Array.from({ length: Math.ceil(profile.n / 6) }, (_, j) => {
        const i = Math.min(profile.n - 1, j * 6);
        return {
          off: (i / (profile.n - 1)) * 100,
          color: inferno(solution.M[i] / M_SCALE_MAX),
        };
      })
    : [];

  // Plume envelopes (world x measured from the exit plane): densified node
  // radii with a traveling-wave wobble — structures convect downstream like a
  // real jet, at path-regen cost only (no SVG filters).
  const xe = profile ? profile.x[profile.n - 1] : 0;
  const exitColor = solution ? inferno(solution.Me / M_SCALE_MAX) : 'rgb(0,0,0)';
  const plumeReserve = 1.2 * xSpan;
  const psf = plume && plume.length > 0 ? Math.min(1, plumeReserve / plume.length) : 1;
  let plumeBody = '', plumeMid = '', plumeHalo = '', corePath = '';
  if (profile && plume && plume.nodes.length > 1) {
    const reWorld = Math.max(1e-6, profile.r[profile.n - 1]);
    const nodes = plume.nodes;
    const rAt = (xw: number): number => {
      if (xw <= nodes[0].x) return nodes[0].r;
      for (let i = 1; i < nodes.length; i++) {
        if (xw <= nodes[i].x) {
          const f = (xw - nodes[i - 1].x) / Math.max(1e-9, nodes[i].x - nodes[i - 1].x);
          return nodes[i - 1].r + (nodes[i].r - nodes[i - 1].r) * f;
        }
      }
      return nodes[nodes.length - 1].r;
    };
    // ONE shared wobble field for every layer: layers are scaled copies of the
    // same wobbled radius, so their edges nest — they can never cross — and the
    // scale factor itself tapers in from exactly 1 at the lip, so every layer
    // meets the nozzle exit flush with the hardware.
    const ph = phase * 0.55;
    const wobbled = (xw: number): number => {
      const r = rAt(xw);
      if (!ANIM) return r;
      const s = xw / reWorld;
      const grow = Math.min(1, s / 1.6); // attached at the lip
      const amp = (firing ? 1.6 : 1) * (1 + 0.25 * Math.sin(0.13 * ph)); // slow breathing
      return r * (1
        + 0.05 * amp * grow * Math.sin(1.9 * s - ph)
        + 0.028 * amp * grow * Math.sin(4.7 * s + 1.7 - 1.73 * ph));
    };
    const env = (rScale: number, lengthFrac: number): string => {
      const L = plume.length * lengthFrac;
      const M = 26;
      const top: { x: number; y: number }[] = [];
      const bot: { x: number; y: number }[] = [];
      for (let s = 0; s <= M; s++) {
        const xw = (s / M) * L;
        const fanIn = Math.min(1, (xw / reWorld) / 1.2);   // layer scale grows from the lip
        const layerScale = 1 + (rScale - 1) * (rScale > 1 ? fanIn : 1);
        const taper = lengthFrac < 1 && s === M ? 0.3 : 1; // close short envelopes
        const r = wobbled(xw) * layerScale * taper;
        const xv = sx(xe + psf * xw);
        top.push({ x: xv, y: cy - r * k });
        bot.push({ x: xv, y: cy + r * k });
      }
      bot.reverse();
      return `${smoothPath(top)} ${smoothPath(bot).replace(/^M/, 'L')} Z`;
    };
    plumeBody = env(1, 1);
    plumeMid = env(1.12, 1);
    plumeHalo = env(1.26, 1);
    corePath = env(0.45, 0.72);
  }

  const engineOn = solution && solution.regime !== 'no-flow' && solution.regime !== 'unchoked';

  return (
    <svg
      ref={svgRef} className={`geometry-canvas${firing ? ' firing' : ''}`}
      viewBox={`0 0 ${VB_W} ${VB_H}`}
      onPointerMove={onPointerMove}
      onPointerUp={() => setDrag(null)}
      onDoubleClick={onDoubleClick}
      role="application" aria-label="Nozzle geometry editor"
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
          <stop offset="0%" stopColor="#20283f" />
          <stop offset="10%" stopColor="#5a6584" />
          <stop offset="22%" stopColor="#9aa5c4" />
          <stop offset="38%" stopColor="#3c4668" />
          <stop offset="50%" stopColor="#232b47" />
          <stop offset="62%" stopColor="#3c4668" />
          <stop offset="78%" stopColor="#9aa5c4" />
          <stop offset="90%" stopColor="#5a6584" />
          <stop offset="100%" stopColor="#20283f" />
        </linearGradient>
        <radialGradient id="flashGrad">
          <stop offset="0%" stopColor="#fff6e0" stopOpacity="0.9" />
          <stop offset="45%" stopColor="#ffb45e" stopOpacity="0.5" />
          <stop offset="100%" stopColor="#ffb45e" stopOpacity="0" />
        </radialGradient>
        <linearGradient id="legendGrad">
          {[0, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 1].map((f) => (
            <stop key={f} offset={`${f * 100}%`} stopColor={inferno(f)} />
          ))}
        </linearGradient>
        <radialGradient id="diamondHalo">
          <stop offset="0%" stopColor="#ffd9a0" stopOpacity="0.75" />
          <stop offset="60%" stopColor="#ffb45e" stopOpacity="0.28" />
          <stop offset="100%" stopColor="#ffb45e" stopOpacity="0" />
        </radialGradient>
        <pattern id="grid" width="40" height="40" patternUnits="userSpaceOnUse">
          <path d="M 40 0 L 0 0 0 40" fill="none" stroke="#161d36" strokeWidth="1" />
        </pattern>
      </defs>

      <rect width={VB_W} height={VB_H} fill="url(#grid)" />

      <g className={firing ? 'rumble' : undefined}>
        {/* exhaust: stacked wobbled envelopes make a filter-free soft edge,
            white-hot core, then Mach disks with gradient halos */}
        {plumeBody && (
          <g>
            <path d={plumeHalo} fill="url(#plumeGrad)" opacity="0.14" />
            <path d={plumeMid} fill="url(#plumeGrad)" opacity="0.26" />
            <path d={plumeBody} fill="url(#plumeGrad)" opacity="0.85" />
            {corePath && engineOn && (
              <path d={corePath} fill="url(#coreGrad)" />
            )}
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
          <path d={innerPath} fill="#141a30" />
        )}

        {/* ignition flash at the throat */}
        {profile && fire?.phase === 'IGNITION' && (
          <circle cx={sx(profile.xThroat)} cy={cy} r={0.9 * k * rMax} fill="url(#flashGrad)" />
        )}

        {/* engine hardware: wall bands, seams, injector head, flange */}
        {profile && (
          <g>
            <path d={bandTop} fill="url(#metal)" stroke="#0b0e1a" strokeWidth="0.5" />
            <path d={bandBot} fill="url(#metal)" stroke="#0b0e1a" strokeWidth="0.5" />
            <path d={seamTop} fill="none" stroke="rgba(10, 13, 26, 0.45)" strokeWidth="1" />
            <path d={seamBot} fill="none" stroke="rgba(10, 13, 26, 0.45)" strokeWidth="1" />
            {/* bright gas-side lip line */}
            <path d={innerPath} fill="none" stroke="#aab4d4" strokeWidth="1.2" opacity="0.85" />
            {/* injector head plate + bolts */}
            {(() => {
              const rc = profile.r[0] + tw;
              const wPlate = Math.max(8, 0.045 * xSpan * k);
              const x0v = sx(profile.x[0]);
              return (
                <g>
                  <rect
                    x={x0v - wPlate} y={cy - rc * k} width={wPlate} height={2 * rc * k}
                    rx="3" fill="url(#metal)" stroke="#0b0e1a" strokeWidth="0.5"
                  />
                  {[-0.65, 0, 0.65].map((f) => (
                    <circle key={f} cx={x0v - wPlate / 2} cy={cy + f * rc * k * 0.8}
                      r="2.4" fill="#141a30" stroke="#5a6584" strokeWidth="0.8" />
                  ))}
                  {/* chamber flange ring */}
                  <rect
                    x={x0v + 0.055 * xSpan * k} y={cy - rc * k - 2}
                    width="5" height={2 * rc * k + 4}
                    rx="2" fill="url(#metal)" stroke="#0b0e1a" strokeWidth="0.5"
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
        stroke="#3d4566" strokeWidth="1" strokeDasharray="18 6 3 6" opacity="0.9"
      />

      {/* throat marker */}
      {profile && (
        <g fontFamily="var(--mono)" fontSize="10" fill="#7b87a8">
          <line
            x1={sx(profile.xThroat)} y1={sy(profile.r[profile.throatIndex] + tw) - 14}
            x2={sx(profile.xThroat)} y2={sy(profile.r[profile.throatIndex] + tw) - 2}
            stroke="#ffa02e" strokeWidth="1.5"
          />
          <text x={sx(profile.xThroat)} y={sy(profile.r[profile.throatIndex] + tw) - 20}
            textAnchor="middle" fill="#ffa02e">
            THROAT ⌀{(2000 * profile.r[profile.throatIndex]).toFixed(1)}mm
          </text>
        </g>
      )}

      {/* shock marker */}
      {profile && solution?.shockX != null && (
        <g>
          <line
            x1={sx(solution.shockX)} y1={cy - 0.98 * k * rMax}
            x2={sx(solution.shockX)} y2={cy + 0.98 * k * rMax}
            stroke="#f85149" strokeWidth="1.5" strokeDasharray="6 4"
          />
          <text
            x={sx(solution.shockX) + 6} y={cy - 0.98 * k * rMax + 12}
            fontFamily="var(--mono)" fontSize="10" fill="#f85149"
          >NORMAL SHOCK</text>
        </g>
      )}

      {/* firing clock */}
      {fire && (
        <text
          x={PAD - 30} y={32} fontFamily="var(--mono)" fontSize="14"
          fill="#ffa02e" letterSpacing="2"
        >
          T+{fire.t.toFixed(2)}s · {fire.phase}
        </text>
      )}

      {/* Mach legend */}
      <g fontFamily="var(--mono)" fontSize="9" fill="#7b87a8">
        <text x={PAD - 30} y={VB_H - 34} letterSpacing="2">MACH</text>
        <rect x={PAD - 30} y={VB_H - 28} width="140" height="8"
          fill="url(#legendGrad)" rx="2" />
        <text x={PAD - 30} y={VB_H - 8}>0</text>
        <text x={PAD - 30 + 140} y={VB_H - 8} textAnchor="end">{M_SCALE_MAX}+</text>
      </g>

      {/* title block */}
      <g fontFamily="var(--mono)" fontSize="10" fill="#4a5578">
        <text x={VB_W - PAD} y={VB_H - 18} textAnchor="end">
          OPENRPL — SECTION A-A — SCALE AUTO
        </text>
      </g>

      {/* control points */}
      {points.map((p, i) => (
        <circle
          key={i} className="ctl-pt" cx={sx(p.x)} cy={sy(p.r)} r="6"
          fill={drag === i ? '#ffa02e' : '#0b0e1a'}
          stroke={drag === i ? '#ffa02e' : '#8b96b5'} strokeWidth="1.5"
          style={{ cursor: 'grab' }}
          onPointerDown={(e) => {
            setDrag(i);
            try {
              (e.target as Element).setPointerCapture(e.pointerId);
            } catch {
              // pointer already lost (pen/touch) — drag still tracks via svg moves
            }
          }}
          onClick={(e) => removePoint(i, e)}
        />
      ))}
    </svg>
  );
}
