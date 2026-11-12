/**
 * Playback recorder: keeps flow snapshots so any field or overlay can be shown
 * on any recorded frame. Each cell stores (ln ρ, u, v, ln p) — as half floats
 * where the browser supports Float16Array, otherwise as floats. Raw conserved
 * variables would overflow half precision (E reaches ~10⁷ J/m³); logarithms
 * keep ~0.1 % relative precision and velocities resolve to ~2 m/s.
 * When the memory budget fills, every other frame is dropped and the record
 * interval doubles, so the whole run stays covered at a coarser time step.
 */

type HalfArray = { length: number; [i: number]: number };
type HalfCtor = new (n: number) => HalfArray;
const F16: HalfCtor | undefined = (globalThis as unknown as { Float16Array?: HalfCtor }).Float16Array;

export interface RecordedFrame {
  t: number;
  steps: number;
  data: HalfArray | Float32Array;   // ln ρ, u, v, ln p packed back to back
}

export class Recorder {
  frames: RecordedFrame[] = [];
  private n = 0;
  private interval = 0;      // simulated seconds (transient) or steps (steady)
  private last = -Infinity;
  private mode: 'transient' | 'steady' = 'transient';
  readonly bytesPerValue = F16 ? 2 : 4;

  budgetBytes: number;
  baseInterval: { transient: number; steady: number };

  constructor(budgetBytes = 384 * 2 ** 20, baseInterval = { transient: 2e-5, steady: 50 }) {
    this.budgetBytes = budgetBytes;
    this.baseInterval = baseInterval;
  }

  get maxFrames(): number {
    return Math.max(8, Math.floor(this.budgetBytes / Math.max(1, this.n * 4 * this.bytesPerValue)));
  }

  get bytesUsed(): number { return this.frames.length * this.n * 4 * this.bytesPerValue; }

  reset(cells: number, mode: 'transient' | 'steady'): void {
    this.frames = [];
    this.n = cells;
    this.mode = mode;
    this.interval = mode === 'transient' ? this.baseInterval.transient : this.baseInterval.steady;
    this.last = -Infinity;
  }

  /** Record if the interval has elapsed. Returns true when a frame was stored. */
  offer(
    t: number, steps: number, gamma: number,
    rho: Float32Array, mu: Float32Array, mv: Float32Array, E: Float32Array,
  ): boolean {
    if (rho.length !== this.n) return false;
    const clock = this.mode === 'transient' ? t : steps;
    if (this.frames.length > 0 && clock - this.last < this.interval) return false;
    if (this.frames.length >= this.maxFrames) this.decimate();
    const n = this.n, g1 = gamma - 1;
    const d = F16 ? new F16(4 * n) : new Float32Array(4 * n);
    for (let k = 0; k < n; k++) {
      const r = Math.max(rho[k], 1e-12);
      const u = mu[k] / r, v = mv[k] / r;
      const p = Math.max(g1 * (E[k] - 0.5 * r * (u * u + v * v)), 1e-12);
      d[k] = Math.log(r); d[n + k] = u; d[2 * n + k] = v; d[3 * n + k] = Math.log(p);
    }
    this.frames.push({ t, steps, data: d });
    this.last = clock;
    return true;
  }

  private decimate(): void {
    this.frames = this.frames.filter((_, i) => i % 2 === 0);
    this.interval *= 2;
  }

  /** Expand frame i back into conserved arrays. */
  read(
    i: number, gamma: number,
    rho: Float32Array, mu: Float32Array, mv: Float32Array, E: Float32Array,
  ): RecordedFrame | null {
    const f = this.frames[i];
    if (!f) return null;
    const n = this.n, d = f.data, g1 = gamma - 1;
    for (let k = 0; k < n; k++) {
      const r = Math.exp(d[k]), u = d[n + k], v = d[2 * n + k], p = Math.exp(d[3 * n + k]);
      rho[k] = r; mu[k] = r * u; mv[k] = r * v;
      E[k] = p / g1 + 0.5 * r * (u * u + v * v);
    }
    return f;
  }

  /** Index of the recorded frame closest to time (transient) or steps (steady) x. */
  indexAt(x: number): number {
    if (this.frames.length === 0) return -1;
    const key = (f: RecordedFrame) => (this.mode === 'transient' ? f.t : f.steps);
    let lo = 0, hi = this.frames.length - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (key(this.frames[mid]) <= x) lo = mid; else hi = mid;
    }
    return Math.abs(key(this.frames[lo]) - x) <= Math.abs(key(this.frames[hi]) - x) ? lo : hi;
  }
}
