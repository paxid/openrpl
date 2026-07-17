import { Sim, type Grid2D, type SimConfig } from './euler2d';

// Dedicated worker: page-visibility timer throttling does not apply here, so
// the simulation keeps running at full rate even when the tab is backgrounded,
// and the UI thread never blocks on CFD steps.

export type WorkerCommand =
  | { type: 'init'; grid: Grid2D; cfg: SimConfig }
  | { type: 'p0'; value: number }
  | { type: 'running'; value: boolean }
  | { type: 'field'; value: FieldName }
  | { type: 'speed'; value: 1 | 2 | 4 }
  | { type: 'frame-ready'; recycle?: ArrayBuffer }
  | { type: 'reset' };

export type FieldName = 'mach' | 'pressure' | 'temperature';

export interface FramePayload {
  type: 'frame';
  t: number;
  steps: number;
  field: FieldName;
  data: ArrayBuffer; // Float32Array of the sampled field, nx*ny
}

const wctx = globalThis as unknown as {
  onmessage: ((e: MessageEvent<WorkerCommand>) => void) | null;
  postMessage(msg: FramePayload, transfer?: Transferable[]): void;
};

let grid: Grid2D | null = null;
let cfg: SimConfig | null = null;
let sim: Sim | null = null;
let running = true;
let field: FieldName = 'mach';
let timer: ReturnType<typeof setInterval> | null = null;
let frameReady = true;
const framePool: ArrayBuffer[] = [];

// Speed trades render rate for compute duty cycle (compute% of wall time).
const SPEEDS: Record<1 | 2 | 4, { budget: number; tick: number }> = {
  1: { budget: 12, tick: 33 },
  2: { budget: 26, tick: 45 },
  4: { budget: 52, tick: 70 },
};
let speed: 1 | 2 | 4 = 1;

function postFrame(): void {
  if (!sim || !grid || !frameReady) return;
  const buffer = framePool.pop()
    ?? new ArrayBuffer(grid.nx * grid.ny * Float32Array.BYTES_PER_ELEMENT);
  const output = new Float32Array(buffer);
  if (field === 'mach') sim.mach(output);
  else if (field === 'pressure') sim.pressure(output);
  else sim.temperature(output);
  frameReady = false;
  wctx.postMessage(
    { type: 'frame', t: sim.t, steps: sim.steps, field, data: buffer },
    [buffer],
  );
}

function start(): void {
  if (timer !== null) clearInterval(timer);
  const { budget, tick } = SPEEDS[speed];
  timer = setInterval(() => {
    if (!sim || !running) return;
    const t0 = performance.now();
    while (performance.now() - t0 < budget) sim.step(1, 0.4);
    postFrame();
  }, tick);
}

wctx.onmessage = (e: MessageEvent<WorkerCommand>) => {
  const m = e.data;
  switch (m.type) {
    case 'init':
      grid = m.grid;
      cfg = m.cfg;
      sim = new Sim(grid, cfg);
      framePool.length = 0;
      frameReady = true;
      running = true;
      start();
      postFrame();
      break;
    case 'p0':
      if (cfg) cfg.P0 = m.value; // live throttle: Sim reads cfg each step
      break;
    case 'running':
      running = m.value;
      break;
    case 'field':
      field = m.value;
      postFrame(); // redraw immediately even while paused
      break;
    case 'speed':
      speed = m.value;
      if (sim) start();
      break;
    case 'frame-ready':
      if (m.recycle) framePool.push(m.recycle);
      frameReady = true;
      break;
    case 'reset':
      if (grid && cfg) { sim = new Sim(grid, cfg); postFrame(); }
      break;
  }
};
