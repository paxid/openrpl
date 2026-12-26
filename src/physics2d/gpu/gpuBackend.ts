import type { SolverBackend } from '../backend';
import { Sim, MIN_AMBIENT_P, wallTrack, type SimConfig, type WallTrack } from '../euler2d';
import type { Mesh } from '../mesh';
import { KERNELS, RED_GROUPS, WG, type KernelName } from './kernels';

// WebGPU usage flags (numeric so this module also loads where the globals are absent).
const STORAGE = 0x80, UNIFORM = 0x40, COPY_SRC = 0x04, COPY_DST = 0x08, MAP_READ = 0x01;
const MAP_MODE_READ = 0x01;

/** Residual/dt ring length: one entry per step, read back once per batch. */
const RING = 4096;
const MAX_BATCH = 1024;
/** Self-check: GPU and CPU must agree to this scaled max error after SELF_CHECK_STEPS. */
const SELF_CHECK_STEPS = 20;
const SELF_CHECK_TOL = 1e-3;

const LIMITER_ID = { minmod: 0, vanleer: 1, mc: 2, superbee: 3 } as const;

/**
 * WebGPU solver path. The same scheme as the CPU reference (`Sim`), with the
 * whole batch of steps encoded into one compute pass. Time and the residual
 * history are accumulated on the CPU in double precision from a per-step
 * (residual², dt) ring that is read back once per batch.
 */
export class WebGpuBackend implements SolverBackend {
  readonly kind = 'gpu' as const;
  t = 0;
  steps = 0;
  residual = 0;
  residualRef = 0;
  readonly residualHistory: number[] = [];
  residualStride = 1;
  readonly ambientPressure: number;
  /** Scaled max difference from the CPU solver measured at startup. */
  selfCheckError = NaN;

  private readonly device: GPUDevice;
  private readonly mesh: Mesh;
  private cfg: SimConfig;
  private readonly n: number;
  private readonly fluidCount: number;
  private readonly nIn: number;
  private readonly wall: WallTrack | null;
  private readonly bufs: Record<string, GPUBuffer> = {};
  private readonly pipes = {} as Record<KernelName, GPUComputePipeline>;
  private readonly groups: Record<string, GPUBindGroup> = {};
  private readonly params = new ArrayBuffer(96);
  private initial: Float32Array<ArrayBuffer>;
  private cfl = 0.45;
  private batch = 8;
  private lost: string | null = null;
  private disposed = false;

  private constructor(device: GPUDevice, mesh: Mesh, cfg: SimConfig, initial: Float32Array<ArrayBuffer>) {
    this.device = device;
    this.mesh = mesh;
    this.cfg = { ...cfg };
    this.n = mesh.nx * mesh.ny;
    this.initial = initial;
    this.ambientPressure = Math.max(cfg.Pa, MIN_AMBIENT_P);
    let fluid = 0;
    for (let k = 0; k < this.n; k++) if (!mesh.solid[k] && !mesh.inflow[k]) fluid++;
    this.fluidCount = Math.max(1, fluid);
    this.wall = wallTrack(mesh);
    this.nIn = this.buildBuffers();
    this.buildPipelines();
    this.writeParams();
    void device.lost.then((info) => { this.lost = info.message || 'device lost'; });
  }

  /** Builds the backend and cross-checks it against the CPU solver; null with a reason when unusable. */
  static async create(mesh: Mesh, cfg: SimConfig): Promise<{ backend: SolverBackend | null; reason?: string }> {
    const gpu = (globalThis.navigator as Navigator | undefined)?.gpu;
    if (!gpu) return { backend: null, reason: 'WebGPU is not available in this browser; using the CPU solver.' };
    if (cfg.viscous) return { backend: null, reason: 'The viscous model runs on the CPU solver only.' };
    const adapter = await gpu.requestAdapter({ powerPreference: 'high-performance' });
    if (!adapter) return { backend: null, reason: 'No WebGPU adapter; using the CPU solver.' };
    const device = await adapter.requestDevice();
    // The check runs an impulsive start: the blast exercises every kernel within a few steps.
    const checkCfg: SimConfig = { ...cfg, startRamp: 0 };
    const ref = new Sim(mesh, checkCfg);
    const n = mesh.nx * mesh.ny;
    let be: WebGpuBackend;
    device.pushErrorScope('validation');
    try {
      be = new WebGpuBackend(device, mesh, checkCfg, packState(ref));
    } catch (e) {
      await device.popErrorScope();
      device.destroy();
      return { backend: null, reason: `WebGPU setup failed: ${String(e)}` };
    }
    const setupErr = await device.popErrorScope();
    if (setupErr) { be.dispose(); return { backend: null, reason: `WebGPU setup failed: ${setupErr.message}` }; }

    // Cross-check against the CPU reference before trusting the GPU path.
    const cfl = 0.45;
    ref.step(SELF_CHECK_STEPS, cfl);
    device.pushErrorScope('validation');
    await be.advance(1e9, cfl, SELF_CHECK_STEPS);
    const runErr = await device.popErrorScope();
    if (runErr) { be.dispose(); return { backend: null, reason: `WebGPU kernels failed validation: ${runErr.message}` }; }
    const g = { rho: new Float32Array(n), mu: new Float32Array(n), mv: new Float32Array(n), E: new Float32Array(n) };
    await be.readState(g.rho, g.mu, g.mv, g.E);
    const worst = scaledError(g, ref, mesh.solid, checkCfg);
    if (!(worst < SELF_CHECK_TOL)) {
      be.dispose();
      return { backend: null, reason: `WebGPU result differs from the CPU reference (${worst.toExponential(1)}); using the CPU solver.` };
    }
    be.selfCheckError = worst;
    be.restart(cfg, packState(new Sim(mesh, cfg)));
    return { backend: be };
  }

