# OpenRPL v4 — Flowfield Studio as the primary system

**Date:** 2026-11-11
**Status:** Approved direction (user: "focus on the flowfield being the primary system
behind it and having way more modularity"; implement the reference product's feature set).
**Reference:** rocketpropulsionlab.net — Flowfield Studio, CFD, liquid-engine workflow.

## 1. Information architecture

The app opens on **Flowfield Studio**. Everything else feeds it or reports on it.

| Tab | Role |
|---|---|
| STUDIO (default) | Case setup modules → 2D axisymmetric solve → viewer, playback, analysis, export |
| QUASI-1D | The former Design page: contour editor, 1D performance, static fire. Same case. |
| STUDIES | Parameter sweeps (ambient pressure, chamber pressure, throttle) as small-multiple galleries |
| REPORT | Print-ready summary (case, 1D performance, 2D verification, warnings, provenance) → browser PDF |
| SYNTHESIS | Existing `/generate` mission search; "open in Studio" writes the case |

One **Case** object is the single source of truth, persisted to localStorage and saved/opened
as a `.openrpl.json` project file.

```ts
interface Case {
  name: string;
  gas: { propellant: string; gamma: number; Tc: number; mw: number };
  operating: { P0: number; Pa: number; Ta: number; throttle: number };
  geometry: GeometrySpec;          // family + parameters, or custom control points
  mesh: MeshSpec;                  // resolution preset, domain extents, clustering, body
  bc: { start: 'impulsive' | 'ramp'; rampTime: number };
  solver: SolverSettings;          // model, mode, flux, order, limiter, rk, cfl, maxIters, tol, backend
}
```

## 2. Geometry module (`src/physics/contour.ts`)

Families:
- **Conical**: throat arcs (1.5·Rt upstream, 0.382·Rt downstream) + straight cone at half-angle α.
- **Rao bell (thrust-optimized parabolic)**: same throat arcs, then a quadratic Bézier from the
  inflection point N (θn) to the exit E (θe), length Ln = Lf·(√ε − 1)·Rt / tan 15°.
  θn, θe interpolated from a digitization of the Rao/Huzel & Huang charts for Lf = 60/80/90 %.
- **Custom**: the spline control points edited in QUASI-1D (existing `buildProfile`).

Chamber: radius from contraction ratio CR, straight convergent at half-angle θc tangent to the
upstream throat arc, cylinder length from characteristic length L* (Vc = L*·At).
Sizing: unit scale, target thrust, throat diameter, or mass flow (1D CF/c* relations).
Outputs a dense polyline → `Profile`. DXF export (R12 ASCII, mm).

Separation screening: Summerfield (Pe < 0.4·Pa) and Schmucker
(Psep/Pa = (1.88·Me − 1)^−0.64); reported as warnings with the predicted separation station.

## 3. Mesh module (`src/physics2d/mesh.ts`)

Non-uniform rectilinear mesh (face arrays `zf[nx+1]`, `rf[ny+1]`, `rf[0] = 0`):
- uniform fine spacing h over the nozzle (axially) and over 0..1.3·r_wall,max (radially),
- geometric growth (ratio ≤ 1.06 by default) out to the far-field extents,
- h set by **cells across the throat radius** (preset FAST 8 / FINE 14 / ULTRA 24 / custom),
- domain: plume length (× nozzle length), radial extent (× exit radius),
- body: `base` (solid engine, flat base at the exit plane) or `thin` (free nozzle shell).

Legacy uniform `Grid2D` is still accepted and converted.

## 4. Solver v2 (`src/physics2d/euler2d.ts`, CPU; `src/physics2d/gpu/`, WebGPU)

Finite volume, axisymmetric source form, on the non-uniform mesh:
- flux: **HLLC** (default) or Rusanov; Davis wave-speed estimates,
- reconstruction: 1st or 2nd order MUSCL on primitives with non-uniform slopes; limiters
  minmod / van Leer (default) / MC / superbee,
- time: SSP-RK2 (default) or SSP-RK3; dt from the 2D CFL condition
  dt = CFL / ((|u|+c)/Δz + (|v|+c)/Δr),
- **transient** (global dt) or **steady** (local time stepping),
- residual: RMS of ∂ρ/∂t over fluid cells, normalized by the early-run maximum,
- inflow: reservoir cells at (P0(t), T0); `ramp` start blends Pa→P0 with a smoothstep over
  `rampTime` (transient only),
- outlet / far field: supersonic outflow extrapolates; subsonic outflow fixes p = Pa;
  inflow enters as quiescent ambient (Pa, Ta),
- viscous-lite: the existing operator-split diffusion, generalized to the non-uniform mesh.

The `Sim` class keeps its public API (constructor(grid|mesh, cfg), step, mach, pressure,
temperature, massFlowAtColumn, conserved arrays) so existing tests keep running.

WebGPU backend: the same scheme in WGSL compute shaders, fully GPU-resident (dt reduction on
GPU), state read back only for frames. Auto backend: WebGPU when an adapter is available,
CPU worker otherwise; the chosen path and any fallback reason are recorded in provenance.
Correctness: GPU state after N steps must match CPU to round-off-level tolerance on a
verification case (in-browser check).

## 5. Fields, colormaps, rendering

Field registry (`src/physics2d/fields.ts`): Mach, static pressure, static temperature,
density, velocity magnitude, axial velocity, radial velocity, **schlieren** (|∇ρ|,
exponential numerical-schlieren mapping), vorticity, total pressure, total temperature,
entropy (relative), area ratio (geometric reference). Each declares units, default colormap,
default scale (linear / log / diverging-about-ambient), and range rule.

Colormaps: turbo, inferno, magma, viridis, **ShockXRay** (black → deep blue → cyan → white),
schlieren gray, diverging pressure. Scale: linear / log, auto or fixed range.

Renderer: WebGL2 field layer (normalized field in an R16F texture, non-uniform cell lookup via
1D index textures, hardware bilinear filtering) + Canvas2D overlay layer (body hatch, wall,
axis, mesh, sonic line, iso-contours, streamlines, velocity vectors, probes, line probe,
legend, length scale bar, hover readout). Toolbar: Fit Domain / Fit Nozzle / Fit Plume,
zoom, pan, screenshot, presentation mode, fullscreen, export.

## 6. Playback

Recorder keeps conserved-state frames (Float16, budget-limited ring, default 384 MB) at a
simulated-time interval; the timeline scrubber, play/pause, loop, and frame rate operate on
recorded frames; any field or overlay can be shown on recorded frames.

## 7. Analysis tabs

- **Residuals**: log residual vs iteration, convergence classification
  (converged / converging / stalled / diverging).
- **Profiles**: centerline, wall, exit-plane, and user line; 2D vs the quasi-1D solution.
- **Probes**: click-placed point probes with time histories.
- **Verification**: 2D mass flow at throat and exit plane vs 1D choked flow; 2D exit-plane
  thrust vs 1D thrust; separation screening; throat resolution check.
- **Mesh & cost**: cells, fluid cells, cells across throat, min/max size, growth ratio,
  memory, steps/s, simulated time per wall second, backend.
- **Boundaries**: every boundary and the condition applied.
- **Provenance**: solver version, scheme, settings, case hash, timestamps, backend, stale flag.

Stale results: editing a case input after a run marks results stale (banner + re-run);
"Auto-run" (default on) restarts automatically. Live throttle does not mark stale.

## 8. Exports (`src/export/`)

PNG (viewer composite + legend), PNG sequence (zip, store method), video (MediaRecorder MP4,
WebM fallback) from recorded frames, VTK legacy binary rectilinear grid (ParaView), CSV
(profiles, probes, residuals, full field), JSON project save/open, DXF contour.

## 9. Studies

Sweep ambient pressure, chamber pressure, or throttle over a list of values; each point runs
steady (or transient to a fixed time) at study resolution in a background worker; results
show as a labeled small-multiple gallery with a shared legend plus a thrust/Isp/mdot table
and chart; export gallery PNG and CSV.

## 10. Out of scope

Reacting chemistry, real turbulence models, conjugate heat transfer, 3-D vehicle CFD, solid
and hybrid motor modules, flight simulation. TIC (truncated ideal contour via the method of
characteristics) is a stretch goal after the core ships.
