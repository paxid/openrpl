export function fmtNum(x: number, digits = 1): string {
  if (!Number.isFinite(x)) return '—';
  return x.toLocaleString('en-US', {
    minimumFractionDigits: digits, maximumFractionDigits: digits,
  });
}
export function fmtPressure(pa: number): string {
  if (!Number.isFinite(pa)) return '—';
  if (pa >= 1e6) return `${fmtNum(pa / 1e6, 2)} MPa`;
  if (pa >= 1e3) return `${fmtNum(pa / 1e3, 1)} kPa`;
  return `${fmtNum(pa, 0)} Pa`;
}
export function fmtForce(n: number): string {
  if (!Number.isFinite(n)) return '—';
  return n >= 1e4 ? `${fmtNum(n / 1e3, 2)} kN` : `${fmtNum(n, 0)} N`;
}
