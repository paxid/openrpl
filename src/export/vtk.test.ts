import { describe, it, expect } from 'vitest';
import { writeVtkRectilinear } from './vtk';

/** Minimal sequential reader for the legacy-VTK layout: ASCII lines interleaved with BE float blocks. */
function reader(bytes: Uint8Array) {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let pos = 0;
  return {
    line(): string {
      const end = bytes.indexOf(0x0a, pos);
      if (end < 0) throw new Error('no newline');
      const s = new TextDecoder().decode(bytes.subarray(pos, end));
      pos = end + 1;
      return s;
    },
    floats(n: number): number[] {
      const v: number[] = [];
      for (let i = 0; i < n; i++) v.push(dv.getFloat32(pos + 4 * i, false));
      pos += 4 * n;
      if (bytes[pos] !== 0x0a) throw new Error('expected newline after binary block');
      pos += 1;
      return v;
    },
    get done() { return pos === bytes.length; },
  };
}

const nx = 4, ny = 3;
const x = [0, 0.5, 1.25, 2, 3.5];
const y = [-1, 0, 0.75, 2];
const p = new Float32Array(nx * ny).map((_, k) => 100 + k * 1.5);
const u = new Float32Array(nx * ny * 3).map((_, k) => (k % 3 === 2 ? 0 : k * 0.25));

const out = writeVtkRectilinear({
  title: 'OpenRPL flowfield\nt = 1.2 ms',
  x, y,
  fields: [
    { name: 'pressure', data: p, components: 1 },
    { name: 'velocity vec', data: u, components: 3 },
  ],
});

describe('writeVtkRectilinear', () => {
  it('writes a parseable header, coordinates and cell data', () => {
    const r = reader(out);
    expect(r.line()).toBe('# vtk DataFile Version 3.0');
    expect(r.line()).toBe('OpenRPL flowfield t = 1.2 ms');
    expect(r.line()).toBe('BINARY');
    expect(r.line()).toBe('DATASET RECTILINEAR_GRID');
    expect(r.line()).toBe(`DIMENSIONS ${nx + 1} ${ny + 1} 1`);
    expect(r.line()).toBe(`X_COORDINATES ${nx + 1} float`);
    expect(r.floats(nx + 1)).toEqual(x);
    expect(r.line()).toBe(`Y_COORDINATES ${ny + 1} float`);
    expect(r.floats(ny + 1)).toEqual(y);
    expect(r.line()).toBe('Z_COORDINATES 1 float');
    expect(r.floats(1)).toEqual([0]);
    expect(r.line()).toBe(`CELL_DATA ${nx * ny}`);

    expect(r.line()).toBe('SCALARS pressure float 1');
    expect(r.line()).toBe('LOOKUP_TABLE default');
    const pRead = r.floats(nx * ny);
    const i = 2, j = 1;
    expect(pRead[i + nx * j]).toBe(p[i + nx * j]);
    expect(pRead).toEqual(Array.from(p));

    expect(r.line()).toBe('VECTORS velocity_vec float');
    expect(r.floats(nx * ny * 3)).toEqual(Array.from(u));
    expect(r.done).toBe(true);
  });

  it('sanitizes and truncates the title', () => {
    const long = writeVtkRectilinear({ title: 'a'.repeat(400) + '\r\nb', x: [0, 1], y: [0, 1], fields: [] });
    const r = reader(long);
    r.line();
    expect(r.line()).toBe('a'.repeat(255));
  });

  it('throws on a field length mismatch', () => {
    expect(() => writeVtkRectilinear({
      title: 't', x, y, fields: [{ name: 'bad', data: new Float32Array(nx * ny - 1), components: 1 }],
    })).toThrow(/length/);
    expect(() => writeVtkRectilinear({
      title: 't', x, y, fields: [{ name: 'vec', data: new Float32Array(nx * ny), components: 3 }],
    })).toThrow(/expected 36/);
  });
});

describe('structured grid', () => {
  it('writes a curvilinear header and big-endian points', async () => {
    const { writeVtkStructured } = await import('./vtk');
    const pts = [0, 0, 0, 1, 0, 0, 0, 1, 0, 1, 2, 0]; // 2x2 nodes, sloped top
    const out = writeVtkStructured({ title: 'grid', nx: 1, ny: 1, points: pts,
      fields: [{ name: 'p', data: Float32Array.from([5]), components: 1 }] });
    const head = new TextDecoder().decode(out.slice(0, 120));
    expect(head).toContain('DATASET STRUCTURED_GRID');
    expect(head).toContain('DIMENSIONS 2 2 1');
    expect(head).toContain('POINTS 4 float');
    const start = head.indexOf('POINTS 4 float\n') + 'POINTS 4 float\n'.length;
    const dv = new DataView(out.buffer, out.byteOffset + start);
    expect(dv.getFloat32(10 * 4, false)).toBe(2); // last node's y
    expect(() => writeVtkStructured({ title: 'x', nx: 1, ny: 1, points: [0], fields: [] })).toThrow();
  });
});
