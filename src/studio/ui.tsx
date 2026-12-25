import { useId, useState, type ReactNode } from 'react';
import { NumberField } from '../ui/NumberField';
import { InfoTip } from '../ui/InfoTip';
import { Icon } from '../ui/Icon';

const openKey = (id: string) => `openrpl-sec-${id}`;

/** Accordion section; remembers whether it was open. */
export function Section(
  { id, title, meta, defaultOpen = false, children }:
  { id: string; title: string; meta?: ReactNode; defaultOpen?: boolean; children: ReactNode },
) {
  const [open, setOpen] = useState<boolean>(() => {
    try {
      const v = localStorage.getItem(openKey(id));
      return v === null ? defaultOpen : v === '1';
    } catch { return defaultOpen; }
  });
  const toggle = () => {
    setOpen((o) => {
      try { localStorage.setItem(openKey(id), o ? '0' : '1'); } catch { /* storage blocked */ }
      return !o;
    });
  };
  return (
    <div className={`sec${open ? ' open' : ''}`}>
      <h2 className="sec-h">
        <button className="sec-head" onClick={toggle} aria-expanded={open}>
          <Icon name="chevron" />
          <span className="sec-title">{title}</span>
          {meta !== undefined && <span className="sec-meta">{meta}</span>}
        </button>
      </h2>
      {open && <div className="sec-body">{children}</div>}
    </div>
  );
}

export function Seg<T extends string | number>(
  { value, options, onChange, full = false, label }:
  { value: T; options: { v: T; label: string; title?: string }[]; onChange(v: T): void; full?: boolean; label?: string },
) {
  return (
    <div className={`seg${full ? ' full' : ''}`} role="group" aria-label={label}>
      {options.map((o) => (
        <button key={String(o.v)} className={o.v === value ? 'on' : ''} title={o.title}
          aria-pressed={o.v === value} onClick={() => onChange(o.v)}>{o.label}</button>
      ))}
    </div>
  );
}

/** Labelled number input; `scale` converts stored SI values to display units. */
export function Num(
  { label, value, min, max, step, unit, scale = 1, onCommit, tip }:
  {
    label: string; value: number; min: number; max: number; step: number; unit?: string;
    scale?: number; onCommit(v: number): void; tip?: string;
  },
) {
  const id = useId();
  const round = (v: number) => Number((v * scale).toPrecision(6));
  return (
    <div className="row">
      <span className="lbl"><label htmlFor={id}>{label}</label>{tip && <InfoTip label={label} text={tip} />}</span>
      <span className="entry">
        <NumberField id={id} value={round(value)} min={min * scale} max={max * scale}
          step={step} onCommit={(v) => onCommit(v / scale)} />
        {unit && <span className="unit">{unit}</span>}
      </span>
    </div>
  );
}

export function SliderRow(
  { label, value, min, max, step, display, onChange, tip }:
  {
    label: string; value: number; min: number; max: number; step: number; display: ReactNode;
    onChange(v: number): void; tip?: string;
  },
) {
  return (
    <div className="slider-row">
      <div className="row">
        <span className="lbl">{label}{tip && <InfoTip label={label} text={tip} />}</span>
        <span className="val">{display}</span>
      </div>
      <input type="range" min={min} max={max} step={step} value={value} aria-label={label}
        aria-valuetext={typeof display === 'string' ? display : undefined}
        onChange={(e) => onChange(Number(e.target.value))} />
    </div>
  );
}

export function Toggle(
  { label, checked, onChange }: { label: string; checked: boolean; onChange(v: boolean): void },
) {
  return (
    <label className="toggle">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      {label}
    </label>
  );
}

/** Full-scale deflection of a theory meter. */
const METER_SPAN = 0.1;

/**
 * Panel meter for the solver's self-check: centre is quasi-1D theory, the band
 * is the tolerance the verification table uses, the needle is the 2D result.
 * Beyond ±10 % the needle rests against the stop.
 */
export function Meter(
  { label, value, theory, format, tol, hero = false }:
  { label: string; value: number | null; theory: number | null; format(v: number): string; tol: number; hero?: boolean },
) {
  const dev = value !== null && theory ? value / theory - 1 : NaN;
  const known = Number.isFinite(dev);
  const at = Math.max(-1, Math.min(1, dev / METER_SPAN));
  const state = !known ? 'off' : Math.abs(dev) <= tol ? 'in' : 'out';
  return (
    <div className={`meter ${state}${hero ? ' hero' : ''}`}>
      <div className="meter-head">
        <span className="meter-label">{label}</span>
        <span className="meter-value">{value === null ? '—' : format(value)}</span>
      </div>
      <div className="meter-scale" aria-hidden="true">
        <span className="meter-band" style={{ left: `${50 - (tol / METER_SPAN) * 50}%`, right: `${50 - (tol / METER_SPAN) * 50}%` }} />
        {known && <span className="meter-needle" style={{ transform: `translateX(${at * 50}%)` }}><i /></span>}
      </div>
      <div className="meter-foot">
        <span>Theory {theory === null ? '—' : format(theory)}</span>
        <span className="meter-dev">{known ? `${dev > 0 ? '+' : ''}${(dev * 100).toFixed(Math.abs(dev) < 0.1 ? 2 : 0)} %` : 'No reading'}</span>
      </div>
    </div>
  );
}

// Engineering number formatting -------------------------------------------------

export const fmt = (v: number, d = 3): string => {
  if (!Number.isFinite(v)) return '—';
  const a = Math.abs(v);
  if (a !== 0 && (a < 1e-3 || a >= 1e7)) return v.toExponential(2);
  return Number(v.toPrecision(d + 1)).toLocaleString('en-US', { maximumFractionDigits: 6 });
};
export const fmtP = (pa: number): string => {
  if (!Number.isFinite(pa)) return '—';
  if (pa >= 1e6) return `${(pa / 1e6).toFixed(2)} MPa`;
  if (pa >= 1e3) return `${(pa / 1e3).toFixed(1)} kPa`;
  return `${pa.toFixed(0)} Pa`;
};
export const fmtF = (n: number): string => {
  if (!Number.isFinite(n)) return '—';
  if (Math.abs(n) < 0.5) return '0 N';
  return Math.abs(n) >= 1e4 ? `${(n / 1e3).toFixed(2)} kN` : `${n.toFixed(0)} N`;
};
export const fmtLen = (m: number): string => {
  if (!Number.isFinite(m)) return '—';
  return Math.abs(m) >= 1 ? `${m.toFixed(3)} m` : `${(m * 1000).toFixed(1)} mm`;
};
export const fmtTime = (s: number, unit: 'ms' | 's'): string =>
  unit === 'ms' ? `${(s * 1e3).toFixed(3)} ms` : `${s.toFixed(5)} s`;
export const pct = (a: number, b: number): string =>
  Number.isFinite(a) && Number.isFinite(b) && b !== 0 ? `${(((a - b) / b) * 100).toFixed(2)} %` : '—';