  // ---- setup ------------------------------------------------------------------

  private buffer(name: string, size: number, usage: number, data?: ArrayBufferView<ArrayBuffer>): GPUBuffer {
    const b = this.device.createBuffer({ size: Math.max(16, Math.ceil(size / 16) * 16), usage, label: name });
    if (data) this.device.queue.writeBuffer(b, 0, data.buffer, data.byteOffset, data.byteLength);
    this.bufs[name] = b;
    return b;
  }

  private buildBuffers(): number {
    const m = this.mesh, { nx, ny } = m, n = this.n;
    const v4 = n * 16;
    const S = STORAGE | COPY_DST | COPY_SRC;
    this.buffer('U', v4, S, this.initial);
    this.buffer('U0', v4, S);
    this.buffer('W', v4, S);
    this.buffer('sz', v4, S);
    this.buffer('sr', v4, S);
    this.buffer('dU', v4, S);
    this.buffer('dtl', n * 4, S);
    this.buffer('part', RED_GROUPS * 4, S);
    this.buffer('G', 16, S);
    this.buffer('ring', RING * 8, S);
    this.buffer('front', 16, S, new Float32Array([this.wall?.exit ?? 0, 0, 0, 0]));
    this.buffer('Fax', (nx + 1) * ny * 16, S);
    this.buffer('Frd', nx * (ny + 1) * 16, S);

    const cellA = new Float32Array(4 * n), area = new Float32Array(n), flags = new Uint32Array(n);
    for (let k = 0; k < n; k++) {
      cellA[4 * k] = m.vol[k] > 0 ? 1 / m.vol[k] : 0;
      cellA[4 * k + 1] = m.hr[k] > 0 ? 1 / m.hr[k] : 0;
      cellA[4 * k + 2] = m.rc[k];
      cellA[4 * k + 3] = m.hr[k];
      area[k] = m.area[k];
      flags[k] = (m.solid[k] ? 1 : 0) | (m.inflow[k] ? 2 : 0);
    }
    const colG = new Float32Array(4 * nx);
    for (let i = 0; i < nx; i++) {
      colG[4 * i] = 1 / m.dz[i];
      colG[4 * i + 1] = m.dz[i];
      colG[4 * i + 2] = i > 0 ? m.zc[i] - m.zc[i - 1] : m.dz[i];
      colG[4 * i + 3] = i < nx - 1 ? m.zc[i + 1] - m.zc[i] : m.dz[i];
    }
    const rdG = new Float32Array(4 * nx * (ny + 1));
    for (let f = 0; f < nx * (ny + 1); f++) {
      rdG[4 * f] = m.rdA[f]; rdG[4 * f + 1] = m.rdNz[f]; rdG[4 * f + 2] = m.rdNr[f];
    }
    // reservoir cells and their donors (first fluid cell in the row), as in Sim
    const inl: number[] = [];
    for (let j = 0; j < ny; j++) {
      let donor = 0xffffffff;
      for (let i = 0; i < nx; i++) {
        const k = j * nx + i;
        if (!m.solid[k] && !m.inflow[k]) { donor = k; break; }
      }
      for (let i = 0; i < nx; i++) {
        const k = j * nx + i;
        if (m.inflow[k]) inl.push(k, donor);
      }
    }
    const R = STORAGE | COPY_DST;
    this.buffer('cellA', cellA.byteLength, R, cellA);
    this.buffer('area', area.byteLength, R, area);
    this.buffer('flags', flags.byteLength, R, flags);
    this.buffer('colG', colG.byteLength, R, colG);
    this.buffer('rdG', rdG.byteLength, R, rdG);
    this.buffer('axA', m.axA.length * 4, R, Float32Array.from(m.axA));
    this.buffer('inl', Math.max(2, inl.length) * 4, R, Uint32Array.from(inl.length ? inl : [0, 0]));
    this.buffer('P', 96, UNIFORM | COPY_DST);
    const stages: [string, number, number][] = [['S1', 0, 1], ['S2', 0.5, 0.5], ['S3a', 0.75, 0.25], ['S3b', 1 / 3, 2 / 3]];
    for (const [name, a, b] of stages) this.buffer(name, 16, UNIFORM | COPY_DST, new Float32Array([a, b, 0, 0]));
    this.buffer('ringRead', RING * 8, MAP_READ | COPY_DST);
    this.buffer('stateRead', v4, MAP_READ | COPY_DST);
    return inl.length / 2;
  }

