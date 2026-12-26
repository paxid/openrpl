/**
 * WGSL compute kernels for the WebGPU solver path: a line-by-line port of the
 * CPU reference in ../euler2d.ts (same mesh, same scheme, same boundary
 * conditions), in f32.
 *
 * Fluxes are computed per face into face buffers and then gathered per cell,
 * so no float atomics are needed. Each kernel is its own module declaring only
 * the bindings it uses, which keeps 'auto' pipeline layouts unambiguous.
 */

import { STALL_RATE, STALL_TRACK } from '../euler2d';

export const WG = 128;          // cell / face kernels
export const RED_WG = 256;      // reductions
export const RED_GROUPS = 256;  // partial results per reduction

// Must match the Float32/Uint32 packing in gpuBackend.ts (24 × 4 bytes).
const HEADER = /* wgsl */ `
struct Params {
  nx: u32, ny: u32, n: u32, nIn: u32,
  gamma: f32, R: f32, T0: f32, P0: f32,
  paEff: f32, rhoAmb: f32, cfl: f32, ramp: f32,
  uMax: f32, flux: u32, limiter: u32, order: u32,
  farField: u32, localDt: u32, groups: u32, cap: u32,
  stall: u32, wallRow: u32, throat: u32, exit: u32,
};
struct Globals { t: f32, tc: f32, dt: f32, steps: u32 };
const RHO_FLOOR: f32 = 1e-5;
const P_FLOOR: f32 = 1e-2;
const SOLID: u32 = 1u;
const INFLOW: u32 = 2u;
@group(0) @binding(0) var<uniform> P: Params;
`;

const FLUX_FNS = /* wgsl */ `
// Face flux in face coordinates: (mass, normal momentum, tangential momentum, energy).
fn flux(rL: f32, nL: f32, tL: f32, pL: f32, rR: f32, nR: f32, tR: f32, pR: f32) -> vec4<f32> {
  let g = P.gamma;
  let g1 = g - 1.0;
  let EL = pL / g1 + 0.5 * rL * (nL * nL + tL * tL);
  let ER = pR / g1 + 0.5 * rR * (nR * nR + tR * tR);
  let cL = sqrt(g * pL / rL);
  let cR = sqrt(g * pR / rR);
  if (P.flux == 1u) {
    let s = max(abs(nL) + cL, abs(nR) + cR);
    return vec4<f32>(
      0.5 * (rL * nL + rR * nR) - 0.5 * s * (rR - rL),
      0.5 * (rL * nL * nL + pL + rR * nR * nR + pR) - 0.5 * s * (rR * nR - rL * nL),
      0.5 * (rL * nL * tL + rR * nR * tR) - 0.5 * s * (rR * tR - rL * tL),
      0.5 * (nL * (EL + pL) + nR * (ER + pR)) - 0.5 * s * (ER - EL));
  }
  let SL = min(nL - cL, nR - cR);
  let SR = max(nL + cL, nR + cR);
  if (SL >= 0.0) { return vec4<f32>(rL * nL, rL * nL * nL + pL, rL * nL * tL, nL * (EL + pL)); }
  if (SR <= 0.0) { return vec4<f32>(rR * nR, rR * nR * nR + pR, rR * nR * tR, nR * (ER + pR)); }
  let mL = rL * (SL - nL);
  let mR = rR * (SR - nR);
  let SM = (pR - pL + nL * mL - nR * mR) / (mL - mR);
  if (SM >= 0.0) {
    let c = mL / (SL - SM);
    return vec4<f32>(
      rL * nL + SL * (c - rL),
      rL * nL * nL + pL + SL * (c * SM - rL * nL),
      rL * nL * tL + SL * (c * tL - rL * tL),
      nL * (EL + pL) + SL * (c * (EL / rL + (SM - nL) * (SM + pL / mL)) - EL));
  }
  let c = mR / (SR - SM);
  return vec4<f32>(
    rR * nR + SR * (c - rR),
    rR * nR * nR + pR + SR * (c * SM - rR * nR),
    rR * nR * tR + SR * (c * tR - rR * tR),
    nR * (ER + pR) + SR * (c * (ER / rR + (SM - nR) * (SM + pR / mR)) - ER));
}

// Far-field ghost (r, un, ut, p) for an interior state with outward normal velocity un.
fn farGhost(r: f32, un: f32, ut: f32, p: f32) -> vec4<f32> {
  if (P.farField == 1u) { return vec4<f32>(r, un, ut, p); }
  if (un >= -1.0) {
    let c = sqrt(P.gamma * p / r);
    return vec4<f32>(r, un, ut, select(P.paEff, p, un >= c));
  }
  return vec4<f32>(P.rhoAmb, 0.0, 0.0, P.paEff);
}

fn positive(a: vec4<f32>, b: vec4<f32>) -> bool {
  return a.x > RHO_FLOOR && a.w > P_FLOOR && b.x > RHO_FLOOR && b.w > P_FLOOR;
}
`;

