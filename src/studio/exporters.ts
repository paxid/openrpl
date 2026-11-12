import type { FlowState } from '../physics2d/fields';
import { computeField, primitives } from '../physics2d/fields';
import { writeVtkStructured } from '../export/vtk';
import { zipStore } from '../export/zip';
import { writeDxf } from '../export/dxf';
import { toCsv } from '../export/csv';
import { downloadBlob, downloadBytes, downloadText, timestampSlug } from '../export/download';
import { projectFile, type CaseSpec } from './case';

const slug = (name: string) => name.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'case';

const canvasBlob = (c: HTMLCanvasElement, type = 'image/png'): Promise<Blob> =>
  new Promise((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error('canvas export failed'))), type));

export async function exportPNG(canvas: HTMLCanvasElement | null, caseName: string, field: string): Promise<void> {
  if (!canvas) return;
  downloadBlob(await canvasBlob(canvas), `openrpl_${slug(caseName)}_${field}_${timestampSlug()}.png`);
}

/** Every recorded frame as a PNG, zipped (store method). */
export async function exportSequence(
  count: number, renderAt: (i: number) => Promise<HTMLCanvasElement | null>, caseName: string, field: string,
  onProgress?: (done: number) => void,
): Promise<void> {
  const entries = [];
  for (let i = 0; i < count; i++) {
    const c = await renderAt(i);
    if (!c) continue;
    const blob = await canvasBlob(c);
    entries.push({ name: `frame_${String(i).padStart(4, '0')}.png`, data: new Uint8Array(await blob.arrayBuffer()) });
    onProgress?.(i + 1);
  }
  downloadBytes(zipStore(entries), `openrpl_${slug(caseName)}_${field}_frames_${timestampSlug()}.zip`, 'application/zip');
}

/** Record the recorded frames into a video (MP4 where supported, else WebM). */
export async function exportVideo(
  count: number, renderAt: (i: number) => Promise<HTMLCanvasElement | null>, fps: number,
  caseName: string, field: string, onProgress?: (done: number) => void,
): Promise<string> {
  const first = await renderAt(0);
  if (!first) throw new Error('nothing to record');
  const out = document.createElement('canvas');
  out.width = first.width - (first.width % 2); out.height = first.height - (first.height % 2);
  const g = out.getContext('2d')!;
  const stream = out.captureStream(0);
  const track = stream.getVideoTracks()[0] as MediaStreamTrack & { requestFrame?: () => void };
  const mime = ['video/mp4;codecs=avc1', 'video/mp4', 'video/webm;codecs=vp9', 'video/webm']
    .find((m) => MediaRecorder.isTypeSupported(m)) ?? 'video/webm';
  const rec = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 12_000_000 });
  const chunks: Blob[] = [];
  rec.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
  const stopped = new Promise<void>((res) => { rec.onstop = () => res(); });
  rec.start();
  const frameMs = 1000 / fps;
  for (let i = 0; i < count; i++) {
    const t0 = performance.now();
    const c = i === 0 ? first : await renderAt(i);
    if (c) {
      g.fillStyle = '#000';
      g.fillRect(0, 0, out.width, out.height);
      g.drawImage(c, 0, 0, out.width, out.height);
      track.requestFrame?.();
    }
    onProgress?.(i + 1);
    const wait = frameMs - (performance.now() - t0);
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  }
  rec.stop();
  await stopped;
  const ext = mime.startsWith('video/mp4') ? 'mp4' : 'webm';
  downloadBlob(new Blob(chunks, { type: mime.split(';')[0] }), `openrpl_${slug(caseName)}_${field}_${timestampSlug()}.${ext}`);
  return ext;
}

/** Full flowfield for ParaView: body-fitted structured grid with cell data. */
export function exportVTK(frame: FlowState, caseName: string): void {
  const m = frame.mesh;
  const { nx, ny } = m;
  const pts = new Float32Array((nx + 1) * (ny + 1) * 3);
  for (let j = 0; j <= ny; j++) {
    for (let i = 0; i <= nx; i++) {
      const q = (j * (nx + 1) + i) * 3;
      pts[q] = m.zf[i]; pts[q + 1] = m.RN[i * (ny + 1) + j]; pts[q + 2] = 0;
    }
  }
  const prims = primitives(frame);
  const nan = (a: Float32Array) => a.map((v, k) => (m.solid[k] ? NaN : v));
  const vel = new Float32Array(nx * ny * 3);
  for (let k = 0; k < nx * ny; k++) {
    vel[3 * k] = m.solid[k] ? NaN : prims.u[k];
    vel[3 * k + 1] = m.solid[k] ? NaN : prims.v[k];
  }
  const bytes = writeVtkStructured({
    title: `OpenRPL ${caseName} t=${frame.t.toExponential(4)}s steps=${frame.steps}`,
    nx, ny, points: pts,
    fields: [
      { name: 'density', data: nan(prims.r), components: 1 },
      { name: 'pressure', data: nan(prims.p), components: 1 },
      { name: 'temperature', data: computeField('temperature', frame, undefined, prims), components: 1 },
      { name: 'mach', data: computeField('mach', frame, undefined, prims), components: 1 },
      { name: 'total_pressure', data: computeField('ptotal', frame, undefined, prims), components: 1 },
      { name: 'velocity', data: vel, components: 3 },
    ],
  });
  downloadBytes(bytes, `openrpl_${slug(caseName)}_${timestampSlug()}.vtk`, 'application/octet-stream');
}

/** Every fluid cell as a CSV row. */
export function exportFieldCSV(frame: FlowState, caseName: string): void {
  const m = frame.mesh;
  const prims = primitives(frame);
  const M = computeField('mach', frame, undefined, prims);
  const T = computeField('temperature', frame, undefined, prims);
  const rows: number[][] = [];
  for (let k = 0; k < m.nx * m.ny; k++) {
    if (m.solid[k]) continue;
    const i = k % m.nx;
    rows.push([m.zc[i], m.rc[k], prims.r[k], prims.u[k], prims.v[k], prims.p[k], T[k], M[k]]);
  }
  downloadText(toCsv(['z_m', 'r_m', 'rho_kg_m3', 'u_m_s', 'v_m_s', 'p_Pa', 'T_K', 'mach'], rows),
    `openrpl_${slug(caseName)}_field_${timestampSlug()}.csv`, 'text/csv');
}

export function exportProject(c: CaseSpec): void {
  downloadText(JSON.stringify(projectFile(c), null, 2), `${slug(c.name)}.openrpl.json`, 'application/json');
}

/** Wall contour for CAD: gas-side profile (and its mirror), millimetres. */
export function exportDXF(polyline: { x: number; r: number }[], caseName: string): void {
  const top = polyline.map((p) => [p.x * 1000, p.r * 1000] as [number, number]);
  const bottom = polyline.map((p) => [p.x * 1000, -p.r * 1000] as [number, number]);
  const L = polyline[polyline.length - 1].x * 1000;
  const dxf = writeDxf([
    { layer: 'CONTOUR', points: top },
    { layer: 'CONTOUR_MIRROR', points: bottom },
    { layer: 'AXIS', points: [[0, 0], [L, 0]] },
  ]);
  downloadText(dxf, `openrpl_${slug(caseName)}_contour.dxf`, 'application/dxf');
}