  private get stalls(): boolean { return !!this.cfg.separation && this.wall !== null; }

  private writeParams(): void {
    const c = this.cfg, p = this.params;
    const u = new Uint32Array(p), f = new Float32Array(p);
    const paEff = this.ambientPressure;
    const steady = c.mode === 'steady';
    u[0] = this.mesh.nx; u[1] = this.mesh.ny; u[2] = this.n; u[3] = this.nIn;
    f[4] = c.gamma; f[5] = c.R; f[6] = c.T0; f[7] = c.P0;
    f[8] = paEff; f[9] = paEff / (c.R * c.Ta); f[10] = this.cfl;
    f[11] = !steady && c.startRamp && c.startRamp > 0 ? c.startRamp : 0;
    f[12] = 0.9 * Math.sqrt((2 * c.gamma * c.R * c.T0) / (c.gamma + 1));
    u[13] = c.flux === 'rusanov' ? 1 : 0;
    u[14] = LIMITER_ID[c.limiter ?? 'vanleer'];
    u[15] = (c.order ?? 2) === 1 ? 1 : 2;
    u[16] = c.farField === 'transmissive' ? 1 : 0;
    u[17] = steady ? 1 : 0;
    u[18] = RED_GROUPS;
    u[19] = RING;
    u[20] = this.stalls ? 1 : 0;
    u[21] = this.wall?.row ?? 0; u[22] = this.wall?.throat ?? 0; u[23] = this.wall?.exit ?? 0;
    this.device.queue.writeBuffer(this.bufs.P, 0, p);
  }

  private buildPipelines(): void {
    for (const name of Object.keys(KERNELS) as KernelName[]) {
      const module = this.device.createShaderModule({ code: KERNELS[name], label: name });
      this.pipes[name] = this.device.createComputePipeline({ layout: 'auto', compute: { module, entryPoint: 'main' }, label: name });
    }
    const b = this.bufs;
    const bind = (key: string, pipe: KernelName, res: GPUBuffer[], first = 0) => {
      this.groups[key] = this.device.createBindGroup({
        layout: this.pipes[pipe].getBindGroupLayout(0),
        entries: res.map((buffer, i) => ({ binding: first + i, resource: { buffer } })),
        label: key,
      });
    };
    bind('primInit', 'primInit', [b.P, b.U, b.W, b.U0]);
    bind('prim', 'prim', [b.P, b.U, b.W]);
    bind('stepSize', 'stepSize', [b.P, b.W, b.dtl, b.cellA, b.flags, b.colG]);
    bind('reduceDt1', 'reduceDt1', [b.P, b.dtl, b.flags, b.part]);
    bind('reduceDt2', 'reduceDt2', [b.P, b.part, b.G]);
    bind('slopes', 'slopes', [b.P, b.W, b.sz, b.sr, b.flags, b.cellA, b.colG]);
    bind('fluxAxial', 'fluxAxial', [b.P, b.W, b.sz, b.flags, b.axA, b.Fax]);
    bind('fluxRadial', 'fluxRadial', [b.P, b.W, b.sr, b.flags, b.rdG, b.Frd]);
    bind('gather', 'gather', [b.P, b.Fax, b.Frd, b.W, b.cellA, b.area, b.flags, b.dU]);
    bind('resid1', 'resid1', [b.P, b.dU, b.flags, b.part]);
    bind('resid2', 'resid2', [b.P, b.part, b.G, b.ring]);
    for (const s of ['S1', 'S2', 'S3a', 'S3b']) bind(`combine${s}`, 'combine', [b.P, b.U, b.U0, b.dU, b.dtl, b.G, b[s]]);
    bind('inflow', 'inflow', [b.P, b.U, b.inl, b.G]);
    bind('stall', 'stall', [b.P, b.U, b.dtl, b.G, b.front]);
    bind('finalize', 'finalize', [b.G], 1);
  }

