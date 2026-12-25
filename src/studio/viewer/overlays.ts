import { cellAt, columnAt, type Mesh } from '../../physics2d/mesh';
import { windowInk } from '../../ui/theme';

/** World ↔ canvas (CSS px) mapping. The canvas centre line is r = rc. */
export interface VT { z0: number; span: number; rc: number; rHalf: number; W: number; H: number }

export function makeVT(view: { z0: number; span: number; rc: number }, W: number, H: number): VT {
  return { ...view, rHalf: (view.span * H) / W / 2, W, H };
}
export const px = (vt: VT, z: number) => ((z - vt.z0) / vt.span) * vt.W;
export const py = (vt: VT, r: number) => vt.H / 2 - ((r - vt.rc) / vt.rHalf) * (vt.H / 2);
export function worldAt(vt: VT, x: number, y: number): [number, number] {
  return [vt.z0 + (x / vt.W) * vt.span, vt.rc + ((vt.H / 2 - y) / (vt.H / 2)) * vt.rHalf];
}

const node = (m: Mesh, i: number, j: number) => m.RN[i * (m.ny + 1) + j];

const CANVAS_FONT = '11px B612, "Panel Greek", system-ui, sans-serif';

let hatch: { fill: string; pattern: CanvasPattern | null } | null = null;
function bodyPattern(ctx: CanvasRenderingContext2D): CanvasPattern | string {
  const { body: fill, muted } = windowInk();
  if (hatch?.fill === fill) return hatch.pattern ?? fill;
  const t = document.createElement('canvas');
  t.width = 10; t.height = 10;
  const g = t.getContext('2d');
  if (!g) return fill;
  g.fillStyle = fill;
  g.fillRect(0, 0, 10, 10);
  g.strokeStyle = muted;
  g.globalAlpha = 0.35;
  g.beginPath();
  g.moveTo(-1, 11); g.lineTo(11, -1);
  g.moveTo(-1, 1); g.lineTo(1, -1);
  g.moveTo(9, 11); g.lineTo(11, 9);
  g.stroke();
  hatch = { fill, pattern: ctx.createPattern(t, 'repeat') };
  return hatch.pattern ?? fill;
}

/** Engine body (section-hatched) and the exact wall line, both half-planes. */
export function drawBody(ctx: CanvasRenderingContext2D, vt: VT, m: Mesh, body: 'base' | 'thin'): void {
  if (m.nozzleRows === undefined || m.exitColumn === undefined) return;
  const J = m.nozzleRows, iE = m.exitColumn;
  const far = Math.abs(vt.rc) + vt.rHalf * 2 + node(m, 0, m.ny);
  ctx.save();
  ctx.fillStyle = bodyPattern(ctx);
  for (const s of [1, -1]) {
    ctx.beginPath();
    for (let i = 0; i <= iE; i++) {
      const x = px(vt, m.zf[i]), y = py(vt, s * node(m, i, J));
      if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    }
    if (body === 'base') {
      ctx.lineTo(px(vt, m.zf[iE]), py(vt, s * far));
      ctx.lineTo(px(vt, m.zf[0]) - 40, py(vt, s * far));
      ctx.lineTo(px(vt, m.zf[0]) - 40, py(vt, s * node(m, 0, J)));
    } else {
      for (let i = iE; i >= 0; i--) ctx.lineTo(px(vt, m.zf[i]), py(vt, s * node(m, i, J + 1)));
    }
    ctx.closePath();
    ctx.fill();
  }
  ctx.strokeStyle = windowInk().ink;
  ctx.lineWidth = 1.6;
  ctx.lineJoin = 'round';
  for (const s of [1, -1]) {
    ctx.beginPath();
    for (let i = 0; i <= iE; i++) {
      const x = px(vt, m.zf[i]), y = py(vt, s * node(m, i, J));
      if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    }
    if (body === 'base') ctx.lineTo(px(vt, m.zf[iE]), py(vt, s * far));
    else for (let i = iE; i >= 0; i--) ctx.lineTo(px(vt, m.zf[i]), py(vt, s * node(m, i, J + 1)));
    ctx.stroke();
  }
  // injector face
  ctx.strokeStyle = `${windowInk().ink}99`;
  ctx.beginPath();
  ctx.moveTo(px(vt, m.zf[0]), py(vt, node(m, 0, J)));
  ctx.lineTo(px(vt, m.zf[0]), py(vt, -node(m, 0, J)));
  ctx.stroke();
  ctx.restore();
}

export function drawAxis(ctx: CanvasRenderingContext2D, vt: VT): void {
  ctx.save();
  ctx.strokeStyle = `${windowInk().ink}66`;
  ctx.lineWidth = 1;
  ctx.setLineDash([16, 6, 3, 6]);
  ctx.beginPath();
  ctx.moveTo(0, py(vt, 0)); ctx.lineTo(vt.W, py(vt, 0));
  ctx.stroke();
  ctx.restore();
}

