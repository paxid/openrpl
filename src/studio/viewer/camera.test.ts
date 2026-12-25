import { describe, expect, it } from 'vitest';
import { buildMesh } from '../../physics2d/mesh';
import { DEFAULT_CASE, meshSpecOf, resolveCase } from '../case';
import { clampView, fitView } from './camera';

const r = resolveCase(DEFAULT_CASE);
if (!r.geometry.ok) throw new Error('default case must build');
const m = buildMesh(r.geometry.profile, meshSpecOf(DEFAULT_CASE));
const zEnd = m.zf[m.nx], rTop = m.RN[m.RN.length - 1];

describe('camera limits', () => {
  const views = [
    fitView('nozzle', m), fitView('plume', m), fitView('area', m),
    { z0: -100, span: 1, rc: 50 }, { z0: 100, span: 2, rc: -50 }, { z0: 0, span: 0, rc: 0 },
  ];
  it.each([[1600, 900], [800, 200], [360, 640]])('shows only simulated flow in a %i×%i window', (W, H) => {
    for (const v of views) {
      const c = clampView(v, m, W, H);
      const half = (c.span * H) / W / 2;
      expect(c.span).toBeGreaterThan(0);
      expect(c.z0).toBeGreaterThanOrEqual(m.zf[0] - 1e-9);
      expect(c.z0 + c.span).toBeLessThanOrEqual(zEnd + 1e-9);
      expect(Math.abs(c.rc) + half).toBeLessThanOrEqual(rTop + 1e-9);
    }
  });

  it('keeps the axis in the window however far it is dragged sideways', () => {
    const c = clampView({ ...fitView('plume', m), rc: 99 }, m, 1600, 900);
    expect(c.rc).toBeGreaterThan(0);
    expect(c.rc).toBeLessThan(0.7 * (c.span * 900) / 1600 / 2);
  });

  it('leaves a view alone when it is already inside', () => {
    const v = { z0: m.zf[0] + 0.5, span: 0.4, rc: 0.1 };
    expect(clampView(v, m, 1600, 900)).toEqual(v);
  });

  it('opens on the nozzle, with firing area to spare past the window', () => {
    const c = clampView(fitView('plume', m), m, 1600, 900);
    expect(c.z0).toBe(m.zf[0]);
    expect(c.z0 + c.span).toBeLessThan(0.7 * zEnd);
  });
});