  // ---- stepping ---------------------------------------------------------------

  private run(pass: GPUComputePassEncoder, pipe: KernelName, group: string, count: number): void {
    pass.setPipeline(this.pipes[pipe]);
    pass.setBindGroup(0, this.groups[group]);
    pass.dispatchWorkgroups(Math.max(1, Math.ceil(count / WG)));
  }

  private reduce(pass: GPUComputePassEncoder, p1: KernelName, p2: KernelName): void {
    pass.setPipeline(this.pipes[p1]); pass.setBindGroup(0, this.groups[p1]); pass.dispatchWorkgroups(RED_GROUPS);
    pass.setPipeline(this.pipes[p2]); pass.setBindGroup(0, this.groups[p2]); pass.dispatchWorkgroups(1);
  }

  private rhs(pass: GPUComputePassEncoder): void {
    const { nx, ny } = this.mesh;
    this.run(pass, 'slopes', 'slopes', this.n);
    this.run(pass, 'fluxAxial', 'fluxAxial', (nx + 1) * ny);
    this.run(pass, 'fluxRadial', 'fluxRadial', nx * (ny + 1));
    this.run(pass, 'gather', 'gather', this.n);
  }

  private encodeStep(pass: GPUComputePassEncoder): void {
    const n = this.n;
    // stage 1: U0 = U (after floors), dt = cfl·min(dt_local), U = U0 + dt L(U0)
    this.run(pass, 'primInit', 'primInit', n);
    this.run(pass, 'stepSize', 'stepSize', n);
    this.reduce(pass, 'reduceDt1', 'reduceDt2');
    this.rhs(pass);
    this.reduce(pass, 'resid1', 'resid2');
    this.run(pass, 'combine', 'combineS1', n);
    this.run(pass, 'inflow', 'inflow', this.nIn);
    this.run(pass, 'prim', 'prim', n);
    this.rhs(pass);
    if ((this.cfg.rk ?? 2) === 2) {
      this.run(pass, 'combine', 'combineS2', n);
    } else {
      this.run(pass, 'combine', 'combineS3a', n);
      this.run(pass, 'inflow', 'inflow', this.nIn);
      this.run(pass, 'prim', 'prim', n);
      this.rhs(pass);
      this.run(pass, 'combine', 'combineS3b', n);
    }
    this.run(pass, 'inflow', 'inflow', this.nIn);
    if (this.stalls) this.run(pass, 'stall', 'stall', 1);
    pass.setPipeline(this.pipes.finalize);
    pass.setBindGroup(0, this.groups.finalize);
    pass.dispatchWorkgroups(1);
  }

  /** Same bookkeeping as Sim.recordResidual, fed from the GPU ring. */
  private record(sumSq: number): void {
    const rms = Math.sqrt(sumSq / this.fluidCount);
    this.residual = rms;
    if (this.steps < 50) this.residualRef = Math.max(this.residualRef, rms);
    if (this.steps % this.residualStride === 0) {
      const ref = this.residualRef || rms || 1;
      this.residualHistory.push(Math.log10(Math.max(rms / ref, 1e-16)));
      if (this.residualHistory.length > 4096) {
        for (let i = 0; i < 2048; i++) this.residualHistory[i] = this.residualHistory[2 * i];
        this.residualHistory.length = 2048;
        this.residualStride *= 2;
      }
    }
  }

  get residualNormalized(): number {
    return this.residualRef > 0 ? this.residual / this.residualRef : 1;
  }

