import { describe, expect, it } from 'vitest';
import { DEFAULT_CASE, resolveCase } from './case';
import { fitNozzle, nozzleOf, parseNozzles, STARTING_SHAPES, withNozzle } from './nozzles';
import { caseWithCustomPoints } from './useCase';

const other = { ...structuredClone(DEFAULT_CASE), operating: { ...DEFAULT_CASE.operating, P0: 3e6 } };

describe('nozzle library', () => {
  it('refits a saved nozzle at its own size, keeping the gas and operating point', () => {
    const sized = { ...DEFAULT_CASE, sizing: { ...DEFAULT_CASE.sizing, mode: 'thrust' as const, thrust: 60000 } };
    const r = resolveCase(sized);
    const [n] = parseNozzles(JSON.stringify([nozzleOf('  Booster   A ', sized, r)]));
    expect(n.name).toBe('Booster A');
    const c = fitNozzle(other, n);
    const f = resolveCase(c);
    expect(f.throatRadius).toBeCloseTo(r.throatRadius, 9);
    expect(f.info!.epsilon).toBeCloseTo(r.info!.epsilon, 6);
    expect(c.operating).toEqual(other.operating);
    expect(c.gas).toEqual(other.gas);
  });

  it('keeps a hand-shaped wall point for point', () => {
    const own = caseWithCustomPoints(DEFAULT_CASE, STARTING_SHAPES[1].make());
    const r = resolveCase(own);
    const [n] = parseNozzles(JSON.stringify([nozzleOf('Mine', own, r)]));
    expect(resolveCase(fitNozzle(other, n)).polyline).toEqual(r.polyline);
  });

  it('replaces by name, whatever the case', () => {
    const r = resolveCase(DEFAULT_CASE);
    const a = nozzleOf('One', DEFAULT_CASE, r), b = nozzleOf('Two', DEFAULT_CASE, r);
    const list = withNozzle(withNozzle([a, b], { ...nozzleOf('one', DEFAULT_CASE, r), throatDiameter: 0.1 }), nozzleOf('Three', DEFAULT_CASE, r));
    expect(list.map((n) => n.name)).toEqual(['one', 'Two', 'Three']);
    expect(list[0]).toMatchObject({ id: a.id, throatDiameter: 0.1 });
  });

  it('drops damaged entries and keeps the rest', () => {
    const good = nozzleOf('Good', DEFAULT_CASE, resolveCase(DEFAULT_CASE));
    const bad = [null, 3, {}, { ...good, name: ' ' }, { ...good, throatDiameter: -1 }, { ...good, geometry: { family: 'custom', customPoints: [{ x: 0, r: 1 }] } }, { ...good, geometry: { family: 'custom', customPoints: 'x' } }];
    expect(parseNozzles(JSON.stringify([...bad, good])).map((n) => n.name)).toEqual(['Good']);
    expect(parseNozzles('{')).toEqual([]);
    expect(parseNozzles(null)).toEqual([]);
  });

  it('offers only starting shapes that solve', () => {
    for (const s of STARTING_SHAPES) expect(resolveCase(caseWithCustomPoints(DEFAULT_CASE, s.make())).oneD, s.label).not.toBeNull();
  });
});
