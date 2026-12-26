import type { CaseSpec, ResolvedCase } from './case';
import type { RunMeta } from './runtime';
import type { FlowState } from '../physics2d/fields';
import type { MeshStats } from '../physics2d/mesh';
import { centerlineProfile, wallProfile } from '../physics2d/analysis';
import { SOLVER_VERSION, MIN_AMBIENT_P } from '../physics2d/euler2d';
import { flowT0 } from '../physics/combustion';
import { PROPELLANTS } from '../physics/propellants';
import { solveHash } from './case';
import { verification } from './verification';

/**
 * Printable engineering report: a self-contained HTML document (inline SVG and
 * the flowfield image as a data URL) that the browser prints or saves as PDF.
 */

export interface ReportInput {
  c: CaseSpec;
  resolved: ResolvedCase;
  frame: FlowState | null;
  meta: RunMeta | null;
  stats: MeshStats | null;
  convergence: string;
  image: string | null;
  fieldLabel: string;
  generated: Date;
}

export function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]!));
}

const num = (v: number, d = 3): string => {
  if (!Number.isFinite(v)) return '—';
  const a = Math.abs(v);
  if (a !== 0 && (a < 1e-3 || a >= 1e7)) return v.toExponential(2);
  return Number(v.toPrecision(d + 1)).toLocaleString('en-US', { maximumFractionDigits: 6 });
};
const kN = (n: number) => (Number.isFinite(n) ? `${(n / 1000).toFixed(2)} kN` : '—');
const pres = (pa: number) => {
  if (!Number.isFinite(pa)) return '—';
  if (pa >= 1e6) return `${(pa / 1e6).toFixed(2)} MPa`;
  if (pa >= 1e3) return `${(pa / 1e3).toFixed(1)} kPa`;
  return `${pa.toFixed(0)} Pa`;
};
const mm = (m: number) => (Number.isFinite(m) ? `${(m * 1000).toFixed(1)} mm` : '—');
const delta = (a: number, b: number) =>
  Number.isFinite(a) && Number.isFinite(b) && b !== 0 ? `${(((a - b) / b) * 100).toFixed(2)} %` : '—';

interface ChartSeries { label: string; color: string; x: ArrayLike<number>; y: ArrayLike<number>; dash?: string }

function ticks(a: number, b: number, n = 5): number[] {
  if (!(b > a)) return [a];
  const raw = (b - a) / n;
  const p = Math.pow(10, Math.floor(Math.log10(raw)));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * p).find((s) => s >= raw) ?? raw;
  const out: number[] = [];
  for (let v = Math.ceil(a / step) * step; v <= b + 1e-9 * step; v += step) out.push(Number(v.toPrecision(12)));
  return out;
}

/** Static multi-series line chart as an SVG string (print-friendly, black on white). */
export function lineChartSvg(
  series: ChartSeries[], { xLabel, yLabel, w = 640, h = 220 }: { xLabel: string; yLabel: string; w?: number; h?: number },
): string {
  const L = 56, R = 12, T = 10, B = 34;
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (const s of series) {
    for (let k = 0; k < s.x.length; k++) {
      const x = s.x[k], y = s.y[k];
      if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
      x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
    }
  }
  if (!Number.isFinite(x0)) { x0 = 0; x1 = 1; y0 = 0; y1 = 1; }
  if (y1 === y0) { y1 = y0 + 1; }
  const pad = (y1 - y0) * 0.06; y0 -= pad; y1 += pad;
  const X = (x: number) => L + ((x - x0) / (x1 - x0 || 1)) * (w - L - R);
  const Y = (y: number) => T + (1 - (y - y0) / (y1 - y0)) * (h - T - B);
  const parts: string[] = [`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="100%" role="img" aria-label="${escapeHtml(yLabel)} against ${escapeHtml(xLabel)}">`];
  for (const t of ticks(y0, y1)) {
    parts.push(`<line x1="${L}" x2="${w - R}" y1="${Y(t).toFixed(1)}" y2="${Y(t).toFixed(1)}" stroke="#e3e6ee"/>`);
    parts.push(`<text x="${L - 6}" y="${(Y(t) + 3).toFixed(1)}" text-anchor="end" class="ax">${num(t, 2)}</text>`);
  }
  for (const t of ticks(x0, x1, 8)) {
    parts.push(`<text x="${X(t).toFixed(1)}" y="${h - B + 14}" text-anchor="middle" class="ax">${num(t, 2)}</text>`);
  }
  parts.push(`<line x1="${L}" x2="${w - R}" y1="${h - B}" y2="${h - B}" stroke="#9aa1b3"/>`);
  parts.push(`<text x="${(L + w - R) / 2}" y="${h - 4}" text-anchor="middle" class="ax">${escapeHtml(xLabel)}</text>`);
  parts.push(`<text x="12" y="${(T + h - B) / 2}" text-anchor="middle" class="ax" transform="rotate(-90 12 ${(T + h - B) / 2})">${escapeHtml(yLabel)}</text>`);
  for (const s of series) {
    let d = '';
    for (let k = 0; k < s.x.length; k++) {
      const x = s.x[k], y = s.y[k];
      if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
      d += `${d ? 'L' : 'M'}${X(x).toFixed(1)} ${Y(y).toFixed(1)}`;
    }
    if (d) parts.push(`<path d="${d}" fill="none" stroke="${s.color}" stroke-width="1.6"${s.dash ? ` stroke-dasharray="${s.dash}"` : ''}/>`);
  }
  parts.push('</svg>');
  return parts.join('');
}

