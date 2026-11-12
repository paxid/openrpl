import { turboRGB, infernoRGB, pressureRGB } from '../ui/colormap';
import type { ColormapId } from '../physics2d/fields';

type RGB = [number, number, number];
type Stop = [number, number, number, number]; // t, r, g, b

function fromStops(stops: Stop[]): (t: number) => RGB {
  return (t: number) => {
    const x = Math.max(0, Math.min(1, t));
    let i = 0;
    while (i < stops.length - 2 && x > stops[i + 1][0]) i++;
    const a = stops[i], b = stops[i + 1];
    const f = (x - a[0]) / (b[0] - a[0] || 1);
    return [
      Math.round(a[1] + (b[1] - a[1]) * f),
      Math.round(a[2] + (b[2] - a[2]) * f),
      Math.round(a[3] + (b[3] - a[3]) * f),
    ];
  };
}

const even = (cols: RGB[]): Stop[] => cols.map((c, i) => [i / (cols.length - 1), c[0], c[1], c[2]]);

// matplotlib anchors (9 samples each)
const MAGMA: RGB[] = [[0, 0, 4], [28, 16, 68], [79, 18, 123], [129, 37, 129], [181, 54, 122],
  [229, 80, 100], [251, 135, 97], [254, 194, 135], [252, 253, 191]];
const VIRIDIS: RGB[] = [[68, 1, 84], [71, 44, 122], [59, 81, 139], [44, 113, 142], [33, 144, 141],
  [39, 173, 129], [92, 200, 99], [170, 220, 50], [253, 231, 37]];
// Moreland cool-warm diverging
const COOLWARM: RGB[] = [[59, 76, 192], [98, 130, 234], [141, 176, 254], [184, 208, 249], [221, 221, 221],
  [245, 196, 173], [244, 154, 123], [222, 96, 77], [180, 4, 38]];

const FNS: Record<ColormapId, (t: number) => RGB> = {
  turbo: turboRGB,
  inferno: infernoRGB,
  magma: fromStops(even(MAGMA)),
  viridis: fromStops(even(VIRIDIS)),
  coolwarm: fromStops(even(COOLWARM)),
  diverging: pressureRGB,
  // X-ray density look: black field, shocks and dense cores in electric blue to white
  shockxray: fromStops([
    [0.0, 2, 3, 10], [0.18, 10, 22, 58], [0.38, 22, 70, 150], [0.58, 40, 140, 230],
    [0.76, 110, 210, 255], [0.9, 200, 240, 255], [1.0, 255, 255, 255],
  ]),
  // numerical schlieren: quiescent gas dark, gradients bright
  schlieren: fromStops([[0, 6, 8, 14], [0.5, 120, 128, 140], [1, 250, 250, 250]]),
};

export const COLORMAPS: { id: ColormapId; label: string }[] = [
  { id: 'turbo', label: 'Turbo' },
  { id: 'inferno', label: 'Inferno' },
  { id: 'magma', label: 'Magma' },
  { id: 'viridis', label: 'Viridis' },
  { id: 'shockxray', label: 'ShockXRay' },
  { id: 'schlieren', label: 'Schlieren' },
  { id: 'coolwarm', label: 'Cool–warm' },
  { id: 'diverging', label: 'Diverging (ambient)' },
];

const cache = new Map<ColormapId, Uint8Array>();

/** 256-entry RGB lookup table. */
export function colormapLUT(id: ColormapId): Uint8Array {
  let lut = cache.get(id);
  if (!lut) {
    lut = new Uint8Array(768);
    const fn = FNS[id];
    for (let i = 0; i < 256; i++) {
      const [r, g, b] = fn(i / 255);
      lut[3 * i] = r; lut[3 * i + 1] = g; lut[3 * i + 2] = b;
    }
    cache.set(id, lut);
  }
  return lut;
}

export function colormapCss(id: ColormapId, t: number): string {
  const [r, g, b] = FNS[id](t);
  return `rgb(${r},${g},${b})`;
}
