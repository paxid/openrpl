import type { Mesh } from '../physics2d/mesh';
import type { SimConfig } from '../physics2d/euler2d';
import type { BackendChoice, DoneReason, Speed, WorkerCommand, WorkerEvent } from '../physics2d/sim.worker';

export interface RunSettings {
  cfl: number;
  maxIters: number;
  /** simulated seconds; Infinity = until paused */
  endTime: number;
  tolOrders: number;
  backend: BackendChoice;
}

export interface RunMeta {
  runId: number;
  caseHash: string;
  mesh: Mesh;
  cfg: SimConfig;
  settings: RunSettings;
  backend: 'cpu' | 'gpu' | null;
  fallbackReason?: string;
  /** GPU path: startup agreement with the CPU reference (scaled max difference). */
  selfCheck?: number;
  ambient: number;
  startedAt: Date;
  status: 'starting' | 'running' | 'paused' | 'done' | 'error';
  doneReason?: DoneReason;
  error?: string;
}

export interface LiveFrame {
  runId: number;
  t: number;
  steps: number;
  residual: number;
  residualHistory: number[];
  residualStride: number;
  stepsPerSec: number;
  simRate: number;
  rho: Float32Array; mu: Float32Array; mv: Float32Array; E: Float32Array;
  buffers: ArrayBuffer[];
}

type Listener = (kind: 'meta' | 'frame') => void;

/**
 * Owns the solver worker. Frames arrive as transferred buffers; the previous
 * frame's buffers go back to the worker when a new one lands, so steady-state
 * runs allocate nothing per frame.
 */
export class Runtime {
  meta: RunMeta | null = null;
  latest: LiveFrame | null = null;
  private worker: Worker | null = null;
  private nextId = 1;
  private autoRun = false;
  private listeners = new Set<Listener>();

  subscribe(fn: Listener): () => void {
    this.listeners.add(fn);
    return () => { this.listeners.delete(fn); };
  }

  private emit(kind: 'meta' | 'frame'): void {
    for (const fn of this.listeners) fn(kind);
  }

  private ensureWorker(): Worker {
    if (this.worker) return this.worker;
    const w = new Worker(new URL('../physics2d/sim.worker.ts', import.meta.url), { type: 'module' });
    w.onmessage = (e: MessageEvent<WorkerEvent>) => this.onEvent(e.data);
    w.onerror = (e) => {
      if (this.meta) { this.meta = { ...this.meta, status: 'error', error: e.message }; this.emit('meta'); }
    };
    this.worker = w;
    return w;
  }

  private post(cmd: WorkerCommand, transfer?: Transferable[]): void {
    this.worker?.postMessage(cmd, transfer ?? []);
  }

  start(mesh: Mesh, cfg: SimConfig, settings: RunSettings, caseHash: string, autoRun: boolean): number {
    const runId = this.nextId++;
    this.latest = null;
    this.autoRun = autoRun;
    this.meta = {
      runId, caseHash, mesh, cfg, settings, backend: null, ambient: cfg.Pa,
      startedAt: new Date(), status: 'starting',
    };
    this.ensureWorker();
    this.post({
      type: 'init', runId, mesh, cfg, cfl: settings.cfl, maxIters: settings.maxIters, endTime: settings.endTime,
      tolOrders: settings.tolOrders, backend: settings.backend, autoRun,
    });
    this.emit('meta');
    this.emit('frame');
    return runId;
  }

  setRunning(running: boolean): void {
    if (!this.meta || this.meta.status === 'starting' || this.meta.status === 'error') return;
    this.post({ type: 'running', value: running });
    this.meta = { ...this.meta, status: running ? 'running' : 'paused' };
    this.emit('meta');
  }

  /** Live stopping criteria; a finished run continues if they now allow more. */
  setLimits(maxIters: number, endTime: number): void {
    this.post({ type: 'limits', maxIters, endTime });
    if (this.meta) this.meta = { ...this.meta, settings: { ...this.meta.settings, maxIters, endTime } };
  }

  step(n: number): void {
    if (!this.meta || this.meta.status === 'running') return;
    this.post({ type: 'step', n });
  }

  setP0(p0: number): void {
    this.post({ type: 'p0', value: p0 });
    if (this.meta) this.meta = { ...this.meta, cfg: { ...this.meta.cfg, P0: p0 } };
  }

  setSpeed(s: Speed): void { this.post({ type: 'speed', value: s }); }

  private onEvent(ev: WorkerEvent): void {
    if (!this.meta || ev.runId !== this.meta.runId) {
      // stale run: hand buffers back so the pool stays warm
      if (ev.type === 'frame') this.post({ type: 'frame-ready' });
      return;
    }
    switch (ev.type) {
      case 'ready':
        this.meta = {
          ...this.meta, backend: ev.backend, fallbackReason: ev.fallbackReason, selfCheck: ev.selfCheck, ambient: ev.ambient,
          status: this.autoRun ? 'running' : 'paused',
        };
        this.emit('meta');
        break;
      case 'frame': {
        const prev = this.latest;
        const [rho, mu, mv, E] = ev.buffers.map((b) => new Float32Array(b));
        this.latest = {
          runId: ev.runId, t: ev.t, steps: ev.steps, residual: ev.residual,
          residualHistory: ev.residualHistory, residualStride: ev.residualStride,
          stepsPerSec: ev.stepsPerSec, simRate: ev.simRate,
          rho, mu, mv, E, buffers: ev.buffers,
        };
        if (prev && prev.runId === ev.runId) this.post({ type: 'frame-ready', recycle: prev.buffers }, prev.buffers);
        else this.post({ type: 'frame-ready' });
        this.emit('frame');
        break;
      }
      case 'done':
        this.meta = { ...this.meta, status: 'done', doneReason: ev.reason };
        this.emit('meta');
        break;
      case 'error':
        this.meta = { ...this.meta, status: 'error', error: ev.message };
        this.emit('meta');
        break;
    }
  }

  dispose(): void {
    this.worker?.terminate();
    this.worker = null;
    this.listeners.clear();
  }
}