/** Wall contour drawn to scale, both half-planes, axis dashed. */
function contourSvg(poly: { x: number; r: number }[]): string {
  if (poly.length < 2) return '';
  const xs = poly.map((p) => p.x), rs = poly.map((p) => p.r);
  const xa = Math.min(...xs), xb = Math.max(...xs), rmax = Math.max(...rs);
  const w = 640, pad = 16;
  const s = (w - 2 * pad) / (xb - xa || 1);
  const h = Math.round(2 * rmax * s + 2 * pad);
  const X = (x: number) => pad + (x - xa) * s;
  const top = poly.map((p, k) => `${k ? 'L' : 'M'}${X(p.x).toFixed(1)} ${(h / 2 - p.r * s).toFixed(1)}`).join('');
  const bot = poly.map((p, k) => `${k ? 'L' : 'M'}${X(p.x).toFixed(1)} ${(h / 2 + p.r * s).toFixed(1)}`).join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="100%" role="img" aria-label="Nozzle wall contour">`
    + `<line x1="${pad}" x2="${w - pad}" y1="${h / 2}" y2="${h / 2}" stroke="#9aa1b3" stroke-dasharray="6 4"/>`
    + `<path d="${top}" fill="none" stroke="#1d2433" stroke-width="2"/><path d="${bot}" fill="none" stroke="#1d2433" stroke-width="2"/></svg>`;
}

const row = (k: string, v: string, note = '') => `<tr><th>${escapeHtml(k)}</th><td>${v}</td>${note ? `<td class="note">${escapeHtml(note)}</td>` : ''}</tr>`;

export function reportHtml(inp: ReportInput): string {
  const { c, resolved, frame, meta, stats } = inp;
  const oneD = resolved.oneD;
  const info = resolved.info;
  const prop = PROPELLANTS.find((p) => p.id === c.gas.propellant)?.name ?? 'Custom gas';
  const v = frame ? verification(frame, resolved) : null;
  const sep = resolved.separation;
  const title = escapeHtml(c.name || 'Untitled case');

  const kpi = (k: string, a: string, b: string) => `<div class="kpi"><div class="k">${k}</div><div class="v">${a}</div><div class="s">${b}</div></div>`;

  let profiles = '';
  if (frame && resolved.geometry.ok) {
    const p = resolved.geometry.profile;
    const cl = centerlineProfile(frame, 'mach');
    const series: ChartSeries[] = [{ label: '2D axis', color: '#d9480f', x: Array.from(cl.x, (x) => x * 1000), y: cl.values }];
    if (oneD) series.push({ label: 'Quasi-1D', color: '#495057', x: Array.from(p.x, (x) => x * 1000), y: oneD.M, dash: '5 4' });
    profiles += `<h3>Mach number along the axis</h3>${lineChartSvg(series, { xLabel: 'z (mm)', yLabel: 'Mach' })}`;
    const wp = wallProfile(frame, 'pressure');
    if (wp) {
      const ws: ChartSeries[] = [{ label: '2D wall', color: '#1c7ed6', x: Array.from(wp.x, (x) => x * 1000), y: Array.from(wp.values, (y) => y / 1e3) }];
      if (oneD) ws.push({ label: 'Quasi-1D', color: '#495057', x: Array.from(p.x, (x) => x * 1000), y: Array.from(oneD.P, (y) => y / 1e3), dash: '5 4' });
      profiles += `<h3>Wall static pressure</h3>${lineChartSvg(ws, { xLabel: 'z (mm)', yLabel: 'p (kPa)' })}`;
    }
    profiles += '<p class="legend"><span class="sw" style="--c:#d9480f"></span>2D solution &nbsp; <span class="sw dash"></span>Quasi-1D, same contour</p>';
  }

  const runLine = frame
    ? `${c.solver.mode === 'transient' ? `t = ${(frame.t * 1e3).toFixed(3)} ms · ` : ''}${frame.steps.toLocaleString()} iterations · ${escapeHtml(inp.convergence)}`
    : 'No 2D solution yet';

  const warnings: string[] = [];
  if (sep?.schmucker.separates || sep?.summerfield.separates) warnings.push(`Separation screen (quasi-1D): ${(sep.schmucker.separates ? sep.schmucker : sep.summerfield).message}.${c.solver.separation && v?.separated ? ` The 2D flow leaves the wall at area ratio ${v.separated.areaRatio.toFixed(2)}.` : ''}`);
  if (!c.solver.separation && v?.sep2D && (v.sep2D.schmucker.separates || v.sep2D.summerfield.separates)) warnings.push('Separation screen on the 2D wall pressure trips: an inviscid solver cannot show the separated flow itself.');
  if (oneD?.regime === 'shock-in-nozzle') warnings.push('Quasi-1D predicts a normal shock inside the nozzle at this back-pressure.');
  if (c.operating.Pa < MIN_AMBIENT_P) warnings.push(`Vacuum is represented by ${MIN_AMBIENT_P} Pa ambient.`);
  if (stats && stats.cellsAcrossThroat < 8) warnings.push(`Only ${stats.cellsAcrossThroat} cells across the throat: numbers are indicative; refine the mesh for verification.`);

  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${title} · OpenRPL report</title>
<style>
  @page { size: A4; margin: 14mm; }
  :root { color-scheme: light; }
  body { font: 10.5pt/1.45 -apple-system, "Segoe UI", system-ui, sans-serif; color: #1d2433; margin: 0 auto; max-width: 180mm; padding: 10mm 0; background: #fff; }
  header { border-bottom: 2px solid #1d2433; padding-bottom: 6px; margin-bottom: 14px; }
  .brand { font: 600 8.5pt ui-monospace, "SF Mono", Menlo, monospace; letter-spacing: 0.18em; color: #d9480f; }
  h1 { font-size: 17pt; margin: 4px 0 2px; }
  .meta { color: #5c6478; font-size: 9pt; }
  h2 { font-size: 11.5pt; margin: 18px 0 6px; border-bottom: 1px solid #d5d9e3; padding-bottom: 3px; break-after: avoid; }
  h3 { font-size: 9.5pt; margin: 10px 0 2px; color: #3b4357; }
  .kpis { display: grid; grid-template-columns: repeat(4, 1fr); gap: 8px; }
  .kpi { border: 1px solid #d5d9e3; border-radius: 4px; padding: 6px 8px; }
  .kpi .k { font-size: 7.5pt; color: #5c6478; text-transform: uppercase; letter-spacing: 0.08em; }
  .kpi .v { font: 600 13pt ui-monospace, "SF Mono", Menlo, monospace; }
  .kpi .s { font-size: 8pt; color: #5c6478; }
  table { border-collapse: collapse; width: 100%; font-size: 9.5pt; }
  th, td { text-align: left; padding: 3px 6px; border-bottom: 1px solid #eceef3; vertical-align: top; }
  th { font-weight: 500; color: #3b4357; width: 38%; }
  td { font-family: ui-monospace, "SF Mono", Menlo, monospace; }
  td.note { font-family: inherit; color: #5c6478; font-size: 8.5pt; }
  table.grid th { width: auto; font-size: 8pt; text-transform: uppercase; letter-spacing: 0.06em; color: #5c6478; }
  .two { display: grid; grid-template-columns: 1fr 1fr; gap: 14px; }
  figure { margin: 0; break-inside: avoid; }
  figure img { width: 100%; border-radius: 4px; display: block; }
  figcaption { font-size: 8.5pt; color: #5c6478; margin-top: 3px; }
  svg { display: block; break-inside: avoid; }
  svg .ax { font: 8px ui-monospace, Menlo, monospace; fill: #5c6478; }
  .legend { font-size: 8.5pt; color: #5c6478; }
  .sw { display: inline-block; width: 16px; height: 2px; background: var(--c); vertical-align: middle; margin-right: 4px; }
  .sw.dash { background: repeating-linear-gradient(90deg, #495057 0 5px, transparent 5px 9px); }
  .warn { border-left: 3px solid #e8a400; background: #fff8e6; padding: 5px 8px; margin: 4px 0; font-size: 9pt; }
  .empty { color: #5c6478; font-style: italic; }
  @media screen and (max-width: 700px) {
    body { padding: 16px; } .two { grid-template-columns: 1fr; } .kpis { grid-template-columns: 1fr 1fr; }
    th, td { padding: 3px 4px; overflow-wrap: anywhere; } svg { max-width: 100%; height: auto; }
  }
  footer { margin-top: 18px; padding-top: 6px; border-top: 1px solid #d5d9e3; font-size: 8pt; color: #5c6478; }
</style></head><body>
<header>
  <div class="brand">OPENRPL · ENGINEERING REPORT</div>
  <h1>${title}</h1>
  <div class="meta">${escapeHtml(inp.generated.toLocaleString())} · solver v${SOLVER_VERSION} · case ${solveHash(c)}</div>
</header>

<section>
  <div class="kpis">
    ${kpi('Thrust · 2D', v ? kN(v.thrust) : '—', `quasi-1D ${oneD ? kN(oneD.thrust) : '—'}${v && oneD ? ` · Δ ${delta(v.thrust, oneD.thrust)}` : ''}`)}
    ${kpi('Specific impulse', v ? `${num(v.isp, 3)} s` : '—', `quasi-1D ${oneD ? `${num(oneD.isp, 3)} s` : '—'}`)}
    ${kpi('Mass flow · throat', v ? `${num(v.mdotThroat, 4)} kg/s` : '—', `choked theory ${oneD ? `${num(oneD.mdot, 4)} kg/s` : '—'}`)}
    ${kpi('Exit Mach · axis', v ? num(v.exitM, 3) : '—', `quasi-1D ${oneD ? num(oneD.Me, 3) : '—'} · ${escapeHtml(oneD?.regime ?? '')}`)}
  </div>
</section>

<h2>Flowfield</h2>
${inp.image
    ? `<figure><img src="${inp.image}" alt="${escapeHtml(inp.fieldLabel)} flowfield"><figcaption>${escapeHtml(inp.fieldLabel)} · ${runLine}. Axisymmetric: the lower half mirrors the upper.</figcaption></figure>`
    : `<p class="empty">No 2D solution. Run the case in the Studio before exporting the report to include the flowfield.</p>`}
${warnings.length ? `<h3>Diagnostics</h3>${warnings.map((w) => `<div class="warn">${escapeHtml(w)}</div>`).join('')}` : ''}

<h2>Geometry</h2>
${contourSvg(resolved.polyline)}
<div class="two">
<table>
  ${row('Contour', escapeHtml(info?.family ?? c.geometry.family))}
  ${row('Throat radius', mm(info?.Rt ?? NaN))}
  ${row('Exit radius', mm(info?.Re ?? NaN))}
  ${row('Expansion ratio ε', num(info?.epsilon ?? NaN, 3))}
  ${row('Contraction ratio', num(info?.contraction ?? NaN, 3))}
  ${row('θn / θe', info && Number.isFinite(info.thetaN) && Number.isFinite(info.thetaE) ? `${info.thetaN.toFixed(1)}° / ${info.thetaE.toFixed(1)}°` : '—')}
</table>
<table>
  ${row('Chamber length', mm(info?.chamberLength ?? NaN))}
  ${row('Convergent length', mm(info?.convergentLength ?? NaN))}
  ${row('Divergent length', mm(info?.nozzleLength ?? NaN))}
  ${row('Total length', mm(info?.totalLength ?? NaN))}
  ${row('L*', info ? `${info.lstar.toFixed(3)} m` : '—')}
  ${row('Sizing', escapeHtml(resolved.sizingNote ?? c.sizing.mode))}
</table>
</div>

<h2>Operating point</h2>
<div class="two">
<table>
  ${row('Propellant', escapeHtml(prop))}
  ${c.gas.of !== undefined ? row('Mixture ratio O/F', num(c.gas.of, 3)) : ''}
  ${row('γ', num(c.gas.gamma, 4))}
  ${row('Chamber temperature', `${c.gas.Tc.toFixed(0)} K`)}
  ${row('Molecular weight', `${num(c.gas.mw, 4)} kg/kmol`)}
  ${row('Efficiency', `${num(100 * (c.gas.efficiency ?? 1), 3)} %`, (c.gas.efficiency ?? 1) < 1 ? `flow runs at ${flowT0(c.gas).toFixed(0)} K` : 'loss-free')}
</table>
<table>
  ${row('Chamber pressure', pres(c.operating.P0 * c.operating.throttle), c.operating.throttle !== 1 ? `${(c.operating.throttle * 100).toFixed(0)} % of ${pres(c.operating.P0)}` : '')}
  ${row('Ambient pressure', c.operating.Pa === 0 ? 'vacuum' : pres(c.operating.Pa))}
  ${row('Ambient temperature', `${c.operating.Ta.toFixed(1)} K`)}
  ${row('Pressure ratio P0/Pa', c.operating.Pa > 0 ? num((c.operating.P0 * c.operating.throttle) / c.operating.Pa, 3) : '∞')}
</table>
</div>

<h2>Verification against quasi-1D theory</h2>
${v && oneD ? `<table class="grid">
  <tr><th>Quantity</th><th>2D</th><th>Quasi-1D</th><th>Δ</th><th>Expectation</th></tr>
  <tr><td>Mass flow, throat</td><td>${num(v.mdotThroat, 4)} kg/s</td><td>${num(oneD.mdot, 4)} kg/s</td><td>${delta(v.mdotThroat, oneD.mdot)}</td><td class="note">Within ~1–2 % once choked.</td></tr>
  <tr><td>Mass flow, exit plane</td><td>${num(v.mdotExit, 4)} kg/s</td><td>${num(oneD.mdot, 4)} kg/s</td><td>${delta(v.mdotExit, oneD.mdot)}</td><td class="note">Equals the throat value at steady state.</td></tr>
  <tr><td>Thrust</td><td>${kN(v.thrust)}</td><td>${kN(oneD.thrust)}</td><td>${delta(v.thrust, oneD.thrust)}</td><td class="note">2D lower by the divergence loss (non-axial exit flow).</td></tr>
  <tr><td>Momentum / pressure thrust</td><td>${kN(v.momentum)} / ${kN(v.pressureThrust)}</td><td colspan="2"></td><td class="note">Exit-plane split of the 2D thrust.</td></tr>
  <tr><td>Specific impulse</td><td>${num(v.isp, 4)} s</td><td>${num(oneD.isp, 4)} s</td><td>${delta(v.isp, oneD.isp)}</td><td class="note"></td></tr>
  <tr><td>Exit Mach (axis)</td><td>${num(v.exitM, 3)}</td><td>${num(oneD.Me, 3)}</td><td>${delta(v.exitM, oneD.Me)}</td><td class="note">Axis Mach exceeds the 1D average in a bell.</td></tr>
</table>${profiles}` : `<p class="empty">${frame ? 'Quasi-1D solution unavailable for this contour.' : 'No 2D solution yet.'}</p>`}

<h2>Numerical method</h2>
<div class="two">
<table>
  ${row('Model', c.solver.model === 'viscous' ? 'Navier–Stokes (laminar)' : 'Euler (inviscid)')}
  ${row('Wall separation', c.solver.separation ? 'Modelled (Schmucker)' : 'Off')}
  ${row('Flux / reconstruction', `${c.solver.flux.toUpperCase()} · ${c.solver.order === 1 ? '1st order' : `MUSCL ${c.solver.limiter}`}`)}
  ${row('Time integration', `SSP-RK${c.solver.rk} · CFL ${c.solver.cfl}`)}
  ${row('Mode', c.solver.mode === 'steady' ? 'Steady (local time step)' : 'Transient (global time step)')}
  ${row('Thermochemistry', c.gas.of !== undefined ? 'One fixed gas fitted to NASA CEA shifting equilibrium' : 'Calorically perfect gas, frozen')}
</table>
<table>
  ${row('Mesh', stats ? `${stats.cells.toLocaleString()} cells (${stats.fluidCells.toLocaleString()} fluid)` : '—')}
  ${row('Cells across throat', stats ? String(stats.cellsAcrossThroat) : '—')}
  ${row('Smallest cell', stats ? `${mm(stats.dzMin)} × ${mm(stats.hrMin)}` : '—')}
  ${row('Domain', stats ? `${(stats.zLength).toFixed(2)} m × ${(stats.rLength).toFixed(2)} m` : '—')}
  ${row('Execution', meta ? `${(meta.backend ?? 'cpu').toUpperCase()} · run ${meta.startedAt.toLocaleString()}` : '—')}
</table>
</div>

<footer>Generated by OpenRPL Flowfield Studio. Axisymmetric finite-volume Euler solution on a body-fitted mesh; the quasi-1D comparison uses isentropic flow on the same contour. Educational preliminary-design estimates: real hardware needs reacting chemistry, heat transfer, viscous losses, structural and combustion-stability analysis.</footer>
</body></html>`;
}
