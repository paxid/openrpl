import { buildMesh, type Mesh } from '../../physics2d/mesh';
import { engineIntegrals } from '../../physics2d/analysis';
import type { FlowState } from '../../physics2d/fields';
import { MIN_AMBIENT_P } from '../../physics2d/euler2d';
import { meshSpecOf, resolveCase, simConfigOf, solveHash, type ResolvedCase } from '../case';
import { Runtime } from '../runtime';
import { verification } from '../verification';
import { plateaued, type MonitorSample, type StudyCase, type StudyRow, type StudySpec } from './study';

export type JobStatus = 'queued' | 'running' | 'done' | 'error' | 'stopped';

export interface StudyJob {
  sc: StudyCase;
  status: JobStatus;
  steps: number;
  thrust: number;
  samples: MonitorSample[];
  error?: string;
  resolved?: ResolvedCase;
  mesh?: Mesh;
  /** final (copied) state once done */
  state?: FlowState;
  row?: StudyRow;
  startedAt?: number;
  wallSeconds: number;
}

const PLATEAU_WINDOW = 1500;
const PLATEAU_MIN = 3000;

/**
 * Runs study cases through independent solver workers, `spec.workers` at a
 * time. A case stops when its residual converges, when exit thrust and mass
 * flow plateau, or at the iteration cap.
 */
export class StudyRunner {
  jobs: StudyJob[] = [];
  spec: StudySpec | null = null;
  private runtimes = new Map<number, Runtime>();
  private onChange: () => void;
  private generation = 0;

  constructor(onChange: () => void) {
    this.onChange = onChange;
  }

  get active(): boolean {
    return this.jobs.some((j) => j.status === 'queued' || j.status === 'running');
  }

  start(cases: StudyCase[], spec: StudySpec): void {
    this.stop();
    this.generation++;
    this.spec = spec;
    this.jobs = cases.map((sc) => ({ sc, status: 'queued', steps: 0, thrust: NaN, samples: [], wallSeconds: 0 }));
    this.onChange();
    this.pump();
  }

  /** Halts every running case; finished cases keep their results. */
  stop(): void {
    for (const [idx, rt] of this.runtimes) {
      rt.dispose();
      const job = this.jobs[idx];
      if (job && (job.status === 'running' || job.status === 'queued')) job.status = 'stopped';
    }
    this.runtimes.clear();
    for (const j of this.jobs) if (j.status === 'queued') j.status = 'stopped';
    this.onChange();
  }

  dispose(): void {
    this.stop();
    this.jobs = [];
  }

  /** Current flow of a running case (a view onto the live buffers: render it right away, don't keep it). */
  liveState(job: StudyJob): FlowState | null {
    if (job.state) return job.state;
    const rt = this.runtimes.get(job.sc.index);
    const f = rt?.latest;
    if (!rt?.meta || !f || !job.mesh) return null;
    const cfg = rt.meta.cfg;
    return {
      mesh: job.mesh, rho: f.rho, mu: f.mu, mv: f.mv, E: f.E, gamma: cfg.gamma, R: cfg.R,
      Pa: rt.meta.ambient, Ta: cfg.Ta, P0: cfg.P0, T0: cfg.T0, t: f.t, steps: f.steps,
    };
  }

  private pump(): void {
    const spec = this.spec;
    if (!spec) return;
    const limit = Math.max(1, spec.workers);
    let running = this.jobs.filter((j) => j.status === 'running').length;
    for (const job of this.jobs) {
      if (running >= limit) break;
      if (job.status !== 'queued') continue;
      this.launch(job, spec);
      if ((job.status as JobStatus) === 'running') running++;
    }
    this.onChange();
  }

