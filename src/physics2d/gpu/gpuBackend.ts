import type { SolverBackend } from '../backend';
import type { SimConfig } from '../euler2d';
import type { Mesh } from '../mesh';

/** WebGPU solver path. Returns a backend, or the reason it is unavailable. */
export const GpuBackend = {
  async create(_mesh: Mesh, _cfg: SimConfig): Promise<{ backend: SolverBackend | null; reason?: string }> {
    return { backend: null, reason: 'WebGPU solver path not available in this build' };
  },
};