/** Grid lines, thinned so at most ~maxLines show per direction. */
export function drawMeshLines(ctx: CanvasRenderingContext2D, vt: VT, m: Mesh, maxLines = 140): void {
  ctx.save();
  ctx.strokeStyle = 'rgba(220, 227, 245, 0.16)';
  ctx.lineWidth = 0.7;
  const iMin = columnAt(m, vt.z0), iMax = columnAt(m, vt.z0 + vt.span) + 1;
  const si = Math.max(1, Math.ceil((iMax - iMin) / maxLines));
  const sj = Math.max(1, Math.ceil(m.ny / maxLines));
  ctx.beginPath();
  for (const s of [1, -1]) {
    for (let i = iMin; i <= Math.min(m.nx, iMax); i += si) {
      ctx.moveTo(px(vt, m.zf[i]), py(vt, 0));
      ctx.lineTo(px(vt, m.zf[i]), py(vt, s * node(m, i, m.ny)));
    }
    for (let j = 0; j <= m.ny; j += sj) {
      for (let i = iMin; i <= Math.min(m.nx, iMax); i++) {
        const x = px(vt, m.zf[i]), y = py(vt, s * node(m, i, j));
        if (i === iMin) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      }
    }
  }
  ctx.stroke();
  ctx.restore();
}

/** Iso-lines of a cell field by marching squares on cell centres. */
export function drawIsolines(
  ctx: CanvasRenderingContext2D, vt: VT, m: Mesh, f: Float32Array, levels: number[],
  color: string, width = 1, dash: number[] = [],
): void {
  const { nx, ny, zc, rc, solid } = m;
  const iMin = Math.max(0, columnAt(m, vt.z0) - 1), iMax = Math.min(nx - 1, columnAt(m, vt.z0 + vt.span) + 1);
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.setLineDash(dash);
  ctx.beginPath();
  const seg = (z1: number, r1: number, z2: number, r2: number) => {
    for (const s of [1, -1]) {
      ctx.moveTo(px(vt, z1), py(vt, s * r1));
      ctx.lineTo(px(vt, z2), py(vt, s * r2));
    }
  };
  for (const L of levels) {
    for (let j = 0; j < ny - 1; j++) {
      for (let i = iMin; i < iMax; i++) {
        const a = j * nx + i, b = a + 1, c = a + nx + 1, d = a + nx;
        if (solid[a] || solid[b] || solid[c] || solid[d]) continue;
        const va = f[a], vb = f[b], vc = f[c], vd = f[d];
        let idx = 0;
        if (va > L) idx |= 1;
        if (vb > L) idx |= 2;
        if (vc > L) idx |= 4;
        if (vd > L) idx |= 8;
        if (idx === 0 || idx === 15) continue;
        const za = zc[i], zb = zc[i + 1], ra = rc[a], rb = rc[b], rcc = rc[c], rd = rc[d];
        const lerp = (v1: number, v2: number) => (L - v1) / (v2 - v1);
        // edge points: ab (bottom), bc (right), cd (top), da (left)
        const tab = lerp(va, vb), tbc = lerp(vb, vc), tcd = lerp(vd, vc), tda = lerp(va, vd);
        const pab: [number, number] = [za + (zb - za) * tab, ra + (rb - ra) * tab];
        const pbc: [number, number] = [zb, rb + (rcc - rb) * tbc];
        const pcd: [number, number] = [za + (zb - za) * tcd, rd + (rcc - rd) * tcd];
        const pda: [number, number] = [za, ra + (rd - ra) * tda];
        const S = (p: [number, number], q: [number, number]) => seg(p[0], p[1], q[0], q[1]);
        switch (idx) {
          case 1: case 14: S(pda, pab); break;
          case 2: case 13: S(pab, pbc); break;
          case 3: case 12: S(pda, pbc); break;
          case 4: case 11: S(pbc, pcd); break;
          case 6: case 9: S(pab, pcd); break;
          case 7: case 8: S(pda, pcd); break;
          case 5: S(pda, pab); S(pbc, pcd); break;
          case 10: S(pab, pbc); S(pcd, pda); break;
        }
      }
    }
  }
  ctx.stroke();
  ctx.restore();
}