  private launch(job: StudyJob, spec: StudySpec): void {
    const c = job.sc.c;
    const resolved = resolveCase(c);
    job.resolved = resolved;
    if (!resolved.geometry.ok) {
      job.status = 'error';
      job.error = resolved.geometry.error;
      return;
    }
    const mesh = buildMesh(resolved.geometry.profile, meshSpecOf(c));
    job.mesh = mesh;
    job.status = 'running';
    job.startedAt = performance.now();
    const gen = this.generation;
    const rt = new Runtime();
    this.runtimes.set(job.sc.index, rt);
    rt.subscribe((kind) => {
      if (gen !== this.generation || job.status !== 'running') return;
      if (kind === 'frame') {
        const st = this.liveState(job);
        if (!st || st.steps === job.steps) return;
        job.steps = st.steps;
        const ex = engineIntegrals(st);
        if (ex) {
          job.thrust = ex.thrust;
          job.samples.push({ steps: st.steps, thrust: ex.thrust, mdot: ex.mdot });
          if (plateaued(job.samples, PLATEAU_WINDOW, spec.tol, PLATEAU_MIN)) this.finish(job, rt, 'plateau');
        }
        job.wallSeconds = (performance.now() - (job.startedAt ?? 0)) / 1000;
        this.onChange();
      } else if (rt.meta?.status === 'done') {
        this.finish(job, rt, rt.meta.doneReason === 'converged' ? 'converged' : 'max-iters');
      } else if (rt.meta?.status === 'error') {
        job.status = 'error';
        job.error = rt.meta.error ?? 'solver error';
        this.release(job);
      }
    });
    const cfg = simConfigOf(c);
    rt.start(mesh, cfg, {
      cfl: c.solver.cfl, maxIters: spec.maxIters, endTime: Infinity, tolOrders: Math.max(4, c.solver.tolOrders), backend: c.solver.backend,
    }, solveHash(c), true);
    rt.setSpeed(4);
  }

  private finish(job: StudyJob, rt: Runtime, stop: StudyRow['stop']): void {
    const f = rt.latest;
    const meta = rt.meta;
    if (!f || !meta || !job.mesh || !job.resolved) {
      job.status = 'error';
      job.error = 'no solution frame';
      this.release(job);
      return;
    }
    const cfg = meta.cfg;
    const state: FlowState = {
      mesh: job.mesh,
      rho: Float32Array.from(f.rho), mu: Float32Array.from(f.mu), mv: Float32Array.from(f.mv), E: Float32Array.from(f.E),
      gamma: cfg.gamma, R: cfg.R, Pa: Math.max(meta.ambient, MIN_AMBIENT_P), Ta: cfg.Ta, P0: cfg.P0, T0: cfg.T0,
      t: f.t, steps: f.steps,
    };
    job.state = state;
    job.steps = f.steps;
    job.wallSeconds = (performance.now() - (job.startedAt ?? 0)) / 1000;
    const c = job.sc.c;
    const v = verification(state, job.resolved);
    const oneD = job.resolved.oneD;
    const sep = job.resolved.separation;
    job.thrust = v.thrust;
    job.row = {
      value: job.sc.value, label: job.sc.label,
      thrust2D: v.thrust, isp2D: v.isp, mdotThroat: v.mdotThroat, mdotExit: v.mdotExit, exitM2D: v.exitM,
      thrust1D: oneD?.thrust ?? NaN, isp1D: oneD?.isp ?? NaN, mdot1D: oneD?.mdot ?? NaN, exitM1D: oneD?.Me ?? NaN,
      regime1D: oneD?.regime ?? '—',
      sep1D: !!(sep && (sep.schmucker.separates || sep.summerfield.separates)),
      sep2D: !!(v.sep2D && (v.sep2D.schmucker.separates || v.sep2D.summerfield.separates)),
      sepAreaRatio: c.solver.separation ? v.separated?.areaRatio ?? null : null,
      iters: f.steps, stop, wallSeconds: job.wallSeconds,
    };
    job.status = 'done';
    this.release(job);
  }

  private release(job: StudyJob): void {
    const rt = this.runtimes.get(job.sc.index);
    rt?.dispose();
    this.runtimes.delete(job.sc.index);
    this.pump();
  }
}
