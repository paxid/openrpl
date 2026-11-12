import { buildProfile, type ControlPoint, type GeometryResult, type Profile } from './geometry';

/**
 * Parametric chamber + nozzle contours.
 *
 * Throat: upstream circular arc of radius Ru·Rt and downstream arc of radius
 * Rd·Rt (Rao: 1.5 and 0.382). Convergent: straight cone at half-angle θc,
 * blended into the chamber cylinder by a fillet of radius Rf·Rt. Chamber
 * cylinder length from the characteristic length L* (Vc = L*·At, including
 * the convergent volume).
 *
 * Divergent:
 *  - conical: straight line at half-angle α from the downstream arc.
 *  - bell (Rao thrust-optimized parabola): quadratic Bézier from the arc's
 *    end N (wall angle θn) to the exit E (wall angle θe), with length
 *    Ln = Lf·(√ε − 1)·Rt / tan 15°. θn and θe come from a digitization of the
 *    Rao/Huzel & Huang charts (smoothed; interpolated in log ε and Lf).
 */

export type ContourFamily = 'conical' | 'bell' | 'custom';

export interface ContourSpec {
  family: ContourFamily;
  throatRadius: number;      // m
  expansionRatio: number;    // ε = Ae/At
  contractionRatio: number;  // CR = Ac/At
  convergentAngle: number;   // θc, degrees
  lstar: number;             // characteristic length L*, m
  conicalAngle: number;      // α, degrees (conical)
  bellFraction: number;      // Lf, 0.6–0.9 (bell)
  upstreamRadius: number;    // × Rt
  downstreamRadius: number;  // × Rt
  filletRadius: number;      // chamber-to-convergent fillet, × Rt
  customPoints?: ControlPoint[];  // family 'custom' (absolute, metres)
}

export const DEFAULT_CONTOUR: ContourSpec = {
  family: 'bell',
  throatRadius: 0.025,
  expansionRatio: 16,
  contractionRatio: 5.76,
  convergentAngle: 30,
  lstar: 1.0,
  conicalAngle: 15,
  bellFraction: 0.8,
  upstreamRadius: 1.5,
  downstreamRadius: 0.382,
  filletRadius: 1.0,
};

export interface ContourInfo {
  family: ContourFamily;
  Rt: number; Rc: number; Re: number;
  epsilon: number; contraction: number;
  thetaN: number; thetaE: number;     // degrees (conical: α, α)
  chamberLength: number;              // cylinder, m
  convergentLength: number;           // fillet start → throat, m
  nozzleLength: number;               // throat → exit, m
  totalLength: number;                // injector face → exit, m
  chamberVolume: number;              // injector face → throat, m³
  lstar: number;                      // achieved L*, m
  throatX: number;                    // throat station from the injector face, m
}

const D2R = Math.PI / 180;

// Rao/Huzel & Huang thrust-optimized parabola angles (degrees), digitized and
// smoothed so θn rises and θe falls monotonically with ε.
const RAO_EPS = [4, 5, 10, 20, 30, 40, 50, 100];
const RAO_TABLE: Record<'0.6' | '0.8' | '0.9', { tn: number[]; te: number[] }> = {
  '0.6': { tn: [26.5, 28.0, 32.0, 35.0, 36.2, 37.1, 37.6, 40.0], te: [20.5, 20.5, 16.0, 14.5, 14.0, 13.5, 13.0, 11.2] },
  '0.8': { tn: [21.5, 23.0, 26.3, 28.8, 30.0, 31.0, 31.5, 33.5], te: [14.0, 13.0, 11.0, 9.0, 8.5, 8.0, 7.5, 7.0] },
  '0.9': { tn: [20.0, 21.0, 24.0, 27.0, 28.5, 29.5, 30.2, 32.0], te: [11.5, 10.5, 8.0, 7.0, 6.5, 6.0, 6.0, 6.0] },
};