/** Bilinear sample of a cell field at (z, r) using the four nearest cell centres. */
export function sampleField(m: Mesh, f: Float32Array, z: number, r: number): number {
  const k = cellAt(m, z, r);
  if (k < 0 || m.solid[k]) return NaN;
  const { nx, ny, zc, rc, solid } = m;
  const i = k % nx, j = (k - i) / nx;
  const ar = Math.abs(r);
  const i2 = z >= zc[i] ? Math.min(nx - 1, i + 1) : Math.max(0, i - 1);
  const j2 = ar >= rc[k] ? Math.min(ny - 1, j + 1) : Math.max(0, j - 1);
  const k2 = j * nx + i2, k3 = j2 * nx + i, k4 = j2 * nx + i2;
  const tz = i2 === i ? 0 : (z - zc[i]) / (zc[i2] - zc[i]);
  const tr = j2 === j ? 0 : (ar - rc[k]) / (rc[k3] - rc[k]);
  const v = (q: number, fallback: number) => (solid[q] ? fallback : f[q]);
  const f1 = f[k], f2 = v(k2, f1), f3 = v(k3, f1), f4 = v(k4, f3);
  return (1 - tz) * (1 - tr) * f1 + tz * (1 - tr) * f2 + (1 - tz) * tr * f3 + tz * tr * f4;
}