function primKernel(writeU0: boolean): string {
  return HEADER + /* wgsl */ `
@group(0) @binding(1) var<storage, read_write> U: array<vec4<f32>>;
@group(0) @binding(2) var<storage, read_write> W: array<vec4<f32>>;
${writeU0 ? '@group(0) @binding(3) var<storage, read_write> U0: array<vec4<f32>>;' : ''}

// cons → prim with positivity floors.
@compute @workgroup_size(${WG})
fn main(@builtin(global_invocation_id) gid: vec3<u32>) {
  let k = gid.x;
  if (k >= P.n) { return; }
  let q = U[k];
  var rho = q.x;
  if (!(rho > RHO_FLOOR)) { rho = RHO_FLOOR; }
  let u = q.y / rho;
  let v = q.z / rho;
  let ke = 0.5 * rho * (u * u + v * v);
  var p = (P.gamma - 1.0) * (q.w - ke);
  var E = q.w;
  if (!(p > P_FLOOR)) { p = P_FLOOR; E = p / (P.gamma - 1.0) + ke; }
  let qn = vec4<f32>(rho, q.y, q.z, E);
  U[k] = qn;
  ${writeU0 ? 'U0[k] = qn;' : ''}
  W[k] = vec4<f32>(rho, u, v, p);
}
`;
}

const STEP_SIZE = HEADER + /* wgsl */ `
@group(0) @binding(1) var<storage, read> W: array<vec4<f32>>;
@group(0) @binding(2) var<storage, read_write> dtl: array<f32>;
@group(0) @binding(3) var<storage, read> cellA: array<vec4<f32>>;
@group(0) @binding(4) var<storage, read> flags: array<u32>;
@group(0) @binding(5) var<storage, read> colG: array<vec4<f32>>;

// Fastest axial and radial waves in a cell; none in solids.
fn waves(k: u32) -> vec2<f32> {
  if ((flags[k] & SOLID) != 0u) { return vec2<f32>(0.0); }
  let w = W[k];
  return abs(w.yz) + sqrt(P.gamma * w.w / w.x);
}

// Per-cell stable step (without the CFL factor); local steps also heed the neighbours.
@compute @workgroup_size(${WG})
fn main(@builtin(global_invocation_id) gid: vec3<u32>) {
  let k = gid.x;
  if (k >= P.n) { return; }
  if ((flags[k] & SOLID) != 0u) { dtl[k] = 0.0; return; }
  let i = k % P.nx;
  let j = k / P.nx;
  var s = waves(k);
  if (P.localDt != 0u) {
    if (i > 0u) { s.x = max(s.x, waves(k - 1u).x); }
    if (i < P.nx - 1u) { s.x = max(s.x, waves(k + 1u).x); }
    if (j > 0u) { s.y = max(s.y, waves(k - P.nx).y); }
    if (j < P.ny - 1u) { s.y = max(s.y, waves(k + P.nx).y); }
  }
  dtl[k] = 1.0 / (s.x * colG[i].x + s.y * cellA[k].y);
}
`;

