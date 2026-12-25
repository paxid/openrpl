import type { Mesh } from '../../physics2d/mesh';
import type { View } from './fieldRenderer';

/** Smallest window, as a fraction of the widest. */
const MAX_ZOOM = 400;

/** Radius of the nozzle wall at the exit. */
const wallRadius = (m: Mesh) => m.RN[(m.exitColumn ?? 0) * (m.ny + 1) + (m.nozzleRows ?? m.ny)];

/**
 * Nearest view that shows only simulated flow: the window never leaves the
 * firing area, so its left edge stops at the injector face and no border is
 * ever in sight. Sideways it follows the engine axis.
 */
export function clampView(v: View, m: Mesh, W: number, H: number): View {
  const z0 = m.zf[0], zEnd = m.zf[m.nx];
  const rTop = m.RN[m.nx * (m.ny + 1) + m.ny];
  const widest = Math.min(zEnd - z0, (2 * rTop * W) / H);
  const span = Math.min(widest, Math.max(widest / MAX_ZOOM, v.span));
  const half = (span * H) / W / 2;
  // sideways the axis stays in the window, unless zoomed in on the wall or plume edge
  const rFree = Math.min(Math.max(0, rTop - half), Math.max(0.6 * half, 3 * wallRadius(m)));
  return {
    span,
    z0: Math.min(zEnd - span, Math.max(z0, v.z0)),
    rc: Math.min(rFree, Math.max(-rFree, v.rc)),
  };
}

export type FitTarget = 'plume' | 'nozzle' | 'area';

/** Window widths in engine lengths (injector to exit). */
const FIT_SPANS: Record<FitTarget, number> = { nozzle: 1.3, plume: 5, area: Number.MAX_VALUE };

/** Named framings, starting at the injector and centred on the axis. Clamp before drawing. */
export function fitView(t: FitTarget, m: Mesh): View {
  const L = m.zf[m.exitColumn ?? m.nx] - m.zf[0];
  return { z0: m.zf[0], span: Math.min(Number.MAX_VALUE, FIT_SPANS[t] * L), rc: 0 };
}