/** Streamlines (RK2) from seed points; drawn in both half-planes. */
export function drawStreamlines(
  ctx: CanvasRenderingContext2D, vt: VT, m: Mesh, u: Float32Array, v: Float32Array,
  seeds: [number, number][], color: string,
): void {
  const zMax = m.zf[m.nx], zMin = m.zf[0];
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = 1;
  for (const seed of seeds) {
    const pts: [number, number][] = [seed];
    let [z, r] = seed;
    for (let step = 0; step < 3000; step++) {
      const k = cellAt(m, z, r);
      if (k < 0 || m.solid[k]) break;
      const i = k % m.nx;
      const h = 0.6 * Math.min(m.dz[i], m.hr[k]);
      const u1 = sampleField(m, u, z, r), v1 = sampleField(m, v, z, r);
      const s1 = Math.hypot(u1, v1);
      if (!(s1 > 0.5)) break;
      const zm = z + (0.5 * h * u1) / s1, rm = r + (0.5 * h * v1) / s1;
      const u2 = sampleField(m, u, zm, rm), v2 = sampleField(m, v, zm, rm);
      const s2 = Math.hypot(u2, v2);
      if (!(s2 > 0.5)) break;
      z += (h * u2) / s2; r += (h * v2) / s2;
      if (r < 0) r = 0;
      if (z < zMin || z > zMax) break;
      pts.push([z, r]);
    }
    if (pts.length < 3) continue;
    for (const s of [1, -1]) {
      ctx.beginPath();
      pts.forEach(([pz, pr], q) => {
        const x = px(vt, pz), y = py(vt, s * pr);
        if (q === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      });
      ctx.stroke();
    }
  }
  ctx.restore();
}

/** Velocity arrows on a screen-space lattice. */
export function drawVectors(
  ctx: CanvasRenderingContext2D, vt: VT, m: Mesh, u: Float32Array, v: Float32Array, spacing = 36,
): void {
  let vmax = 0;
  for (let k = 0; k < u.length; k++) {
    if (m.solid[k]) continue;
    const s = Math.hypot(u[k], v[k]);
    if (s > vmax) vmax = s;
  }
  if (!(vmax > 0)) return;
  ctx.save();
  ctx.strokeStyle = 'rgba(240, 244, 255, 0.75)';
  ctx.fillStyle = 'rgba(240, 244, 255, 0.75)';
  ctx.lineWidth = 1;
  for (let y = spacing / 2; y < vt.H; y += spacing) {
    for (let x = spacing / 2; x < vt.W; x += spacing) {
      const [z, r] = worldAt(vt, x, y);
      const s = r < 0 ? -1 : 1;
      const uu = sampleField(m, u, z, r), vv = s * sampleField(m, v, z, r);
      if (!Number.isFinite(uu) || !Number.isFinite(vv)) continue;
      const mag = Math.hypot(uu, vv);
      if (mag < 0.02 * vmax) continue;
      const L = (spacing * 0.85 * mag) / vmax;
      const dx = (uu / mag) * L, dy = (-vv / mag) * L;
      ctx.beginPath();
      ctx.moveTo(x - dx / 2, y - dy / 2);
      ctx.lineTo(x + dx / 2, y + dy / 2);
      ctx.stroke();
      const a = Math.atan2(dy, dx);
      ctx.beginPath();
      ctx.moveTo(x + dx / 2, y + dy / 2);
      ctx.lineTo(x + dx / 2 - 5 * Math.cos(a - 0.4), y + dy / 2 - 5 * Math.sin(a - 0.4));
      ctx.lineTo(x + dx / 2 - 5 * Math.cos(a + 0.4), y + dy / 2 - 5 * Math.sin(a + 0.4));
      ctx.closePath();
      ctx.fill();
    }
  }
  ctx.restore();
}

export interface ProbeMark { z: number; r: number; label: string; color: string }

export function drawProbes(ctx: CanvasRenderingContext2D, vt: VT, probes: ProbeMark[]): void {
  ctx.save();
  ctx.font = CANVAS_FONT;
  for (const p of probes) {
    const x = px(vt, p.z), y = py(vt, p.r);
    ctx.strokeStyle = windowInk().bg;
    ctx.fillStyle = p.color;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(x, y, 5, 0, 2 * Math.PI);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#ffffff';
    ctx.fillText(p.label, x + 8, y - 6);
  }
  ctx.restore();
}

export function drawSegment(
  ctx: CanvasRenderingContext2D, vt: VT, a: [number, number], b: [number, number], color: string,
): void {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = 1.5;
  ctx.setLineDash([6, 4]);
  ctx.beginPath();
  ctx.moveTo(px(vt, a[0]), py(vt, a[1]));
  ctx.lineTo(px(vt, b[0]), py(vt, b[1]));
  ctx.stroke();
  ctx.setLineDash([]);
  for (const p of [a, b]) {
    ctx.beginPath();
    ctx.arc(px(vt, p[0]), py(vt, p[1]), 4, 0, 2 * Math.PI);
    ctx.fill();
  }
  ctx.restore();
}

/** Colour bar with title and three tick labels, bottom-left. */
export function drawLegend(
  ctx: CanvasRenderingContext2D, W: number, H: number, lut: Uint8Array,
  title: string, ticks: [string, string, string],
): void {
  const pad = W < 640 ? 12 : 20;
  const barW = Math.min(200, W * 0.3), barH = 8;
  const bx = pad, by = H - 34;
  ctx.save();
  ctx.fillStyle = `${windowInk().bg}d1`;
  ctx.beginPath();
  ctx.roundRect(bx - 10, by - 25, barW + 20, 54, 4);
  ctx.fill();
  for (let x = 0; x < barW; x++) {
    const li = Math.round((x / (barW - 1)) * 255) * 3;
    ctx.fillStyle = `rgb(${lut[li]},${lut[li + 1]},${lut[li + 2]})`;
    ctx.fillRect(bx + x, by, 1.5, barH);
  }
  ctx.font = CANVAS_FONT;
  ctx.fillStyle = windowInk().ink;
  ctx.textAlign = 'left';
  ctx.fillText(title, bx, by - 9);
  ctx.fillText(ticks[0], bx, by + barH + 14);
  ctx.textAlign = 'center';
  ctx.fillText(ticks[1], bx + barW / 2, by + barH + 14);
  ctx.textAlign = 'right';
  ctx.fillText(ticks[2], bx + barW, by + barH + 14);
  ctx.restore();
}

/** Length scale bar (1–2–5 rounding), bottom-right. */
export function drawScaleBar(ctx: CanvasRenderingContext2D, vt: VT): void {
  const target = vt.span * 0.15;
  const p10 = Math.pow(10, Math.floor(Math.log10(target)));
  const len = [1, 2, 5, 10].map((m) => m * p10).reduce((a, b) => (Math.abs(b - target) < Math.abs(a - target) ? b : a));
  const w = (len / vt.span) * vt.W;
  const x1 = vt.W - 24, x0 = x1 - w, y = vt.H - 22;
  ctx.save();
  ctx.strokeStyle = windowInk().ink;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(x0, y - 4); ctx.lineTo(x0, y); ctx.lineTo(x1, y); ctx.lineTo(x1, y - 4);
  ctx.stroke();
  ctx.font = CANVAS_FONT;
  ctx.fillStyle = windowInk().ink;
  ctx.textAlign = 'center';
  ctx.fillText(len >= 1 ? `${len.toFixed(0)} m` : `${(len * 1000).toFixed(0)} mm`, (x0 + x1) / 2, y - 7);
  ctx.restore();
}

/** Default streamline seeds: across the chamber, and along the top boundary (entrainment). */
export function defaultSeeds(m: Mesh): [number, number][] {
  const seeds: [number, number][] = [];
  if (m.nozzleRows !== undefined) {
    const z = m.zc[1];
    const rw = node(m, 1, m.nozzleRows);
    for (let q = 1; q <= 7; q++) seeds.push([z, (rw * q) / 8]);
  }
  const zEnd = m.zf[m.nx], zStart = m.exitColumn !== undefined ? m.zf[m.exitColumn] : m.zf[0];
  const top = node(m, m.nx, m.ny) * 0.97;
  for (let q = 0; q < 8; q++) seeds.push([zStart + ((zEnd - zStart) * (q + 0.5)) / 8, top]);
  return seeds;
}
