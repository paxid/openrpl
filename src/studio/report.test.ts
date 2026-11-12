import { describe, expect, it } from 'vitest';
import { DEFAULT_CASE, resolveCase } from './case';
import { escapeHtml, lineChartSvg, reportHtml } from './report';

describe('report', () => {
  it('escapes markup in user text', () => {
    expect(escapeHtml(`<b>"x" & 'y'</b>`)).toBe('&lt;b&gt;&quot;x&quot; &amp; &#39;y&#39;&lt;/b&gt;');
  });

  it('draws a chart path per finite series and skips empty ones', () => {
    const svg = lineChartSvg([
      { label: 'a', color: '#f00', x: [0, 1, 2], y: [0, 1, 4] },
      { label: 'b', color: '#00f', x: [], y: [] },
    ], { xLabel: 'z', yLabel: 'M' });
    expect(svg.startsWith('<svg')).toBe(true);
    expect((svg.match(/<path /g) ?? []).length).toBe(1);
    expect(svg).toContain('z');
  });

  it('documents the case even before a 2D solution exists', () => {
    const c = { ...DEFAULT_CASE, name: 'Test <engine>' };
    const r = resolveCase(c);
    const html = reportHtml({
      c, resolved: r, frame: null, meta: null, stats: null, convergence: 'Not run',
      image: null, fieldLabel: 'Mach number', generated: new Date('2026-11-12T10:00:00Z'),
    });
    expect(html).toContain('Test &lt;engine&gt;');
    expect(html).not.toContain('Test <engine>');
    expect(html).toContain('No 2D solution');
    expect(html).toContain('LOX / RP-1');
    // quasi-1D thrust appears in kN
    expect(html).toContain(`${(r.oneD!.thrust / 1000).toFixed(2)} kN`);
    expect(html).toContain('<svg');
  });
});
