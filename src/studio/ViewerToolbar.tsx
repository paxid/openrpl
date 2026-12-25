import { useEffect, useRef, useState, type ReactNode } from 'react';
import { FIELDS, fieldDef, type ColormapId, type FieldId, type ScaleKind } from '../physics2d/fields';
import { COLORMAPS } from './colormaps';
import type { DisplayState, Overlays, Tool } from './viewer/Viewer';
import { NumberField } from '../ui/NumberField';
import { Icon, type IconName } from '../ui/Icon';

export type FitTarget = 'domain' | 'nozzle' | 'plume';

export interface ExportActions {
  png(): void;
  sequence(): void;
  video(): void;
  vtk(): void;
  fieldCsv(): void;
  project(): void;
  openProject(file: File): void;
  dxf(): void;
  report(): void;
}

function Menu({ label, children, wide = false }: { label: string; children: ReactNode; wide?: boolean }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const btn = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') { setOpen(false); btn.current?.focus(); } };
    document.addEventListener('pointerdown', away);
    document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('pointerdown', away); document.removeEventListener('keydown', esc); };
  }, [open]);
  return (
    <div className="menu" ref={ref}>
      <button ref={btn} className={`chip${open ? ' on' : ''}`} aria-expanded={open} onClick={() => setOpen((o) => !o)}>{label}<Icon name="down" /></button>
      {open && <div className={`menu-pop${wide ? ' wide' : ''}`} onClick={(e) => {
        if ((e.target as HTMLElement).closest('[data-close]')) { btn.current?.focus(); setOpen(false); }
      }}>{children}</div>}
    </div>
  );
}

const SCALES: { v: ScaleKind; label: string }[] = [
  { v: 'linear', label: 'Linear scale' }, { v: 'log', label: 'Log scale' },
  { v: 'diverging', label: 'Diverging about ambient' }, { v: 'schlieren', label: 'Schlieren scale' },
];

const OVERLAY_LABELS: [keyof Overlays, string][] = [
  ['sonic', 'Sonic line (M = 1)'], ['contours', 'Iso-contours'], ['streamlines', 'Streamlines'],
  ['vectors', 'Velocity vectors'], ['mesh', 'Mesh lines'], ['probes', 'Probes and line'],
  ['legend', 'Colour scale'], ['scaleBar', 'Length scale'],
];

