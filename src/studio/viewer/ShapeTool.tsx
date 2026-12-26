import { useEffect, useMemo, useRef, useState } from 'react';
import type { ControlPoint } from '../../physics/geometry';
import { resolveCase, type CaseSpec, type ResolvedCase } from '../case';
import { caseWithCustomPoints } from '../useCase';
import {
  addWallPoint, moveWallPoint, nearestWallPoint, removeWallPoint, wallKey, wallPointsOf,
} from '../wallPoints';
import { SaveNozzle } from '../../ui/NozzleLibrary';
import { px, py, worldAt, type VT } from './overlays';

type Wall = Pick<CaseSpec, 'geometry' | 'sizing'>;

/**
 * Wall handles over the live flow. While a handle is held the wall and the 1D
 * numbers follow it; the case, and with it the solver, changes on release.
 */
export function ShapeTool(
  { vt, c, resolved, patch, onDone }:
  { vt: VT; c: CaseSpec; resolved: ResolvedCase; patch(fn: (c: CaseSpec) => CaseSpec): void; onDone(): void },
) {
  const svgRef = useRef<SVGSVGElement>(null);
  const [draft, setDraft] = useState<ControlPoint[] | null>(null);
  const [held, setHeld] = useState<number | null>(null);
  const [focused, setFocused] = useState<number | null>(null); // keyboard focus only
  const [undo, setUndo] = useState<Wall[]>([]);
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const grabOffset = useRef({ x: 0, r: 0 });
  const focusNext = useRef<number | null>(null);

  const saved = useMemo(() => wallPointsOf(c.geometry, resolved), [c.geometry, resolved]);
  const points = draft ?? saved;
  const shown = useMemo(() => (draft ? resolveCase(caseWithCustomPoints(c, draft)) : resolved), [c, draft, resolved]);

  useEffect(() => {
    if (focusNext.current === null) return;
    svgRef.current?.querySelectorAll<SVGCircleElement>('.ctl-pt')[focusNext.current]?.focus();
    focusNext.current = null;
  }, [points]);

  const commit = (pts: ControlPoint[]) => {
    setDraft(null);
    const next = resolveCase(caseWithCustomPoints(c, pts)).geometry;
    if (!next.ok) { setProblem(`That shape can't work, so the wall was put back. ${next.error}`); return; }
    setProblem(null);
    setUndo((u) => [...u.slice(-49), { geometry: c.geometry, sizing: c.sizing }]);
    patch((x) => caseWithCustomPoints(x, pts));
  };
  const onUndo = () => {
    const last = undo[undo.length - 1];
    if (!last) return;
    setUndo(undo.slice(0, -1));
    setProblem(null);
    patch((x) => ({ ...x, ...last }));
  };

  const toWorld = (e: { clientX: number; clientY: number }) => {
    const b = svgRef.current!.getBoundingClientRect();
    const [x, r] = worldAt(vt, e.clientX - b.left, e.clientY - b.top);
    return { x, r };
  };
  const grab = (i: number, e: React.PointerEvent) => {
    if (e.button !== 0 || e.altKey) return;
    const w = toWorld(e);
    grabOffset.current = { x: points[i].x - w.x, r: points[i].r - w.r };
    setHeld(i);
    svgRef.current?.setPointerCapture?.(e.pointerId);
  };
  const onMove = (e: React.PointerEvent) => {
    if (held === null) return;
    const w = toWorld(e);
    setDraft(moveWallPoint(points, held, w.x + grabOffset.current.x, w.r + grabOffset.current.r));
  };
  const release = () => {
    setHeld(null);
    if (draft) commit(draft);
  };
  const onKey = (i: number, e: React.KeyboardEvent) => {
    const next = wallKey(points, i, e.key, e.shiftKey);
    if (!next) return;
    e.preventDefault();
    focusNext.current = next.focus;
    commit(next.points);
  };
  const onAdd = (e: React.MouseEvent) => {
    const w = toWorld(e);
    const next = addWallPoint(points, w.x, Math.abs(w.r)); // either side of the axis
    if (next) commit(next);
  };

  const p = shown.geometry.ok ? shown.geometry.profile : null;
  const wall = (s: 1 | -1) => (p
    ? Array.from(p.x, (x, i) => `${px(vt, x).toFixed(1)},${py(vt, s * p.r[i]).toFixed(1)}`)
    : points.map((q) => `${px(vt, q.x).toFixed(1)},${py(vt, s * q.r).toFixed(1)}`)).join(' ');
  const lines = [wall(1), wall(-1)];
  const s = shown.oneD;

  return (
    <>
      <svg ref={svgRef} className={`shape-layer${held !== null ? ' held' : ''}`} width={vt.W} height={vt.H}
        role="group" aria-label="Nozzle wall points"
        onPointerMove={onMove} onPointerUp={release} onPointerCancel={() => { setHeld(null); setDraft(null); }}>
        {lines.map((d, i) => <polyline key={i} className={p ? 'shape-wall' : 'broken-wall'} points={d} />)}
        {lines.map((d, i) => <polyline key={`hit${i}`} className="shape-hit" points={d} onDoubleClick={onAdd} />)}
        {points.map((q, i) => (
          <circle key={i} className={`ctl-pt${held === i ? ' held' : ''}`} cx={px(vt, q.x)} cy={py(vt, q.r)} r="7"
            tabIndex={0} role="button"
            aria-label={`Wall point ${i + 1} of ${points.length}: ${(1000 * q.x).toFixed(0)} mm along, radius ${(1000 * q.r).toFixed(1)} mm`}
            onKeyDown={(e) => onKey(i, e)}
            onFocus={(e) => setFocused(e.currentTarget.matches(':focus-visible') ? i : null)}
            onBlur={() => setFocused(null)}
            onPointerDown={(e) => grab(i, e)}
            onClick={(e) => { if (e.altKey && points.length > 4) commit(removeWallPoint(points, i)); }} />
        ))}
        {points.map((q, i) => (
          <circle key={`hit${i}`} className="ctl-hit" cx={px(vt, q.x)} cy={py(vt, q.r)} r="20"
            onPointerDown={(e) => { const w = toWorld(e); grab(nearestWallPoint(points, w.x, w.r), e); }} />
        ))}
        {focused !== null && points[focused] && (
          <circle className="ctl-focus" cx={px(vt, points[focused].x)} cy={py(vt, points[focused].r)} r="8" />
        )}
      </svg>
      <div className="shape-bar">
        <dl>
          <div><dt>Thrust</dt><dd>{s ? `${(s.thrust / 1000).toFixed(2)} kN` : '—'}</dd></div>
          <div><dt>Isp</dt><dd>{s ? `${s.isp.toFixed(1)} s` : '—'}</dd></div>
          <div><dt>Throat ⌀</dt><dd>{p ? `${(2000 * p.r[p.throatIndex]).toFixed(1)} mm` : '—'}</dd></div>
          <div><dt>Area ratio</dt><dd>{p ? p.epsilon.toFixed(1) : '—'}</dd></div>
        </dl>
        <button className="chip" onClick={onUndo} disabled={!undo.length}>Undo</button>
        <button className="chip" onClick={() => setSaving(!saving)} aria-expanded={saving}>Save…</button>
        <button className="chip" onClick={onDone}>Done</button>
        {saving && <SaveNozzle c={c} resolved={resolved} />}
        <p role="status" className={problem ? 'bad' : undefined}>
          {problem ?? <>Drag a dot to reshape the wall. <span className="mouse-only">Double-click the wall to add a dot, Alt-click one to remove it.</span></>}
        </p>
      </div>
    </>
  );
}