function interpLogEps(eps: number, ys: number[]): number {
  const le = Math.log(Math.min(RAO_EPS[RAO_EPS.length - 1], Math.max(RAO_EPS[0], eps)));
  for (let i = 0; i < RAO_EPS.length - 1; i++) {
    const a = Math.log(RAO_EPS[i]), b = Math.log(RAO_EPS[i + 1]);
    if (le <= b) return ys[i] + ((ys[i + 1] - ys[i]) * (le - a)) / (b - a);
  }
  return ys[ys.length - 1];
}

/** Rao parabola wall angles (degrees) at the inflection (θn) and exit (θe). */
export function raoAngles(eps: number, lf: number): { thetaN: number; thetaE: number } {
  const f = Math.min(0.9, Math.max(0.6, lf));
  const at = (key: '0.6' | '0.8' | '0.9') => ({
    tn: interpLogEps(eps, RAO_TABLE[key].tn), te: interpLogEps(eps, RAO_TABLE[key].te),
  });
  const [lo, hi, a, b] = f <= 0.8 ? [at('0.6'), at('0.8'), 0.6, 0.8] as const : [at('0.8'), at('0.9'), 0.8, 0.9] as const;
  const t = (f - a) / (b - a);
  return { thetaN: lo.tn + (hi.tn - lo.tn) * t, thetaE: lo.te + (hi.te - lo.te) * t };
}

interface Pt { x: number; r: number }