const REDUCE_DT_1 = HEADER + /* wgsl */ `
@group(0) @binding(1) var<storage, read> dtl: array<f32>;
@group(0) @binding(2) var<storage, read> flags: array<u32>;
@group(0) @binding(3) var<storage, read_write> part: array<f32>;
var<workgroup> sh: array<f32, ${RED_WG}>;
@compute @workgroup_size(${RED_WG})
fn main(@builtin(local_invocation_id) lid: vec3<u32>, @builtin(workgroup_id) wid: vec3<u32>) {
  var m = 3.0e38;
  let stride = P.groups * ${RED_WG}u;
  for (var k = wid.x * ${RED_WG}u + lid.x; k < P.n; k += stride) {
    if ((flags[k] & SOLID) == 0u) { m = min(m, dtl[k]); }
  }
  sh[lid.x] = m;
  workgroupBarrier();
  for (var s = ${RED_WG / 2}u; s > 0u; s >>= 1u) {
    if (lid.x < s) { sh[lid.x] = min(sh[lid.x], sh[lid.x + s]); }
    workgroupBarrier();
  }
  if (lid.x == 0u) { part[wid.x] = sh[0]; }
}
`;

const REDUCE_DT_2 = HEADER + /* wgsl */ `
@group(0) @binding(1) var<storage, read> part: array<f32>;
@group(0) @binding(2) var<storage, read_write> G: Globals;
var<workgroup> sh: array<f32, ${RED_WG}>;
@compute @workgroup_size(${RED_WG})
fn main(@builtin(local_invocation_id) lid: vec3<u32>) {
  var m = 3.0e38;
  for (var k = lid.x; k < P.groups; k += ${RED_WG}u) { m = min(m, part[k]); }
  sh[lid.x] = m;
  workgroupBarrier();
  for (var s = ${RED_WG / 2}u; s > 0u; s >>= 1u) {
    if (lid.x < s) { sh[lid.x] = min(sh[lid.x], sh[lid.x + s]); }
    workgroupBarrier();
  }
  if (lid.x == 0u) { G.dt = P.cfl * sh[0]; }
}
`;

const SLOPES = HEADER + /* wgsl */ `
@group(0) @binding(1) var<storage, read> W: array<vec4<f32>>;
@group(0) @binding(2) var<storage, read_write> sz: array<vec4<f32>>;
@group(0) @binding(3) var<storage, read_write> sr: array<vec4<f32>>;
@group(0) @binding(4) var<storage, read> flags: array<u32>;
@group(0) @binding(5) var<storage, read> cellA: array<vec4<f32>>;
@group(0) @binding(6) var<storage, read> colG: array<vec4<f32>>;

fn lim(a: f32, b: f32) -> f32 {
  if (a * b <= 0.0) { return 0.0; }
  switch P.limiter {
    case 0u: { return select(b, a, abs(a) < abs(b)); }
    case 1u: { return 2.0 * a * b / (a + b); }
    case 2u: {
      let m = min(min(2.0 * abs(a), 2.0 * abs(b)), 0.5 * abs(a + b));
      return select(-m, m, a > 0.0);
    }
    default: {
      let aa = abs(a);
      let bb = abs(b);
      let m = max(min(2.0 * aa, bb), min(aa, 2.0 * bb));
      return select(-m, m, a > 0.0);
    }
  }
}
fn limv(a: vec4<f32>, b: vec4<f32>) -> vec4<f32> {
  return vec4<f32>(lim(a.x, b.x), lim(a.y, b.y), lim(a.z, b.z), lim(a.w, b.w));
}
fn fluid(k: u32) -> bool { return (flags[k] & SOLID) == 0u; }

@compute @workgroup_size(${WG})
fn main(@builtin(global_invocation_id) gid: vec3<u32>) {
  let k = gid.x;
  if (k >= P.n || !fluid(k)) { return; }
  if (P.order == 1u) { sz[k] = vec4<f32>(0.0); sr[k] = vec4<f32>(0.0); return; }
  let nx = P.nx;
  let i = k % nx;
  let j = k / nx;
  let w = W[k];
  if (i > 0u && i < nx - 1u && fluid(k - 1u) && fluid(k + 1u)) {
    let cg = colG[i];
    sz[k] = 0.5 * cg.y * limv((w - W[k - 1u]) / cg.z, (W[k + 1u] - w) / cg.w);
  } else {
    sz[k] = vec4<f32>(0.0);
  }
  if (j > 0u && j < P.ny - 1u && fluid(k - nx) && fluid(k + nx)) {
    let rc = cellA[k].z;
    let a = 1.0 / (rc - cellA[k - nx].z);
    let b = 1.0 / (cellA[k + nx].z - rc);
    sr[k] = 0.5 * cellA[k].w * limv((w - W[k - nx]) * a, (W[k + nx] - w) * b);
  } else {
    sr[k] = vec4<f32>(0.0);
  }
}
`;

