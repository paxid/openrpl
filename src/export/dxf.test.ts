import { describe, it, expect } from 'vitest';
import { writeDxf, type DxfPolyline } from './dxf';

/** Split into (code, value) pairs. */
function pairs(dxf: string): [number, string][] {
  const lines = dxf.replace(/\n$/, '').split('\n');
  expect(lines.length % 2).toBe(0);
  const out: [number, string][] = [];
  for (let i = 0; i < lines.length; i += 2) out.push([Number(lines[i].trim()), lines[i + 1]]);
  return out;
}

const polylines: DxfPolyline[] = [
  { layer: 'CONTOUR', points: [[0, 30], [10.5, 30], [25, 12.25], [60, 40.123456789]], closed: false },
  { layer: 'WALL_OUTER', points: [[0, 0], [100, 0], [100, 50], [0, 50]], closed: true },
  { layer: 'CONTOUR', points: [[0, -30], [60, -40]] },
];
const dxf = writeDxf(polylines);
const gp = pairs(dxf);

describe('writeDxf', () => {
  it('is framed by SECTION ... EOF', () => {
    expect(dxf.startsWith('0\nSECTION')).toBe(true);
    expect(dxf.trimEnd().endsWith('0\nEOF')).toBe(true);
  });

  it('declares R12 and millimetre units in the header', () => {
    expect(dxf).toContain('9\n$ACADVER\n1\nAC1009\n');
    expect(dxf).toContain('9\n$INSUNITS\n70\n4\n');
  });

  it('declares each distinct layer once in the LAYER table', () => {
    expect(gp.filter(([c, v]) => c === 0 && v === 'LAYER').length).toBe(2);
    expect(dxf).toContain('0\nLAYER\n2\nCONTOUR\n');
    expect(dxf).toContain('0\nLAYER\n2\nWALL_OUTER\n');
    const tableIdx = gp.findIndex(([c, v], i) => c === 2 && v === 'LAYER' && gp[i - 1][1] === 'TABLE');
    expect(gp[tableIdx + 1]).toEqual([70, '2']);
  });

  it('writes one VERTEX per point, a SEQEND per polyline, and the closed flag', () => {
    const total = polylines.reduce((n, pl) => n + pl.points.length, 0);
    expect(gp.filter(([c, v]) => c === 0 && v === 'VERTEX').length).toBe(total);
    expect(gp.filter(([c, v]) => c === 0 && v === 'SEQEND').length).toBe(polylines.length);

    const starts = gp.flatMap(([c, v], i) => (c === 0 && v === 'POLYLINE' ? [i] : []));
    expect(starts.length).toBe(polylines.length);
    starts.forEach((s, k) => {
      const end = gp.findIndex(([c], i) => i > s && c === 0);
      const head = gp.slice(s + 1, end);
      expect(head).toContainEqual([66, '1']);
      expect(head).toContainEqual([70, polylines[k].closed ? '1' : '0']);
      expect(head).toContainEqual([8, polylines[k].layer]);
    });
  });

  it('writes coordinates with at most 6 decimals', () => {
    const xs = gp.filter(([c], i) => c === 10 && gp[i - 2][1] === 'VERTEX').map(([, v]) => v);
    const ys = gp.filter(([c], i) => c === 20 && gp[i - 3][1] === 'VERTEX').map(([, v]) => v);
    expect(xs.slice(0, 4)).toEqual(['0', '10.5', '25', '60']);
    expect(ys.slice(0, 4)).toEqual(['30', '30', '12.25', '40.123457']);
  });

  it('sanitizes layer names and rejects degenerate input', () => {
    expect(writeDxf([{ layer: 'nozzle wall', points: [[0, 0], [1, 1]] }])).toContain('8\nnozzle_wall\n');
    expect(() => writeDxf([{ layer: 'A', points: [[0, 0]] }])).toThrow(/2 points/);
    expect(() => writeDxf([{ layer: 'A', points: [[0, 0], [NaN, 1]] }])).toThrow(/non-finite/);
  });
});
