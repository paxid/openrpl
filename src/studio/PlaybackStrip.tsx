import { Seg, fmtTime } from './ui';

export interface Playback {
  live: boolean;          // following the solver
  index: number;          // recorded frame shown when not live
  playing: boolean;       // auto-advancing through recorded frames
  loop: boolean;
  fps: number;
}

export function PlaybackStrip(
  {
    pb, setPb, count, frameLabel, unit, setUnit, memMB, budgetMB, mode,
  }: {
    pb: Playback;
    setPb(patch: Partial<Playback>): void;
    count: number;
    frameLabel: { t: number; steps: number } | null;
    unit: 'ms' | 's';
    setUnit(u: 'ms' | 's'): void;
    memMB: number;
    budgetMB: number;
    mode: 'transient' | 'steady';
  },
) {
  const last = Math.max(0, count - 1);
  const value = pb.live ? last : Math.min(pb.index, last);
  return (
    <div className="pbar" aria-label="Playback" data-tour="playback">
      <button className={`chip${pb.live ? ' on' : ''}`} onClick={() => setPb({ live: true, playing: false })}
        title="Follow the running solver">
        <span className="dot" style={{ background: pb.live ? '#3fb950' : '#56617c' }} />LIVE
      </button>
      <button className="chip" disabled={count < 2}
        onClick={() => setPb(pb.playing
          ? { playing: false }
          : { playing: true, live: false, index: pb.live || value >= last ? 0 : value })}>
        {pb.playing ? '❚❚ PAUSE' : '▶ PLAY'}
      </button>
      <button className="chip" disabled={count < 2 || value <= 0}
        onClick={() => setPb({ live: false, playing: false, index: Math.max(0, value - 1) })} aria-label="Previous frame">◀</button>
      <button className="chip" disabled={count < 2 || value >= last}
        onClick={() => setPb({ live: false, playing: false, index: Math.min(last, value + 1) })} aria-label="Next frame">▶</button>
      <input type="range" min={0} max={last} step={1} value={value} disabled={count < 2}
        aria-label="Recorded frame" onChange={(e) => setPb({ live: false, playing: false, index: Number(e.target.value) })} />
      <span className="tval">
        {frameLabel ? (mode === 'transient' ? fmtTime(frameLabel.t, unit) : `iter ${frameLabel.steps.toLocaleString()}`) : '—'}
      </span>
      <span>{count ? `${pb.live ? count : value + 1}/${count}` : '0 frames'}</span>
      <button className={`chip${pb.loop ? ' on' : ''}`} onClick={() => setPb({ loop: !pb.loop })}>LOOP</button>
      <select value={pb.fps} onChange={(e) => setPb({ fps: Number(e.target.value) })} aria-label="Playback rate"
        style={{ background: 'var(--bg)', color: 'var(--text)', border: '1px solid var(--line)', borderRadius: 4, font: '10.5px var(--mono)', padding: '2px 4px' }}>
        {[5, 10, 15, 24, 30, 60].map((f) => <option key={f} value={f}>{f} fps</option>)}
      </select>
      <Seg value={unit} label="Clock unit" onChange={setUnit} options={[{ v: 'ms', label: 'MS' }, { v: 's', label: 'S' }]} />
      <span title="Recorded playback memory">{memMB.toFixed(0)}/{budgetMB.toFixed(0)} MB</span>
    </div>
  );
}
