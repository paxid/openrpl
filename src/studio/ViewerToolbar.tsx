import { useEffect, useRef, useState, type ReactNode } from 'react';
import { FIELDS, fieldDef, type ColormapId, type FieldId, type ScaleKind } from '../physics2d/fields';
import { COLORMAPS } from './colormaps';
import type { DisplayState, Overlays, Tool } from './viewer/Viewer';
import { Seg } from './ui';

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
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('pointerdown', away);
    document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('pointerdown', away); document.removeEventListener('keydown', esc); };
  }, [open]);
  return (
    <div className="menu" ref={ref}>
      <button className={`chip${open ? ' on' : ''}`} aria-expanded={open} onClick={() => setOpen((o) => !o)}>{label} ▾</button>
      {open && <div className={`menu-pop${wide ? ' wide' : ''}`} onClick={(e) => {
        if ((e.target as HTMLElement).closest('[data-close]')) setOpen(false);
      }}>{children}</div>}
    </div>
  );
}

const OVERLAY_LABELS: [keyof Overlays, string][] = [
  ['sonic', 'Sonic line (M = 1)'], ['contours', 'Iso-contours'], ['streamlines', 'Streamlines'],
  ['vectors', 'Velocity vectors'], ['mesh', 'Mesh lines'], ['probes', 'Probes & line'],
  ['legend', 'Colour scale'], ['scaleBar', 'Length scale'],
];

export function ViewerToolbar(
  {
    display, setDisplay, tool, setTool, onFit, onZoom, presentation, setPresentation, onFullscreen,
    exports, canSequence, busy, rangeShown,
  }: {
    display: DisplayState;
    setDisplay(patch: Partial<DisplayState>): void;
    tool: Tool;
    setTool(t: Tool): void;
    onFit(t: FitTarget): void;
    onZoom(f: number): void;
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

  return (
    <div className="vbar" role="toolbar" aria-label="Viewer" data-tour="vbar">
      <div className="vgroup">
        <span className="vlabel">FIELD</span>
        <select value={display.field} onChange={(e) => pickField(e.target.value as FieldId)} aria-label="Field">
          {FIELDS.map((f) => <option key={f.id} value={f.id}>{f.label}</option>)}
        </select>
        <select value={display.colormap} onChange={(e) => setDisplay({ colormap: e.target.value as ColormapId })} aria-label="Colormap">
          {COLORMAPS.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
        </select>
        <Seg value={display.scale} label="Scale" onChange={(v: ScaleKind) => setDisplay({ scale: v, rangeMode: 'auto', locked: null })}
          options={[
            { v: 'linear', label: 'LIN' }, { v: 'log', label: 'LOG' },
            { v: 'diverging', label: 'DIV', title: 'Log ratio around ambient (pressure-like fields)' },
            { v: 'schlieren', label: 'SCH', title: 'Exponential schlieren mapping (gradients)' },
          ]} />
        <button className={`chip${display.rangeMode === 'locked' ? ' on' : ''}`}
          title="Lock the colour range so successive frames are comparable"
          onClick={() => setDisplay(display.rangeMode === 'locked'
            ? { rangeMode: 'auto', locked: null }
            : { rangeMode: 'locked', locked: rangeShown })}>
          {display.rangeMode === 'locked' ? 'RANGE LOCKED' : 'AUTO RANGE'}
        </button>
      </div>

      <div className="vgroup">
        <Menu label="OVERLAYS">
          {OVERLAY_LABELS.map(([k, label]) => (
            <label key={k} className="toggle menu-item">
              <input type="checkbox" checked={display.overlays[k]} onChange={() => toggleOverlay(k)} />{label}
            </label>
          ))}
          <label className="toggle menu-item">
            <input type="checkbox" checked={display.smooth} onChange={() => setDisplay({ smooth: !display.smooth })} />Smooth shading
          </label>
          <div className="menu-item row" style={{ margin: 0 }}>
            <span className="lbl">Contour levels</span>
            <input type="number" min={2} max={40} value={display.contourCount} style={{ width: 56 }}
              onChange={(e) => setDisplay({ contourCount: Math.max(2, Math.min(40, Number(e.target.value) || 10)) })} />
          </div>
        </Menu>
        <Seg value={tool} label="Tool" onChange={setTool}
          options={[
            { v: 'pan', label: 'PAN', title: 'Drag to pan, scroll to zoom' },
            { v: 'probe', label: 'PROBE', title: 'Click to place a probe' },
            { v: 'line', label: 'LINE', title: 'Click two points for a line profile' },
          ]} />
      </div>

      <div className="vgroup">
        <span className="vlabel">VIEW</span>
        <div className="seg">
          <button onClick={() => onFit('domain')} title="Fit the whole domain (double-click the view)">DOMAIN</button>
          <button onClick={() => onFit('nozzle')}>NOZZLE</button>
          <button onClick={() => onFit('plume')}>PLUME</button>
          <button onClick={() => onZoom(1.5)} aria-label="Zoom out">−</button>
          <button onClick={() => onZoom(1 / 1.5)} aria-label="Zoom in">+</button>
        </div>
      </div>

      <span className="spacer" />
      {busy && <span className="vlabel" style={{ color: 'var(--accent)' }}>{busy}</span>}
      <div className="vgroup">
        <button className={`chip${presentation ? ' on' : ''}`} onClick={() => setPresentation(!presentation)}
          title="Hide setup and diagnostics for capture">PRESENT</button>
        <button className="chip" onClick={onFullscreen}>FULLSCREEN</button>
        <Menu label="EXPORT" wide>
          <div className="menu-head">Images & video</div>
          <button className="menu-btn" data-close onClick={exports.png}>Screenshot (PNG)</button>
          <button className="menu-btn" data-close onClick={exports.sequence} disabled={!canSequence}>Recorded frames (PNG sequence, zip)</button>
          <button className="menu-btn" data-close onClick={exports.video} disabled={!canSequence}>Recorded playback (MP4 / WebM)</button>
          <div className="menu-head">Data</div>
          <button className="menu-btn" data-close onClick={exports.vtk}>Flowfield for ParaView (VTK)</button>
          <button className="menu-btn" data-close onClick={exports.fieldCsv}>All cells (CSV)</button>
          <div className="menu-head">Report</div>
          <button className="menu-btn" data-close onClick={exports.report}>Engineering report (print / PDF)</button>
          <div className="menu-head">Case & geometry</div>
          <button className="menu-btn" data-close onClick={exports.project}>Save project (.openrpl.json)</button>
          <button className="menu-btn" data-close onClick={() => fileRef.current?.click()}>Open project…</button>
          <button className="menu-btn" data-close onClick={exports.dxf}>Wall contour (DXF, mm)</button>
        </Menu>
        <input ref={fileRef} type="file" accept=".json,application/json" hidden
          onChange={(e) => { const f = e.target.files?.[0]; if (f) exports.openProject(f); e.target.value = ''; }} />
      </div>
    </div>
  );
}
