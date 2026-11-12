/** 1976 US Standard Atmosphere, 0–47 km (geopotential ≈ geometric here). Clamped above 47 km. */
export function isaAtmosphere(h: number): { p: number; T: number } {
  const z = Math.max(0, Math.min(47000, h));
  if (z <= 11000) {
    const T = 288.15 - 0.0065 * z;
    return { p: 101325 * Math.pow(T / 288.15, 5.255877), T };
  }
  if (z <= 20000) return { p: 22632.06 * Math.exp(-(z - 11000) / 6341.62), T: 216.65 };
  if (z <= 32000) {
    const T = 216.65 + 0.001 * (z - 20000);
    return { p: 5474.889 * Math.pow(T / 216.65, -34.16319), T };
  }
  const T = 228.65 + 0.0028 * (z - 32000);
  return { p: 868.0187 * Math.pow(T / 228.65, -12.20114), T };
}
