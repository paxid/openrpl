import { CpuBackend, type SolverBackend } from './backend';
import type { SimConfig } from './euler2d';
import type { Mesh } from './mesh';

// Dedicated worker: page-visibility timer throttling does not apply here, so
// the solver keeps running at full rate in background tabs and the UI thread
// never blocks on CFD steps.

export type BackendChoice = 'auto' | 'gpu' | 'cpu';
export type Speed = 1 | 2 | 4;
export type DoneReason = 'converged' | 'max-iters' | 'end-time';

export type WorkerCommand =
  | {
    type: 'init'; runId: number; mesh: Mesh; cfg: SimConfig;
    cfl: number; maxIters: number; endTime: number; tolOrders: number; backend: BackendChoice; autoRun: boolean;
  }
  | { type: 'limits'; maxIters: number; endTime: number }
  | { type: 'running'; value: boolean }
  | { type: 'step'; n: number }
  | { type: 'p0'; value: number }
  | { type: 'speed'; value: Speed }
  | { type: 'frame-ready'; recycle?: ArrayBuffer[] };

export interface FrameEvent {
  type: 'frame';
  runId: number;
  t: number;
  steps: number;
  residual: number;
  residualHistory: number[];
  residualStride: number;
  stepsPerSec: number;
  simRate: number;          // simulated seconds per wall second
  buffers: ArrayBuffer[];   // rho, mu, mv, E (Float32)
}

export type WorkerEvent =
  | { type: 'ready'; runId: number; backend: 'cpu' | 'gpu'; fallbackReason?: string; ambient: number; selfCheck?: number }
  | FrameEvent
  | { type: 'done'; runId: number; reason: DoneReason }
  | { type: 'error'; runId: number; message: string };

const ctx = globalThis as unknown as {
  onmessage: ((e: MessageEvent<WorkerCommand>) => void) | null;
  postMessage(msg: WorkerEvent, transfer?: Transferable[]): void;
};

// Speed trades frame rate for compute duty cycle.
const SPEEDS: Record<Speed, { budget: number; tick: number }> = {
  1: { budget: 14, tick: 33 },
  2: { budget: 34, tick: 50 },
  4: { budget: 72, tick: 90 },
};

let backend: SolverBackend | null = null;
let runId = 0;
let n = 0;
let running = false;
let speed: Speed = 1;
let cfl = 0.45;
let maxIters = Infinity;
let endTime = Infinity;
let tolOrders = 3;
let steady = false;
let frameReady = true;
let busy = false;
let timer: ReturnType<typeof setInterval> | null = null;
const pool: ArrayBuffer[][] = [];
const rate = { steps: 0, t: 0, wall: performance.now(), sps: 0, simRate: 0 };

async function postFrame(): Promise<void> {
  if (!backend || !frameReady) return;
  const bufs = pool.pop() ?? [0, 1, 2, 3].map(() => new ArrayBuffer(n * 4));
  const [r, mu, mv, E] = bufs.map((b) => new Float32Array(b));
  await backend.readState(r, mu, mv, E);
  frameReady = false;
  ctx.postMessage({
    type: 'frame', runId,
    t: backend.t, steps: backend.steps,
    residual: backend.residualNormalized,
    residualHistory: backend.residualHistory.slice(),
    residualStride: backend.residualStride,
    stepsPerSec: rate.sps, simRate: rate.simRate,
    buffers: bufs,
  }, bufs);
}

function updateRate(): void {
  if (!backend) return;
  const now = performance.now();
  const dt = (now - rate.wall) / 1000;
  if (dt >= 0.5) {
    rate.sps = (backend.steps - rate.steps) / dt;
    rate.simRate = (backend.t - rate.t) / dt;
    rate.steps = backend.steps; rate.t = backend.t; rate.wall = now;
  }
}