const FLUX_AXIAL = HEADER + /* wgsl */ `
@group(0) @binding(1) var<storage, read> W: array<vec4<f32>>;
@group(0) @binding(2) var<storage, read> sz: array<vec4<f32>>;
@group(0) @binding(3) var<storage, read> flags: array<u32>;
@group(0) @binding(4) var<storage, read> axA: array<f32>;
@group(0) @binding(5) var<storage, read_write> Fax: array<vec4<f32>>;
${FLUX_FNS}
fn fluid(k: u32) -> bool { return (flags[k] & SOLID) == 0u; }

// Face (i, j) between columns i−1 and i, normal +z. Stores flux × area as (m, fz, fr, e).
@compute @workgroup_size(${WG})
fn main(@builtin(global_invocation_id) gid: vec3<u32>) {
  let f = gid.x;
  let nx = P.nx;
  if (f >= (nx + 1u) * P.ny) { return; }
  let j = f / (nx + 1u);
  let i = f % (nx + 1u);
  let kR = j * nx + i;
  let hasL = i > 0u && fluid(kR - 1u);
  let hasR = i < nx && fluid(kR);
  let A = axA[f];
  if (!(hasL || hasR) || !(A > 0.0)) { Fax[f] = vec4<f32>(0.0); return; }
  var L: vec4<f32>;   // (rho, normal velocity, tangential velocity, p)
  var R: vec4<f32>;
  if (hasL && hasR) {
    let kL = kR - 1u;
    L = W[kL] + sz[kL];
    R = W[kR] - sz[kR];
    if (!positive(L, R)) { L = W[kL]; R = W[kR]; }
  } else if (hasR) {
    R = W[kR];
    if (i == 0u) {
      if ((flags[kR] & INFLOW) != 0u) {
        L = R;
      } else {
        let gh = farGhost(R.x, -R.y, R.z, R.w);
        L = vec4<f32>(gh.x, -gh.y, gh.z, gh.w);
      }
    } else {
      L = vec4<f32>(R.x, -R.y, R.z, R.w);     // wall (base face)
    }
  } else {
    L = W[kR - 1u];
    if (i == nx) {
      R = farGhost(L.x, L.y, L.z, L.w);
    } else {
      R = vec4<f32>(L.x, -L.y, L.z, L.w);     // wall
    }
  }
  Fax[f] = flux(L.x, L.y, L.z, L.w, R.x, R.y, R.z, R.w) * A;
}
`;