  async advance(budgetMs: number, cfl: number, maxSteps: number): Promise<number> {
    if (this.lost) throw new Error(`WebGPU device lost: ${this.lost}`);
    if (this.disposed) return 0;
    if (cfl !== this.cfl) { this.cfl = cfl; this.writeParams(); }
    const t0 = performance.now();
    let done = 0;
    while (done < maxSteps && !this.disposed) {
      const k = Math.min(this.batch, maxSteps - done, MAX_BATCH);
      const tb = performance.now();
      const enc = this.device.createCommandEncoder();
      const pass = enc.beginComputePass();
      for (let s = 0; s < k; s++) this.encodeStep(pass);
      pass.end();
      enc.copyBufferToBuffer(this.bufs.ring, 0, this.bufs.ringRead, 0, RING * 8);
      this.device.queue.submit([enc.finish()]);
      const rb = this.bufs.ringRead;
      await rb.mapAsync(MAP_MODE_READ);
      const ring = new Float32Array(rb.getMappedRange().slice(0));
      rb.unmap();
      for (let s = 0; s < k; s++) {
        const e = (this.steps % RING) * 2;
        this.record(ring[e]);
        this.t += ring[e + 1];
        this.steps++;
      }
      done += k;
      const took = performance.now() - tb;
      if (took < budgetMs * 0.3 && this.batch < MAX_BATCH) this.batch *= 2;
      else if (took > budgetMs && this.batch > 1) this.batch = Math.max(1, this.batch >> 1);
      if (this.lost) throw new Error(`WebGPU device lost: ${this.lost}`);
      if (performance.now() - t0 >= budgetMs) break;
    }
    return done;
  }

  async readState(rho: Float32Array, mu: Float32Array, mv: Float32Array, E: Float32Array): Promise<void> {
    if (this.disposed) return;
    const enc = this.device.createCommandEncoder();
    enc.copyBufferToBuffer(this.bufs.U, 0, this.bufs.stateRead, 0, this.n * 16);
    this.device.queue.submit([enc.finish()]);
    const rb = this.bufs.stateRead;
    await rb.mapAsync(MAP_MODE_READ);
    const q = new Float32Array(rb.getMappedRange());
    for (let k = 0; k < this.n; k++) {
      rho[k] = q[4 * k]; mu[k] = q[4 * k + 1]; mv[k] = q[4 * k + 2]; E[k] = q[4 * k + 3];
    }
    rb.unmap();
  }

  setP0(p0: number): void {
    this.cfg.P0 = p0;
    this.writeParams();
  }

  /** New configuration and initial state on the same mesh (used after the startup self-check). */
  private restart(cfg: SimConfig, initial: Float32Array<ArrayBuffer>): void {
    this.cfg = { ...cfg };
    this.initial = initial;
    this.writeParams();
    const q = this.device.queue;
    q.writeBuffer(this.bufs.U, 0, initial.buffer, initial.byteOffset, initial.byteLength);
    q.writeBuffer(this.bufs.G, 0, new Uint32Array(4));
    q.writeBuffer(this.bufs.front, 0, new Float32Array([this.wall?.exit ?? 0]));
    this.t = 0; this.steps = 0; this.residual = 0; this.residualRef = 0;
    this.residualHistory.length = 0; this.residualStride = 1; this.batch = 8;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.device.destroy();
  }
}

/** Interleaved (ρ, ρu, ρv, E) per cell, as the GPU stores it. */
function packState(sim: Sim): Float32Array<ArrayBuffer> {
  const n = sim.rho.length;
  const out = new Float32Array(4 * n);
  for (let k = 0; k < n; k++) {
    out[4 * k] = sim.rho[k]; out[4 * k + 1] = sim.mu[k]; out[4 * k + 2] = sim.mv[k]; out[4 * k + 3] = sim.E[k];
  }
  return out;
}

/**
 * Largest cell difference, scaled per variable: density by max ρ, momentum by
 * max ρ · c0 (c0 from the chamber temperature), energy by max E. A relative
 * norm is useless here: momentum is round-off-level wherever the gas is at rest.
 */
function scaledError(
  g: { rho: Float32Array; mu: Float32Array; mv: Float32Array; E: Float32Array },
  ref: Sim, solid: Uint8Array, cfg: SimConfig,
): number {
  let rS = 0, eS = 0;
  for (let k = 0; k < solid.length; k++) {
    if (solid[k]) continue;
    rS = Math.max(rS, Math.abs(ref.rho[k]));
    eS = Math.max(eS, Math.abs(ref.E[k]));
  }
  const mS = rS * Math.sqrt(cfg.gamma * cfg.R * cfg.T0);
  let worst = 0;
  for (let k = 0; k < solid.length; k++) {
    if (solid[k]) continue;
    const d = Math.max(
      Math.abs(g.rho[k] - ref.rho[k]) / rS, Math.abs(g.mu[k] - ref.mu[k]) / mS,
      Math.abs(g.mv[k] - ref.mv[k]) / mS, Math.abs(g.E[k] - ref.E[k]) / eS,
    );
    if (!Number.isFinite(d)) return Infinity;
    if (d > worst) worst = d;
  }
  return worst;
}

/** WebGPU solver path. Returns a backend, or the reason it is unavailable. */
export const GpuBackend = {
  create: (mesh: Mesh, cfg: SimConfig) => WebGpuBackend.create(mesh, cfg),
};
