import { useId, useMemo, useState } from 'react';
import { contourGeometry } from '../physics/contour';
import { buildProfile, type ControlPoint } from '../physics/geometry';
import type { CaseSpec, ResolvedCase } from '../studio/case';
import {
  cleanName, fitNozzle, MAX_NAME, nozzleOf, sameName, setNozzles, STARTING_SHAPES, useNozzles, withNozzle, type SavedNozzle,
} from '../studio/nozzles';
import { caseWithCustomPoints } from '../studio/useCase';
import { Icon } from './Icon';
import { InfoTip } from './InfoTip';

type Patch = (fn: (c: CaseSpec) => CaseSpec) => void;
interface CaseProps { c: CaseSpec; resolved: ResolvedCase; patch: Patch }

const NOT_KEPT = 'This browser blocked saving, so it will be gone when you close the page.';

/** Name the nozzle on screen and keep it. */
export function SaveNozzle({ c, resolved, onSaved }: Omit<CaseProps, 'patch'> & { onSaved?(name: string, kept: boolean): void }) {
  const saved = useNozzles();
  const id = useId();
  const [name, setName] = useState('');
  const [note, setNote] = useState('');
  const clean = cleanName(name);
  const taken = saved.some((n) => sameName(n.name, clean));
  return (
    <form className="nozzle-save" onSubmit={(e) => {
      e.preventDefault();
      if (!clean) { document.getElementById(id)?.focus(); return; }
      const kept = setNozzles(withNozzle(saved, nozzleOf(clean, c, resolved)));
      setNote(`${taken ? 'Replaced' : 'Saved'} “${clean}”.${kept ? '' : ` ${NOT_KEPT}`}`);
      setName('');
      onSaved?.(clean, kept);
    }}>
      <label htmlFor={id}>Save this nozzle</label>
      <input id={id} name="nozzle-name" type="text" value={name} maxLength={MAX_NAME} autoComplete="off" placeholder="Name, such as Booster A…"
        onChange={(e) => { setName(e.target.value); setNote(''); }} onKeyDown={(e) => e.stopPropagation()} />
      <button className="chip" type="submit" disabled={!resolved.geometry.ok}>{taken ? 'Replace' : 'Save'}</button>
      <p className="note" role="status">{note || (taken ? 'You already have a nozzle with this name.' : '')}</p>
    </form>
  );
}

/** Small side view of a wall, both halves, scaled to fit. */
function Outline({ wall }: { wall: { x: number; r: number }[] }) {
  const L = wall[wall.length - 1].x - wall[0].x, R = Math.max(...wall.map((p) => p.r));
  const k = Math.min(58 / L, 12 / R);
  const side = (s: 1 | -1) => wall.map((p) => `${(1 + (p.x - wall[0].x) * k).toFixed(1)},${(13 + s * p.r * k).toFixed(1)}`).join(' ');
  return <svg className="nozzle-outline" viewBox="0 0 60 26" width="60" height="26" aria-hidden="true"><polyline points={side(1)} /><polyline points={side(-1)} /></svg>;
}
const thin = (pts: { x: number; r: number }[]) => pts.filter((_, i) => i % 6 === 0 || i === pts.length - 1);
const outlineOf = (pts: ControlPoint[]) => {
  const g = buildProfile(pts, 60);
  return g.ok ? Array.from(g.profile.x, (x, i) => ({ x, r: g.profile.r[i] })) : pts;
};

function SavedRow({ n, onFit, onDelete }: { n: SavedNozzle; onFit(): void; onDelete(): void }) {
  const { info, polyline } = useMemo(() => contourGeometry({ ...n.geometry, throatRadius: n.throatDiameter / 2 }), [n]);
  return (
    <li>
      <button className="nozzle-pick" onClick={onFit} title={`Use ${n.name}`}>
        {polyline.length > 1 && <Outline wall={thin(polyline)} />}
        <span><strong>{n.name}</strong>
          <small>Throat {(n.throatDiameter * 1000).toPrecision(3)} mm{info ? `, ε ${info.epsilon.toFixed(1)}` : ''}</small></span>
      </button>
      <button className="chip icon-only" onClick={onDelete} aria-label={`Delete ${n.name}`} title={`Delete ${n.name}`}><Icon name="close" /></button>
    </li>
  );
}

/** Saved nozzles and starting shapes, each fitted with one click. */
export function NozzleLibrary({ c, resolved, patch }: CaseProps) {
  const saved = useNozzles();
  const [deleted, setDeleted] = useState<{ n: SavedNozzle; at: number } | null>(null);
  // what was fitted before the last pick, offered back until the wall is changed again
  const [before, setBefore] = useState<{ was: Pick<CaseSpec, 'geometry' | 'sizing'>; now: CaseSpec['geometry'] } | null>(null);

  const fit = (next: CaseSpec) => {
    const was = before && before.now === c.geometry ? before.was : { geometry: c.geometry, sizing: c.sizing };
    setBefore({ was, now: next.geometry });
    patch((x) => ({ ...x, geometry: next.geometry, sizing: next.sizing }));
  };
  const remove = (n: SavedNozzle) => {
    setDeleted({ n, at: saved.indexOf(n) });
    setNozzles(saved.filter((x) => x !== n));
  };

  return (
    <div className="nozzles">
      <SaveNozzle c={c} resolved={resolved} />
      {saved.length > 0 ? (
        <ul className="nozzle-list" aria-label="Your nozzles">
          {saved.map((n) => <SavedRow key={n.id} n={n} onFit={() => fit(fitNozzle(c, n))} onDelete={() => remove(n)} />)}
        </ul>
      ) : <p className="note">Nozzles you save appear here, and in both Studio and Quasi-1D.</p>}
      <div className="chips" role="status">
        {before?.now === c.geometry && (
          <button className="chip on" onClick={() => { patch((x) => ({ ...x, ...before.was })); setBefore(null); }}>Put the previous nozzle back</button>
        )}
        {deleted && (
          <button className="chip on" onClick={() => {
            const next = saved.slice();
            next.splice(deleted.at, 0, deleted.n);
            setNozzles(next);
            setDeleted(null);
          }}>Undo deleting {deleted.n.name}</button>
        )}
      </div>
      <div className="subhead">Starting shapes
        <InfoTip label="Starting shapes" text="Contours to edit from. Conical is the simple classic; a bell turns the flow gradually for less divergence loss. Big expansion ratios (ε) suit vacuum and small ones suit sea level: too big down low and the flow separates." /></div>
      <div className="shape-grid">
        {STARTING_SHAPES.map((s) => (
          <button key={s.label} className="nozzle-pick" onClick={() => fit(caseWithCustomPoints(c, s.make()))}>
            <Outline wall={outlineOf(s.make())} /><span>{s.label}</span>
          </button>
        ))}
      </div>
    </div>
  );
}