const FLUX_RADIAL = HEADER + /* wgsl */ `
@group(0) @binding(1) var<storage, read> W: array<vec4<f32>>;
@group(0) @binding(2) var<storage, read> sr: array<vec4<f32>>;
@group(0) @binding(3) var<storage, read> flags: array<u32>;
@group(0) @binding(4) var<storage, read> rdG: array<vec4<f32>>;
@group(0) @binding(5) var<storage, read_write> Frd: array<vec4<f32>>;
${FLUX_FNS}
fn fluid(k: u32) -> bool { return (flags[k] & SOLID) == 0u; }
// primitive → face frame (rho, n, t, p) for face normal (nz, nr)
fn rot(w: vec4<f32>, nz: f32, nr: f32) -> vec4<f32> {
  return vec4<f32>(w.x, w.y * nz + w.z * nr, -w.y * nr + w.z * nz, w.w);
}

// Face (i, j) below row j, normal toward +j. Row 0 is the axis (zero area).
@compute @workgroup_size(${WG})
fn main(@builtin(global_invocation_id) gid: vec3<u32>) {
  let f = gid.x;
  let nx = P.nx;
  let ny = P.ny;
  if (f >= nx * (ny + 1u)) { return; }
  let j = f / nx;
  let i = f % nx;
  let g = rdG[f];
  let A = g.x;
  if (j == 0u || !(A > 0.0)) { Frd[f] = vec4<f32>(0.0); return; }
  let kB = (j - 1u) * nx + i;
  let kT = j * nx + i;
  let hasB = fluid(kB);
  let hasT = j < ny && fluid(kT);
  if (!(hasB || hasT)) { Frd[f] = vec4<f32>(0.0); return; }
  let nz = g.y;
  let nr = g.z;
  var B: vec4<f32>;
  var T: vec4<f32>;
  if (hasB && hasT) {
    B = rot(W[kB] + sr[kB], nz, nr);
    T = rot(W[kT] - sr[kT], nz, nr);
    if (!positive(B, T)) { B = rot(W[kB], nz, nr); T = rot(W[kT], nz, nr); }
  } else if (hasT) {
    T = rot(W[kT], nz, nr);
    B = vec4<f32>(T.x, -T.y, T.z, T.w);       // slip wall below
  } else {
    B = rot(W[kB], nz, nr);
    if (j == ny) {
      T = farGhost(B.x, B.y, B.z, B.w);
    } else {
      T = vec4<f32>(B.x, -B.y, B.z, B.w);     // slip wall above
    }
  }
  let F = flux(B.x, B.y, B.z, B.w, T.x, T.y, T.z, T.w);
  Frd[f] = vec4<f32>(F.x, F.y * nz - F.z * nr, F.y * nr + F.z * nz, F.w) * A;
}
`;

const GATHER = HEADER + /* wgsl */ `
@group(0) @binding(1) var<storage, read> Fax: array<vec4<f32>>;
@group(0) @binding(2) var<storage, read> Frd: array<vec4<f32>>;
@group(0) @binding(3) var<storage, read> W: array<vec4<f32>>;
@group(0) @binding(4) var<storage, read> cellA: array<vec4<f32>>;
@group(0) @binding(5) var<storage, read> area: array<f32>;
@group(0) @binding(6) var<storage, read> flags: array<u32>;
@group(0) @binding(7) var<storage, read_write> dU: array<vec4<f32>>;

// Net face flux per unit volume, plus the hoop pressure source p·A_rz.
@compute @workgroup_size(${WG})
fn main(@builtin(global_invocation_id) gid: vec3<u32>) {
  let k = gid.x;
  if (k >= P.n) { return; }
  if ((flags[k] & SOLID) != 0u) { dU[k] = vec4<f32>(0.0); return; }
  let nx = P.nx;
  let i = k % nx;
  let j = k / nx;
  let a = j * (nx + 1u) + i;
  var s = Fax[a] - Fax[a + 1u] + Frd[j * nx + i] - Frd[(j + 1u) * nx + i];
  s.z = s.z + W[k].w * area[k];
  dU[k] = s * cellA[k].x;
}
`;

