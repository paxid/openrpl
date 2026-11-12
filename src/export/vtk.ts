export interface VtkCellField { name: string; data: Float32Array; components: 1 | 3 }

export interface VtkRectilinearInput {
  title: string;                 // single line, will be sanitized (no newlines, max 255 chars)
  x: ArrayLike<number>;          // nx+1 face coordinates
  y: ArrayLike<number>;          // ny+1 face coordinates
  fields: VtkCellField[];        // cell data, i (x) fastest, length nx*ny*components
}

const enc = new TextEncoder();

/** Legacy readers cap the title at 256 bytes; keep it printable ASCII so chars == bytes. */
function sanitizeTitle(title: string): string {
  const t = title.replace(/\s+/g, ' ').replace(/[^\x20-\x7e]/g, '?').trim().slice(0, 255);
  return t || 'untitled';
}

function sanitizeName(name: string): string {
  return name.trim().replace(/\s+/g, '_') || 'field';
}

function floatBlockBE(values: ArrayLike<number>): Uint8Array {
  const out = new Uint8Array(values.length * 4);
  const dv = new DataView(out.buffer);
  for (let i = 0; i < values.length; i++) dv.setFloat32(i * 4, values[i], false);
  return out;
}

/** Legacy VTK 3.0, BINARY (big-endian float32), RECTILINEAR_GRID with cell data. */
export function writeVtkRectilinear(input: VtkRectilinearInput): Uint8Array<ArrayBuffer> {
  const nx = input.x.length - 1;
  const ny = input.y.length - 1;
  if (nx < 1 || ny < 1) throw new Error(`writeVtkRectilinear: need >= 2 face coordinates per axis, got ${nx + 1} x ${ny + 1}`);
  const nCells = nx * ny;

  for (const f of input.fields) {
    const expected = nCells * f.components;
    if (f.data.length !== expected) {
      throw new Error(`writeVtkRectilinear: field '${f.name}' has length ${f.data.length}, expected ${expected} (${nx}x${ny}x${f.components})`);
    }
  }

  const chunks: Uint8Array[] = [];
  const text = (s: string) => { chunks.push(enc.encode(s)); };
  const floats = (v: ArrayLike<number>) => { chunks.push(floatBlockBE(v)); text('\n'); };

  text(`# vtk DataFile Version 3.0\n${sanitizeTitle(input.title)}\nBINARY\nDATASET RECTILINEAR_GRID\n`);
  text(`DIMENSIONS ${nx + 1} ${ny + 1} 1\n`);
  text(`X_COORDINATES ${nx + 1} float\n`);
  floats(input.x);
  text(`Y_COORDINATES ${ny + 1} float\n`);
  floats(input.y);
  text('Z_COORDINATES 1 float\n');
  floats([0]);
  text(`CELL_DATA ${nCells}\n`);
  for (const f of input.fields) {
    const name = sanitizeName(f.name);
    if (f.components === 1) text(`SCALARS ${name} float 1\nLOOKUP_TABLE default\n`);
    else text(`VECTORS ${name} float\n`);
    floats(f.data);
  }

  let size = 0;
  for (const c of chunks) size += c.length;
  const out = new Uint8Array(size);
  let off = 0;
  for (const c of chunks) { out.set(c, off); off += c.length; }
  return out;
}

export interface VtkStructuredInput {
  title: string;
  nx: number;                      // cells along i
  ny: number;                      // cells along j
  points: ArrayLike<number>;       // (nx+1)·(ny+1)·3 node coordinates, i fastest
  fields: VtkCellField[];          // cell data, i fastest, length nx·ny·components
}

/** Legacy VTK 3.0, BINARY, STRUCTURED_GRID (curvilinear) with cell data. */
export function writeVtkStructured(input: VtkStructuredInput): Uint8Array<ArrayBuffer> {
  const { nx, ny } = input;
  const nPts = (nx + 1) * (ny + 1);
  if (nx < 1 || ny < 1) throw new Error('writeVtkStructured: need at least one cell per direction');
  if (input.points.length !== nPts * 3) {
    throw new Error(`writeVtkStructured: points has length ${input.points.length}, expected ${nPts * 3}`);
  }
  const nCells = nx * ny;
  for (const f of input.fields) {
    if (f.data.length !== nCells * f.components) {
      throw new Error(`writeVtkStructured: field '${f.name}' has length ${f.data.length}, expected ${nCells * f.components}`);
    }
  }
  const chunks: Uint8Array[] = [];
  const text = (s: string) => { chunks.push(enc.encode(s)); };
  const floats = (v: ArrayLike<number>) => { chunks.push(floatBlockBE(v)); text('\n'); };
  text(`# vtk DataFile Version 3.0\n${sanitizeTitle(input.title)}\nBINARY\nDATASET STRUCTURED_GRID\n`);
  text(`DIMENSIONS ${nx + 1} ${ny + 1} 1\nPOINTS ${nPts} float\n`);
  floats(input.points);
  text(`CELL_DATA ${nCells}\n`);
  for (const f of input.fields) {
    const name = sanitizeName(f.name);
    if (f.components === 1) text(`SCALARS ${name} float 1\nLOOKUP_TABLE default\n`);
    else text(`VECTORS ${name} float\n`);
    floats(f.data);
  }
  let size = 0;
  for (const c of chunks) size += c.length;
  const out = new Uint8Array(size);
  let off = 0;
  for (const c of chunks) { out.set(c, off); off += c.length; }
  return out;
}