async function tick(): Promise<void> {
  if (!backend || busy) return;
  busy = true;
  const id = runId;
  try {
    if (running) {
      const left = maxIters - backend.steps;
      await backend.advance(SPEEDS[speed].budget, cfl, Math.max(0, left));
      updateRate();
      if (steady && backend.steps > 50 && backend.residualNormalized <= Math.pow(10, -tolOrders)) {
        running = false;
        await postFrame();
        ctx.postMessage({ type: 'done', runId, reason: 'converged' });
      } else if (backend.steps >= maxIters) {
        running = false;
        await postFrame();
        ctx.postMessage({ type: 'done', runId, reason: 'max-iters' });
      } else if (backend.t >= endTime) {
        running = false;
        await postFrame();
        ctx.postMessage({ type: 'done', runId, reason: 'end-time' });
      }
    }
    await postFrame();
  } catch (err) {
    // A restart disposes the old backend mid-step; its aborted GPU read is not an error of the new run.
    if (id !== runId) return;
    running = false;
    ctx.postMessage({ type: 'error', runId, message: String(err) });
  } finally {
    busy = false;
  }
}

function restartTimer(): void {
  if (timer !== null) clearInterval(timer);
  timer = setInterval(() => { void tick(); }, SPEEDS[speed].tick);
}

async function createBackend(
  mesh: Mesh, cfg: SimConfig, choice: BackendChoice,
): Promise<{ backend: SolverBackend; fallbackReason?: string }> {
  if (choice !== 'cpu') {
    try {
      const { GpuBackend } = await import('./gpu/gpuBackend');
      const gpu = await GpuBackend.create(mesh, cfg);
      if (gpu.backend) return { backend: gpu.backend };
      if (choice === 'gpu') return { backend: new CpuBackend(mesh, cfg), fallbackReason: gpu.reason };
      return { backend: new CpuBackend(mesh, cfg), fallbackReason: gpu.reason };
    } catch (err) {
      return { backend: new CpuBackend(mesh, cfg), fallbackReason: `WebGPU path failed: ${String(err)}` };
    }
  }
  return { backend: new CpuBackend(mesh, cfg) };
}

ctx.onmessage = (e: MessageEvent<WorkerCommand>) => {
  const m = e.data;
  switch (m.type) {
    case 'init': {
      backend?.dispose();
      backend = null;
      runId = m.runId;
      n = m.mesh.nx * m.mesh.ny;
      cfl = m.cfl; maxIters = m.maxIters; endTime = m.endTime; tolOrders = m.tolOrders;
      steady = m.cfg.mode === 'steady';
      pool.length = 0;
      frameReady = true;
      running = false;
      const id = m.runId;
      void createBackend(m.mesh, m.cfg, m.backend).then(({ backend: b, fallbackReason }) => {
        if (id !== runId) { b.dispose(); return; }
        backend = b;
        rate.steps = 0; rate.t = 0; rate.wall = performance.now(); rate.sps = 0; rate.simRate = 0;
        ctx.postMessage({ type: 'ready', runId, backend: b.kind, fallbackReason, ambient: b.ambientPressure, selfCheck: b.selfCheckError });
        running = m.autoRun;
        restartTimer();
        void postFrame();
      });
      break;
    }
    case 'running':
      running = m.value;
      break;
    case 'limits':
      maxIters = m.maxIters;
      endTime = m.endTime;
      break;
    case 'step':
      if (backend && !busy) {
        busy = true;
        void Promise.resolve(backend.advance(1e9, cfl, m.n)).then(async () => {
          busy = false;
          frameReady = true;
          await postFrame();
        });
      }
      break;
    case 'p0':
      backend?.setP0(m.value);
      break;
    case 'speed':
      speed = m.value;
      if (backend) restartTimer();
      break;
    case 'frame-ready':
      if (m.recycle && m.recycle.length === 4 && m.recycle[0].byteLength === n * 4) pool.push(m.recycle);
      frameReady = true;
      break;
  }
};