const RESID_1 = HEADER + /* wgsl */ `
@group(0) @binding(1) var<storage, read> dU: array<vec4<f32>>;
@group(0) @binding(2) var<storage, read> flags: array<u32>;
@group(0) @binding(3) var<storage, read_write> part: array<f32>;
var<workgroup> sh: array<f32, ${RED_WG}>;
@compute @workgroup_size(${RED_WG})
fn main(@builtin(local_invocation_id) lid: vec3<u32>, @builtin(workgroup_id) wid: vec3<u32>) {
  var s = 0.0;
  let stride = P.groups * ${RED_WG}u;
  for (var k = wid.x * ${RED_WG}u + lid.x; k < P.n; k += stride) {
    if (flags[k] == 0u) { let d = dU[k].x; s = s + d * d; }
  }
  sh[lid.x] = s;
  workgroupBarrier();
  for (var h = ${RED_WG / 2}u; h > 0u; h >>= 1u) {
    if (lid.x < h) { sh[lid.x] = sh[lid.x] + sh[lid.x + h]; }
    workgroupBarrier();
  }
  if (lid.x == 0u) { part[wid.x] = sh[0]; }
}
`;

const RESID_2 = HEADER + /* wgsl */ `
@group(0) @binding(1) var<storage, read> part: array<f32>;
@group(0) @binding(2) var<storage, read> G: Globals;
@group(0) @binding(3) var<storage, read_write> ring: array<vec2<f32>>;
var<workgroup> sh: array<f32, ${RED_WG}>;
@compute @workgroup_size(${RED_WG})
fn main(@builtin(local_invocation_id) lid: vec3<u32>) {
  var s = 0.0;
  for (var k = lid.x; k < P.groups; k += ${RED_WG}u) { s = s + part[k]; }
  sh[lid.x] = s;
  workgroupBarrier();
  for (var h = ${RED_WG / 2}u; h > 0u; h >>= 1u) {
    if (lid.x < h) { sh[lid.x] = sh[lid.x] + sh[lid.x + h]; }
    workgroupBarrier();
  }
  if (lid.x == 0u) { ring[G.steps % P.cap] = vec2<f32>(sh[0], G.dt); }
}
`;

const COMBINE = HEADER + /* wgsl */ `
struct Stage { a: f32, b: f32, pad0: f32, pad1: f32 };
@group(0) @binding(1) var<storage, read_write> U: array<vec4<f32>>;
@group(0) @binding(2) var<storage, read> U0: array<vec4<f32>>;
@group(0) @binding(3) var<storage, read> dU: array<vec4<f32>>;
@group(0) @binding(4) var<storage, read> dtl: array<f32>;
@group(0) @binding(5) var<storage, read> G: Globals;
@group(0) @binding(6) var<uniform> S: Stage;

// U ← a·U0 + b·(U + dt·L), per-cell dt in steady mode.
@compute @workgroup_size(${WG})
fn main(@builtin(global_invocation_id) gid: vec3<u32>) {
  let k = gid.x;
  if (k >= P.n) { return; }
  let dt = select(G.dt, P.cfl * dtl[k], P.localDt != 0u);
  U[k] = S.a * U0[k] + S.b * (U[k] + dt * dU[k]);
}
`;

