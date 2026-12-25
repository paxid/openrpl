const clamp255 = (v: number) => Math.max(0, Math.min(255, Math.round(v)));

/** Turbo colormap as RGB components, t in [0,1]. */
export function turboRGB(t: number): [number, number, number] {
  const x = Math.max(0, Math.min(1, t));
  const r = 34.61 + x * (1172.33 + x * (-10793.56 + x * (33300.12 + x * (-38394.49 + x * 14825.05))));
  const g = 23.31 + x * (557.33 + x * (1225.33 + x * (-3574.96 + x * (1073.77 + x * 707.56))));
  const b = 27.2 + x * (3211.1 + x * (-15327.97 + x * (27814.0 + x * (-22569.18 + x * 6838.66))));
  return [clamp255(r), clamp255(g), clamp255(b)];
}

/** Turbo colormap, t in [0,1]. Returns CSS rgb() string. */
export function turbo(t: number): string {
  const [r, g, b] = turboRGB(t);
  return `rgb(${r},${g},${b})`;
}

// Inferno anchors (matplotlib), linearly interpolated.
const INFERNO: [number, number, number][] = [
  [0, 0, 4], [27, 12, 65], [74, 12, 107], [120, 28, 109], [165, 44, 96],
  [207, 68, 70], [237, 105, 37], [251, 155, 6], [247, 209, 61], [252, 255, 164],
];

/** Inferno colormap as RGB components, t in [0,1]. */
export function infernoRGB(t: number): [number, number, number] {
  const x = Math.max(0, Math.min(1, t)) * (INFERNO.length - 1);
  const i = Math.min(INFERNO.length - 2, Math.floor(x));
  const f = x - i;
  const a = INFERNO[i], b = INFERNO[i + 1];
  return [
    clamp255(a[0] + (b[0] - a[0]) * f),
    clamp255(a[1] + (b[1] - a[1]) * f),
    clamp255(a[2] + (b[2] - a[2]) * f),
  ];
}

/** Inferno colormap, t in [0,1]. Returns CSS rgb() string. */
export function inferno(t: number): string {
  const [r, g, b] = infernoRGB(t);
  return `rgb(${r},${g},${b})`;
}

/** Mach number mapped to the top of the engine-section colour scale. */
export const MACH_SCALE_MAX = 5;

/**
 * Engine-section colour for a position on the 0..MACH_SCALE_MAX scale, t in [0,1].
 * Starts at inferno's violet, not its black, so slow chamber gas still reads
 * against the dark window.
 */
export const sectionColor = (t: number): string => inferno(0.17 + 0.83 * Math.max(0, Math.min(1, t)));

// Diverging pressure palette: rarefaction (blue) <- ambient neutral -> compression
// (amber/cream). Ambient sits at t=0.5 on a calm slate-navy, so quiescent regions
// read as background and shock cells pop as warm/cool bands instead of harsh
// near-black flicker.
const PRESSURE: [number, number, number, number][] = [
  [0.00, 120, 200, 255],
  [0.25, 58, 112, 190],
  [0.42, 42, 55, 92],
  [0.50, 34, 42, 66],
  [0.58, 78, 58, 64],
  [0.75, 178, 92, 44],
  [0.90, 255, 160, 46],
  [1.00, 255, 236, 190],
];

/** Diverging pressure palette; ambient is the neutral center at t=0.5. */
export function pressureRGB(t: number): [number, number, number] {
  const x = Math.max(0, Math.min(1, t));
  let index = 0;
  while (index < PRESSURE.length - 2 && x > PRESSURE[index + 1][0]) index++;
  const a = PRESSURE[index], b = PRESSURE[index + 1];
  const f = (x - a[0]) / (b[0] - a[0]);
  return [
    clamp255(a[1] + (b[1] - a[1]) * f),
    clamp255(a[2] + (b[2] - a[2]) * f),
    clamp255(a[3] + (b[3] - a[3]) * f),
  ];
}
