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

const PRESSURE: [number, number, number, number][] = [
  [0.00, 28, 61, 112],
  [0.12, 14, 29, 58],
  [0.22, 6, 10, 22],
  [0.45, 92, 35, 54],
  [0.68, 205, 78, 38],
  [0.84, 255, 160, 46],
  [1.00, 255, 239, 190],
];

/** Pressure palette with ambient mapped to neutral navy at t=0.22. */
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