const INFLOW_K = HEADER + /* wgsl */ `
@group(0) @binding(1) var<storage, read_write> U: array<vec4<f32>>;
@group(0) @binding(2) var<storage, read> inl: array<vec2<u32>>;
@group(0) @binding(3) var<storage, read> G: Globals;

// Total-pressure inlet: donor axial velocity, static state on the (P0, T0) isentrope.
@compute @workgroup_size(${WG})
fn main(@builtin(global_invocation_id) gid: vec3<u32>) {
  let n = gid.x;
  if (n >= P.nIn) { return; }
  let e = inl[n];
  var p0 = P.P0;
  if (P.ramp > 0.0) {
    let x = clamp(G.t / P.ramp, 0.0, 1.0);
    p0 = P.paEff + (P.P0 - P.paEff) * x * x * (3.0 - 2.0 * x);
  }
  p0 = max(p0, P.paEff);
  var u = 0.0;
  if (e.y != 0xffffffffu) {
    let qd = U[e.y];
    u = qd.y / max(qd.x, RHO_FLOOR);
    if (!(u > 0.0)) { u = 0.0; }
    u = min(u, P.uMax);
  }
  let g = P.gamma;
  let cp = g * P.R / (g - 1.0);
  let T = P.T0 - u * u / (2.0 * cp);
  let p = p0 * pow(T / P.T0, g / (g - 1.0));
  let rho = p / (P.R * T);
  U[e.x] = vec4<f32>(rho, rho * u, 0.0, p / (g - 1.0) + 0.5 * rho * u * u);
}
`;

// Separation model (Sim.applySeparation): one invocation walks the wall row.
const STALL = HEADER + /* wgsl */ `
@group(0) @binding(1) var<storage, read_write> U: array<vec4<f32>>;
@group(0) @binding(2) var<storage, read> dtl: array<f32>;
@group(0) @binding(3) var<storage, read> G: Globals;
@group(0) @binding(4) var<storage, read_write> front: array<f32>;

fn crossing(k: u32) -> f32 { return select(G.dt / dtl[k], P.cfl, P.localDt != 0u); }

@compute @workgroup_size(1)
fn main() {
  let base = P.wallRow * P.nx;
  var s = front[0];
  var low = 2.0;
  for (var i = P.throat; i < P.exit && f32(i) < s; i++) {
    let q = U[base + i];
    let d = max(q.x, RHO_FLOOR);
    let q2 = (q.y * q.y + q.z * q.z) / (d * d);
    let p = max((P.gamma - 1.0) * (q.w - 0.5 * d * q2), P_FLOOR);
    let M = sqrt(q2 * d / (P.gamma * p));
    if (M > 1.0) {
      low = min(low, p / (P.paEff * pow(max(1.0001, 1.88 * M - 1.0), -0.64)));
    } else if (i > P.throat + 3u) { break; }
  }
  let at = base + min(P.exit - 1u, u32(floor(s)));
  s = s + ${STALL_TRACK} * crossing(at) * clamp(4.0 * (low - 1.0), -1.0, 1.0);
  s = min(f32(P.exit), max(f32(P.throat) + 2.0, s));
  front[0] = s;
  for (var i = u32(floor(s)); i < P.exit; i++) {
    let k = base + i;
    let keep = 1.0 - ${STALL_RATE} * crossing(k) * min(1.0, f32(i) + 1.0 - s);
    U[k] = vec4<f32>(U[k].x, U[k].y * keep, U[k].z * keep, U[k].w);
  }
}
`;

const FINALIZE = HEADER + /* wgsl */ `
@group(0) @binding(1) var<storage, read_write> G: Globals;
// t += dt (Kahan-compensated: only the start ramp reads t on the GPU), steps++.
@compute @workgroup_size(1)
fn main() {
  let y = G.dt - G.tc;
  let t = G.t + y;
  G.tc = (t - G.t) - y;
  G.t = t;
  G.steps = G.steps + 1u;
}
`;

export const KERNELS = {
  primInit: primKernel(true),
  prim: primKernel(false),
  stepSize: STEP_SIZE,
  reduceDt1: REDUCE_DT_1,
  reduceDt2: REDUCE_DT_2,
  slopes: SLOPES,
  fluxAxial: FLUX_AXIAL,
  fluxRadial: FLUX_RADIAL,
  gather: GATHER,
  resid1: RESID_1,
  resid2: RESID_2,
  combine: COMBINE,
  inflow: INFLOW_K,
  stall: STALL,
  finalize: FINALIZE,
} as const;

export type KernelName = keyof typeof KERNELS;
