import { Seg, fmtTime } from './ui';
import { Icon } from '../ui/Icon';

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
    <div className="pbar" role="group" aria-label="Playback" data-tour="playback">
      <button className="chip" aria-pressed={pb.live} onClick={() => setPb({ live: true, playing: false })}
        title="Follow the running solver">Live</button>
      <button className="chip pbar-play" disabled={count < 2}
        onClick={() => setPb(pb.playing
          ? { playing: false }
          : { playing: true, live: false, index: pb.live || value >= last ? 0 : value })}>
        <Icon name={pb.playing ? 'pause' : 'play'} />{pb.playing ? 'Pause' : 'Play'}
      </button>
      <button className="chip icon-only" disabled={count < 2 || value <= 0} title="Previous frame" aria-label="Previous frame"
        onClick={() => setPb({ live: false, playing: false, index: Math.max(0, value - 1) })}><Icon name="prev" /></button>
      <button className="chip icon-only" disabled={count < 2 || value >= last} title="Next frame" aria-label="Next frame"
        onClick={() => setPb({ live: false, playing: false, index: Math.min(last, value + 1) })}><Icon name="next" /></button>
      <input type="range" min={0} max={last} step={1} value={value} disabled={count < 2}
        aria-label="Recorded frame" aria-valuetext={`Frame ${value + 1} of ${count}`}
        onChange={(e) => setPb({ live: false, playing: false, index: Number(e.target.value) })} />
      <span className="tval">
        <strong>{frameLabel ? (mode === 'transient' ? fmtTime(frameLabel.t, unit) : `iter ${frameLabel.steps.toLocaleString()}`) : '—'}</strong>
        <span title={`Recorded playback uses ${memMB.toFixed(0)} of ${budgetMB.toFixed(0)} MB`}>
          {count ? `${pb.live ? count : value + 1} of ${count}` : 'no frames'}, {memMB.toFixed(0)}/{budgetMB.toFixed(0)} MB
        </span>
      </span>
      <button className="chip icon-only" aria-pressed={pb.loop} aria-label="Loop playback" title="Loop playback"
        onClick={() => setPb({ loop: !pb.loop })}><Icon name="loop" /></button>
      <select value={pb.fps} onChange={(e) => setPb({ fps: Number(e.target.value) })} aria-label="Playback rate">
        {[5, 10, 15, 24, 30, 60].map((f) => <option key={f} value={f}>{f} fps</option>)}
      </select>
      <Seg value={unit} label="Clock unit" onChange={setUnit} options={[{ v: 'ms', label: 'ms' }, { v: 's', label: 's' }]} />
    </div>
  );
}