/** Dense wall polyline (throat at x = 0) plus geometry summary. */
export function generateContour(spec: ContourSpec): { points: Pt[]; info: ContourInfo } {
  const Rt = spec.throatRadius;
  const eps = Math.max(1.05, spec.expansionRatio);
  const CR = Math.max(1.2, spec.contractionRatio);
  const Re = Rt * Math.sqrt(eps), Rc = Rt * Math.sqrt(CR);
  const tc = Math.min(60, Math.max(10, spec.convergentAngle)) * D2R;
  const Ru = spec.upstreamRadius * Rt, Rd = spec.downstreamRadius * Rt, Rf = spec.filletRadius * Rt;

  // --- divergent ---------------------------------------------------------
  let thetaN: number, thetaE: number;
  const div: Pt[] = [];
  const arc = (cx: number, cr: number, rad: number, a0: number, a1: number, n: number, out: Pt[]) => {
    for (let q = 0; q <= n; q++) {
      const a = a0 + ((a1 - a0) * q) / n;
      out.push({ x: cx + rad * Math.cos(a), r: cr + rad * Math.sin(a) });
    }
  };
  if (spec.family === 'conical') {
    const alpha = Math.min(30, Math.max(5, spec.conicalAngle)) * D2R;
    thetaN = alpha / D2R; thetaE = thetaN;
    arc(0, Rt + Rd, Rd, -Math.PI / 2, alpha - Math.PI / 2, 24, div);
    const N = div[div.length - 1];
    const xE = N.x + (Re - N.r) / Math.tan(alpha);
    const n = 120;
    for (let q = 1; q <= n; q++) {
      const t = q / n;
      div.push({ x: N.x + (xE - N.x) * t, r: N.r + (Re - N.r) * t });
    }
  } else {
    const ang = raoAngles(eps, spec.bellFraction);
    thetaN = ang.thetaN; thetaE = ang.thetaE;
    const tn = thetaN * D2R, te = thetaE * D2R;
    arc(0, Rt + Rd, Rd, -Math.PI / 2, tn - Math.PI / 2, 24, div);
    const N = div[div.length - 1];
    const Ln = (spec.bellFraction * (Math.sqrt(eps) - 1) * Rt) / Math.tan(15 * D2R);
    const E = { x: Ln, r: Re };
    const m1 = Math.tan(tn), m2 = Math.tan(te);
    let Qx = (E.r - N.r + m1 * N.x - m2 * E.x) / (m1 - m2);
    Qx = Math.min(E.x, Math.max(N.x, Qx));
    const Q = { x: Qx, r: N.r + m1 * (Qx - N.x) };
    const n = 160;
    for (let q = 1; q <= n; q++) {
      const t = q / n, a = (1 - t) * (1 - t), b = 2 * (1 - t) * t, c = t * t;
      div.push({ x: a * N.x + b * Q.x + c * E.x, r: a * N.r + b * Q.r + c * E.r });
    }
  }

  // --- convergent (built from the throat backwards) ------------------------
  const conv: Pt[] = [];
  // upstream throat arc, from the cone tangent point down to the throat
  arc(0, Rt + Ru, Ru, -Math.PI / 2 - tc, -Math.PI / 2, 24, conv);
  const P1 = conv[0];                                  // cone meets the throat arc
  // The chamber must clear the throat arc; shrink the fillet if the cone would
  // otherwise have negative length (small contraction ratios).
  const RcMin = P1.r * 1.02;
  const RcUse = Math.max(Rc, RcMin);
  const RfUse = Math.min(Rf, Math.max(0, (RcUse - P1.r) / (1 - Math.cos(tc))));
  // Fillet circle (centre inside the gas, at r = Rc − Rf) is tangent to the
  // cylinder at its top and to the cone at T; the centre sits Rf from T along
  // the inward normal (−sin θc, −cos θc).
  const yFc = RcUse - RfUse;
  const nx = -Math.sin(tc), nr = -Math.cos(tc);
  const s = (yFc - P1.r - RfUse * nr) / Math.sin(tc); // distance upstream from P1 along the cone
  const cone0 = { x: P1.x - s * Math.cos(tc), r: P1.r + s * Math.sin(tc) };
  const Fc = { x: cone0.x + RfUse * nx, r: yFc };
  const fil: Pt[] = [];
  arc(Fc.x, Fc.r, RfUse, Math.PI / 2, Math.PI / 2 - tc, 16, fil); // cylinder tangent → cone tangent
  const coneLine: Pt[] = [];
  const nc = 24;
  for (let q = 1; q < nc; q++) {
    const t = q / nc;
    coneLine.push({ x: cone0.x + (P1.x - cone0.x) * t, r: cone0.r + (P1.r - cone0.r) * t });
  }
  const convergent = [...fil, ...coneLine, ...conv];
  const xConvStart = convergent[0].x;

  // --- chamber cylinder from L* ------------------------------------------------
  const At = Math.PI * Rt * Rt;
  let Vconv = 0;
  for (let q = 1; q < convergent.length; q++) {
    const a = convergent[q - 1], b = convergent[q];
    Vconv += (Math.PI / 3) * (b.x - a.x) * (a.r * a.r + a.r * b.r + b.r * b.r);
  }
  const Vtarget = spec.lstar * At;
  const Lcyl = Math.max(0.3 * RcUse, (Vtarget - Vconv) / (Math.PI * RcUse * RcUse));
  const x0 = xConvStart - Lcyl;
  const cyl: Pt[] = [];
  const ncyl = 20;
  for (let q = 0; q < ncyl; q++) cyl.push({ x: x0 + (Lcyl * q) / ncyl, r: RcUse });

  const raw = [...cyl, ...convergent, ...div.slice(1)];
  // shift so the injector face is x = 0; enforce strictly increasing x
  const points: Pt[] = [];
  for (const p of raw) {
    const x = p.x - x0;
    if (points.length && x <= points[points.length - 1].x + 1e-12) continue;
    points.push({ x, r: p.r });
  }
  const chamberVolume = Vconv + Math.PI * RcUse * RcUse * Lcyl;
  const end = points[points.length - 1];
  return {
    points,
    info: {
      family: spec.family, Rt, Rc: RcUse, Re: end.r, epsilon: (end.r * end.r) / (Rt * Rt),
      contraction: (RcUse * RcUse) / (Rt * Rt),
      thetaN, thetaE,
      chamberLength: Lcyl, convergentLength: -xConvStart, nozzleLength: end.x + x0,
      totalLength: end.x, chamberVolume, lstar: chamberVolume / At, throatX: -x0,
    },
  };
}

