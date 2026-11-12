export interface ZipEntry { name: string; data: Uint8Array; date?: Date }

const SIG_LOCAL = 0x04034b50;
const SIG_CENTRAL = 0x02014b50;
const SIG_EOCD = 0x06054b50;
const VERSION = 20;            // 2.0: minimum for STORE + directories
const FLAG_UTF8 = 0x0800;      // general-purpose bit 11: names are UTF-8
const LOCAL_HEADER = 30;
const CENTRAL_HEADER = 46;
const EOCD_SIZE = 22;

let crcTable: Uint32Array | null = null;

function getCrcTable(): Uint32Array {
  if (crcTable) return crcTable;
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  crcTable = t;
  return t;
}

export function crc32(data: Uint8Array): number {
  const t = getCrcTable();
  let c = 0xffffffff;
  for (let i = 0; i < data.length; i++) c = t[(c ^ data[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** DOS time/date in local time; clamped to the representable 1980..2107 range. */
function dosDateTime(d: Date): { time: number; date: number } {
  const y = d.getFullYear();
  if (!Number.isFinite(y) || y < 1980) return { time: 0, date: (1 << 5) | 1 };
  if (y > 2107) return { time: (23 << 11) | (59 << 5) | 29, date: (127 << 9) | (12 << 5) | 31 };
  return {
    time: (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1),
    date: ((y - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate(),
  };
}

/** Fixed default timestamp (1980-01-01 00:00) keeps output deterministic. */
const DEFAULT_DATE = new Date(1980, 0, 1, 0, 0, 0);

/** ZIP archive using the STORE method (no compression) — PNGs are already compressed. */
export function zipStore(entries: ZipEntry[]): Uint8Array<ArrayBuffer> {
  if (entries.length > 0xffff) throw new Error(`zipStore: ${entries.length} entries exceeds 65535 (no ZIP64)`);
  const enc = new TextEncoder();
  const items = entries.map((e) => {
    const name = enc.encode(e.name);
    if (name.length === 0) throw new Error('zipStore: entry name must not be empty');
    if (name.length > 0xffff) throw new Error(`zipStore: entry name too long: ${e.name.slice(0, 40)}...`);
    return { name, data: e.data, crc: crc32(e.data), ...dosDateTime(e.date ?? DEFAULT_DATE) };
  });

  let localSize = 0;
  let centralSize = 0;
  for (const it of items) {
    localSize += LOCAL_HEADER + it.name.length + it.data.length;
    centralSize += CENTRAL_HEADER + it.name.length;
  }
  if (localSize + centralSize >= 0xffffffff) throw new Error('zipStore: archive exceeds 4 GiB (no ZIP64)');

  const out = new Uint8Array(localSize + centralSize + EOCD_SIZE);
  const dv = new DataView(out.buffer);
  const offsets: number[] = [];
  let off = 0;

  for (const it of items) {
    offsets.push(off);
    dv.setUint32(off, SIG_LOCAL, true);
    dv.setUint16(off + 4, VERSION, true);
    dv.setUint16(off + 6, FLAG_UTF8, true);
    dv.setUint16(off + 8, 0, true);                 // method: STORE
    dv.setUint16(off + 10, it.time, true);
    dv.setUint16(off + 12, it.date, true);
    dv.setUint32(off + 14, it.crc, true);
    dv.setUint32(off + 18, it.data.length, true);   // compressed size
    dv.setUint32(off + 22, it.data.length, true);   // uncompressed size
    dv.setUint16(off + 26, it.name.length, true);
    dv.setUint16(off + 28, 0, true);                // extra field length
    out.set(it.name, off + LOCAL_HEADER);
    out.set(it.data, off + LOCAL_HEADER + it.name.length);
    off += LOCAL_HEADER + it.name.length + it.data.length;
  }

  const cdOffset = off;
  items.forEach((it, i) => {
    dv.setUint32(off, SIG_CENTRAL, true);
    dv.setUint16(off + 4, VERSION, true);           // version made by (MS-DOS, 2.0)
    dv.setUint16(off + 6, VERSION, true);           // version needed
    dv.setUint16(off + 8, FLAG_UTF8, true);
    dv.setUint16(off + 10, 0, true);
    dv.setUint16(off + 12, it.time, true);
    dv.setUint16(off + 14, it.date, true);
    dv.setUint32(off + 16, it.crc, true);
    dv.setUint32(off + 20, it.data.length, true);
    dv.setUint32(off + 24, it.data.length, true);
    dv.setUint16(off + 28, it.name.length, true);
    dv.setUint16(off + 30, 0, true);                // extra field length
    dv.setUint16(off + 32, 0, true);                // comment length
    dv.setUint16(off + 34, 0, true);                // disk number start
    dv.setUint16(off + 36, 0, true);                // internal attributes
    dv.setUint32(off + 38, 0, true);                // external attributes
    dv.setUint32(off + 42, offsets[i], true);
    out.set(it.name, off + CENTRAL_HEADER);
    off += CENTRAL_HEADER + it.name.length;
  });

  dv.setUint32(off, SIG_EOCD, true);
  dv.setUint16(off + 4, 0, true);                   // this disk
  dv.setUint16(off + 6, 0, true);                   // disk with central directory
  dv.setUint16(off + 8, items.length, true);
  dv.setUint16(off + 10, items.length, true);
  dv.setUint32(off + 12, centralSize, true);
  dv.setUint32(off + 16, cdOffset, true);
  dv.setUint16(off + 20, 0, true);                  // comment length
  return out;
}
