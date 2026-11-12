export interface DxfPolyline { layer: string; points: [number, number][]; closed?: boolean }

function num(v: number): string {
  if (!Number.isFinite(v)) throw new Error(`writeDxf: non-finite coordinate ${v}`);
  if (Math.abs(v) >= 1e21) return String(v);
  const s = v.toFixed(6).replace(/\.?0+$/, '');
  return s === '-0' ? '0' : s;
}

/** R12 layer names: letters, digits, '$', '-', '_' only, max 31 chars. */
function layerName(name: string): string {
  return name.replace(/[^A-Za-z0-9_$-]/g, '_').slice(0, 31) || '0';
}

/** Units are millimetres ($INSUNITS = 4). Coordinates are written as given. */
export function writeDxf(polylines: DxfPolyline[]): string {
  const lines: string[] = [];
  const g = (code: number, value: string | number) => { lines.push(String(code), String(value)); };

  const layers: string[] = [];
  for (const pl of polylines) {
    const name = layerName(pl.layer);
    if (!layers.includes(name)) layers.push(name);
    if (pl.points.length < 2) throw new Error(`writeDxf: polyline on layer '${pl.layer}' needs >= 2 points, got ${pl.points.length}`);
  }

  g(0, 'SECTION'); g(2, 'HEADER');
  g(9, '$ACADVER'); g(1, 'AC1009');
  g(9, '$INSUNITS'); g(70, 4);
  g(0, 'ENDSEC');

  g(0, 'SECTION'); g(2, 'TABLES');
  g(0, 'TABLE'); g(2, 'LTYPE'); g(70, 1);
  g(0, 'LTYPE'); g(2, 'CONTINUOUS'); g(70, 0); g(3, 'Solid line'); g(72, 65); g(73, 0); g(40, '0.0');
  g(0, 'ENDTAB');
  g(0, 'TABLE'); g(2, 'LAYER'); g(70, layers.length);
  for (const name of layers) {
    g(0, 'LAYER'); g(2, name); g(70, 0); g(62, 7); g(6, 'CONTINUOUS');
  }
  g(0, 'ENDTAB');
  g(0, 'ENDSEC');

  g(0, 'SECTION'); g(2, 'ENTITIES');
  for (const pl of polylines) {
    const layer = layerName(pl.layer);
    g(0, 'POLYLINE'); g(8, layer); g(66, 1);
    g(10, '0.0'); g(20, '0.0'); g(30, '0.0');
    g(70, pl.closed ? 1 : 0);
    for (const [px, py] of pl.points) {
      g(0, 'VERTEX'); g(8, layer);
      g(10, num(px)); g(20, num(py)); g(30, '0.0');
    }
    g(0, 'SEQEND'); g(8, layer);
  }
  g(0, 'ENDSEC');
  g(0, 'EOF');
  return lines.join('\n') + '\n';
}