export function ViewerToolbar(
  {
    display, setDisplay, presentation, setPresentation, onFullscreen, exports, canSequence, busy, rangeShown,
  }: {
    display: DisplayState;
    setDisplay(patch: Partial<DisplayState>): void;
    presentation: boolean;
    setPresentation(v: boolean): void;
    onFullscreen(): void;
    exports: ExportActions;
    canSequence: boolean;
    busy: string | null;
    rangeShown: [number, number];
  },
) {
  const fileRef = useRef<HTMLInputElement>(null);
  const pickField = (id: FieldId) => {
    const d = fieldDef(id);
    setDisplay({ field: id, colormap: d.colormap, scale: d.scale, rangeMode: 'auto', locked: null });
  };
  const toggleOverlay = (k: keyof Overlays) => setDisplay({ overlays: { ...display.overlays, [k]: !display.overlays[k] } });
  const locked = display.rangeMode === 'locked';

  return (
    <div className="vbar" role="toolbar" aria-label="Flowfield display" data-tour="vbar">
      <select className="field-pick" value={display.field} onChange={(e) => pickField(e.target.value as FieldId)} aria-label="Field">
        {FIELDS.map((f) => <option key={f.id} value={f.id}>{f.label}</option>)}
      </select>
      <select value={display.colormap} onChange={(e) => setDisplay({ colormap: e.target.value as ColormapId })} aria-label="Colormap">
        {COLORMAPS.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
      </select>
      <select className="scale-pick" value={display.scale} aria-label="Colour scale"
        onChange={(e) => setDisplay({ scale: e.target.value as ScaleKind, rangeMode: 'auto', locked: null })}>
        {SCALES.map((x) => <option key={x.v} value={x.v}>{x.label}</option>)}
      </select>
      <button className="chip" aria-pressed={locked}
        title="Lock the colour range so successive frames are comparable"
        onClick={() => setDisplay(locked
          ? { rangeMode: 'auto', locked: null }
          : { rangeMode: 'locked', locked: rangeShown })}>
        {locked ? 'Range locked' : 'Lock range'}
      </button>
      <Menu label="Overlays">
        {OVERLAY_LABELS.map(([k, label]) => (
          <label key={k} className="toggle menu-item">
            <input type="checkbox" checked={display.overlays[k]} onChange={() => toggleOverlay(k)} />{label}
          </label>
        ))}
        <label className="toggle menu-item">
          <input type="checkbox" checked={display.smooth} onChange={() => setDisplay({ smooth: !display.smooth })} />Smooth shading
        </label>
        <div className="menu-item row">
          <label htmlFor="contour-count">Contour levels</label>
          <NumberField id="contour-count" min={2} max={40} step={1} value={display.contourCount}
            onCommit={(v) => setDisplay({ contourCount: Math.round(v) })} />
        </div>
      </Menu>

      <span className="busy" role="status">{busy}</span>
      <button className="chip icon-only" aria-pressed={presentation} onClick={() => setPresentation(!presentation)}
        aria-label="Presentation mode" title="Presentation mode: show only the window"><Icon name="present" /></button>
      <button className="chip icon-only" onClick={onFullscreen} aria-label="Full screen" title="Full screen"><Icon name="fullscreen" /></button>
      <Menu label="Export" wide>
        <div className="menu-head">Images and video</div>
        <button className="menu-btn" data-close onClick={exports.png}>Screenshot (PNG)</button>
        <button className="menu-btn" data-close onClick={exports.sequence} disabled={!canSequence}>Recorded frames (PNG sequence, zip)</button>
        <button className="menu-btn" data-close onClick={exports.video} disabled={!canSequence}>Recorded playback (MP4 or WebM)</button>
        <div className="menu-head">Data</div>
        <button className="menu-btn" data-close onClick={exports.vtk}>Flowfield for ParaView (VTK)</button>
        <button className="menu-btn" data-close onClick={exports.fieldCsv}>All cells (CSV)</button>
        <div className="menu-head">Report</div>
        <button className="menu-btn" data-close onClick={exports.report}>Engineering report (print or PDF)</button>
        <div className="menu-head">Case and geometry</div>
        <button className="menu-btn" data-close onClick={exports.project}>Save project (.openrpl.json)</button>
        <button className="menu-btn" data-close onClick={() => fileRef.current?.click()}>Open project…</button>
        <button className="menu-btn" data-close onClick={exports.dxf}>Wall contour (DXF, mm)</button>
      </Menu>
      <input ref={fileRef} type="file" accept=".json,application/json" hidden aria-label="Open project file"
        onChange={(e) => { const f = e.target.files?.[0]; if (f) exports.openProject(f); e.target.value = ''; }} />
    </div>
  );
}

const TOOLS: { v: Tool; label: string; title: string }[] = [
  { v: 'pan', label: 'Pan', title: 'Pan: drag to move, scroll to zoom (Esc)' },
  { v: 'probe', label: 'Probe', title: 'Probe: click to place a probe (P)' },
  { v: 'line', label: 'Line', title: 'Line: click two points for a profile (L)' },
];
const FITS: { v: FitTarget; label: string; title: string }[] = [
  { v: 'domain', label: 'Domain', title: 'Fit the whole domain (F, or double-click the window)' },
  { v: 'nozzle', label: 'Nozzle', title: 'Fit the nozzle' },
  { v: 'plume', label: 'Plume', title: 'Fit the plume' },
];

/** Pointer tools and framing, beside the window they act on. */
export function ToolRail(
  { tool, setTool, onFit, onZoom }:
  { tool: Tool; setTool(t: Tool): void; onFit(t: FitTarget): void; onZoom(f: number): void },
) {
  return (
    <div className="toolrail" role="toolbar" aria-label="Tools and view" data-tour="tools">
      {TOOLS.map((t) => (
        <button key={t.v} title={t.title} aria-pressed={tool === t.v} onClick={() => setTool(t.v)}>
          <Icon name={t.v as IconName} /><span>{t.label}</span></button>
      ))}
      <hr />
      {FITS.map((f) => (
        <button key={f.v} title={f.title} onClick={() => onFit(f.v)}><Icon name={f.v as IconName} /><span>{f.label}</span></button>
      ))}
      <hr />
      <button title="Zoom in" aria-label="Zoom in" onClick={() => onZoom(1 / 1.5)}><Icon name="plus" /><span>In</span></button>
      <button title="Zoom out" aria-label="Zoom out" onClick={() => onZoom(1.5)}><Icon name="minus" /><span>Out</span></button>
    </div>
  );
}