/** Resample a single-valued wall polyline onto n uniform stations as a Profile. */
export function profileFromPolyline(points: Pt[], n = 300): GeometryResult {
  if (points.length < 4) return { ok: false, error: 'Contour needs at least 4 points.' };
  const x0 = points[0].x, x1 = points[points.length - 1].x;
  const x = new Float64Array(n), r = new Float64Array(n), A = new Float64Array(n);
  let seg = 0;
  for (let i = 0; i < n; i++) {
    const xi = x0 + ((x1 - x0) * i) / (n - 1);
    while (seg < points.length - 2 && points[seg + 1].x < xi) seg++;
    const a = points[seg], b = points[seg + 1];
    const t = Math.min(1, Math.max(0, (xi - a.x) / (b.x - a.x || 1)));
    x[i] = xi; r[i] = a.r + (b.r - a.r) * t; A[i] = Math.PI * r[i] * r[i];
  }
  let throatIndex = 0;
  for (let i = 1; i < n; i++) if (A[i] < A[throatIndex]) throatIndex = i;
  if (throatIndex === 0 || throatIndex === n - 1) {
    return { ok: false, error: 'Contour must converge to an interior throat and re-expand.' };
  }
  if (r.some((v) => !(v > 0))) return { ok: false, error: 'Wall radius must be positive everywhere.' };
  // The polyline's true throat radius can fall between stations; use it exactly.
  let rMin = Infinity, xMin = x[throatIndex];
  for (const p of points) if (p.r < rMin) { rMin = p.r; xMin = p.x; }
  const Astar = Math.PI * rMin * rMin;
  const profile: Profile = {
    x, r, A, n, throatIndex, xThroat: xMin, Astar, Ae: A[n - 1], epsilon: A[n - 1] / Astar,
  };
  return { ok: true, profile };
}

/** Full geometry for a contour spec: Profile plus summary (custom uses its spline). */
export function contourGeometry(spec: ContourSpec): { geometry: GeometryResult; info: ContourInfo | null; polyline: Pt[] } {
  if (spec.family === 'custom') {
    const pts = spec.customPoints ?? [];
    const geometry = buildProfile(pts);
    if (!geometry.ok) return { geometry, info: null, polyline: [] };
    const p = geometry.profile;
    const scale = spec.throatRadius > 0 ? spec.throatRadius / p.r[p.throatIndex] : 1;
    const scaled = scale !== 1 ? buildProfile(pts.map((q) => ({ x: q.x * scale, r: q.r * scale }))) : geometry;
    if (!scaled.ok) return { geometry: scaled, info: null, polyline: [] };
    const q = scaled.profile;
    const polyline = Array.from({ length: q.n }, (_, i) => ({ x: q.x[i] - q.x[0], r: q.r[i] }));
    const Rt = q.r[q.throatIndex];
    const At = Math.PI * Rt * Rt;
    let Vc = 0;
    for (let i = 1; i <= q.throatIndex; i++) Vc += 0.5 * (q.A[i] + q.A[i - 1]) * (q.x[i] - q.x[i - 1]);
    const info: ContourInfo = {
      family: 'custom', Rt, Rc: q.r[0], Re: q.r[q.n - 1], epsilon: q.epsilon,
      contraction: (q.r[0] * q.r[0]) / (Rt * Rt), thetaN: NaN, thetaE: NaN,
      chamberLength: NaN, convergentLength: NaN,
      nozzleLength: q.x[q.n - 1] - q.xThroat, totalLength: q.x[q.n - 1] - q.x[0],
      chamberVolume: Vc, lstar: Vc / At, throatX: q.xThroat - q.x[0],
    };
    return { geometry: profileFromPolyline(polyline), info, polyline };
  }
  const { points, info } = generateContour(spec);
  return { geometry: profileFromPolyline(points), info, polyline: points };
}
