type CsvCell = string | number | null | undefined;

function field(v: CsvCell): string {
  if (v === null || v === undefined) return '';
  if (typeof v === 'number') return Number.isFinite(v) ? String(v) : '';
  return /[",\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
}

/** RFC 4180: CRLF after every record (including the last), minimal quoting. */
export function toCsv(header: string[], rows: CsvCell[][]): string {
  let out = header.map(field).join(',') + '\r\n';
  for (const row of rows) out += row.map(field).join(',') + '\r\n';
  return out;
}
