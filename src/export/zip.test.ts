import { describe, it, expect } from 'vitest';
import { crc32, zipStore } from './zip';

const enc = new TextEncoder();
const dec = new TextDecoder();

const entries = [
  { name: 'frames/frame_0001.png', data: new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0, 1, 2, 255]) },
  { name: 'meta.json', data: enc.encode('{"a":1}') },
  { name: 'empty.txt', data: new Uint8Array(0) },
  { name: 'données/π.csv', data: enc.encode('x,y\r\n1,2\r\n'), date: new Date(2026, 10, 11, 14, 32, 18) },
];

const zip = zipStore(entries);
const dv = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);

describe('crc32', () => {
  it('matches the IEEE reference values', () => {
    expect(crc32(enc.encode('hello'))).toBe(0x3610a686);
    expect(crc32(new Uint8Array(0))).toBe(0);
    expect(crc32(enc.encode('The quick brown fox jumps over the lazy dog'))).toBe(0x414fa339);
  });
});

describe('zipStore', () => {
  it('starts with a local file header', () => {
    expect(dv.getUint32(0, true)).toBe(0x04034b50);
    expect(dv.getUint16(4, true)).toBe(20);
    expect(dv.getUint16(6, true)).toBe(0x0800);
    expect(dv.getUint16(8, true)).toBe(0);
  });

  it('ends with an EOCD record holding the entry count', () => {
    const eocd = zip.length - 22;
    expect(dv.getUint32(eocd, true)).toBe(0x06054b50);
    expect(dv.getUint16(eocd + 8, true)).toBe(entries.length);
    expect(dv.getUint16(eocd + 10, true)).toBe(entries.length);
    const cdSize = dv.getUint32(eocd + 12, true);
    const cdOffset = dv.getUint32(eocd + 16, true);
    expect(cdOffset + cdSize).toBe(eocd);
  });

  it('stores each entry unmodified where its local header says', () => {
    let off = 0;
    for (const e of entries) {
      expect(dv.getUint32(off, true)).toBe(0x04034b50);
      const nameLen = dv.getUint16(off + 26, true);
      const extraLen = dv.getUint16(off + 28, true);
      const size = dv.getUint32(off + 18, true);
      expect(dv.getUint32(off + 22, true)).toBe(size);
      expect(dv.getUint32(off + 14, true)).toBe(crc32(e.data));
      expect(dec.decode(zip.subarray(off + 30, off + 30 + nameLen))).toBe(e.name);
      const start = off + 30 + nameLen + extraLen;
      expect(size).toBe(e.data.length);
      expect(Array.from(zip.subarray(start, start + size))).toEqual(Array.from(e.data));
      off = start + size;
    }
  });

  it('central directory offsets point at the matching local headers', () => {
    const eocd = zip.length - 22;
    let off = dv.getUint32(eocd + 16, true);
    for (const e of entries) {
      expect(dv.getUint32(off, true)).toBe(0x02014b50);
      const nameLen = dv.getUint16(off + 28, true);
      const extraLen = dv.getUint16(off + 30, true);
      const commentLen = dv.getUint16(off + 32, true);
      const local = dv.getUint32(off + 42, true);
      expect(dec.decode(zip.subarray(off + 46, off + 46 + nameLen))).toBe(e.name);
      expect(dv.getUint32(local, true)).toBe(0x04034b50);
      expect(dec.decode(zip.subarray(local + 30, local + 30 + nameLen))).toBe(e.name);
      expect(dv.getUint32(off + 16, true)).toBe(dv.getUint32(local + 14, true));
      off += 46 + nameLen + extraLen + commentLen;
    }
    expect(off).toBe(eocd);
  });

  it('encodes the DOS timestamp, defaulting to 1980-01-01', () => {
    expect(dv.getUint16(10, true)).toBe(0);
    expect(dv.getUint16(12, true)).toBe((1 << 5) | 1);
    const eocd = zip.length - 22;
    let off = dv.getUint32(eocd + 16, true);
    for (let i = 0; i < 3; i++) off += 46 + dv.getUint16(off + 28, true);
    expect(dv.getUint16(off + 12, true)).toBe((14 << 11) | (32 << 5) | 9);
    expect(dv.getUint16(off + 14, true)).toBe((46 << 9) | (11 << 5) | 11);
  });

  it('produces a valid empty archive', () => {
    const empty = zipStore([]);
    expect(empty.length).toBe(22);
    expect(new DataView(empty.buffer).getUint32(0, true)).toBe(0x06054b50);
  });
});
