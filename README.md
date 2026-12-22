# OpenRPL

A browser-based rocket nozzle CFD workbench. Define a thrust chamber and nozzle, run a
2D axisymmetric compressible-flow solver in the background, and watch the startup
blast, shock diamonds, Mach disk and plume form, while thrust and mass flow are
integrated from the solution and checked against quasi-1D theory.

Inspired by [RPL Engine Workbench](https://rocketpropulsionlab.net/product/).

## Run

```bash
npm install
npm run dev      # dev server (any modern browser, macOS/Windows/Linux)
npm test         # test suite (Vitest)
npm run build    # static production build in dist/
```

## Workspaces

**Studio** (default): the flowfield is the centre of the app.

- *Setup* (left): six modules. Engine and operating point (propellant, chamber
  pressure, live throttle, ambient pressure with standard-atmosphere presets), sizing
  by throat, thrust or mass flow, nozzle and chamber (Rao bell, conical, or the
  custom spline), mesh (FAST/FINE/ULTRA or custom), boundary conditions (ramped or
  impulsive start), and solver (HLLC or Rusanov, MUSCL limiters, SSP-RK2/3, transient
  or steady, CFL, iteration cap). With auto-run on, a change restarts the solve.
- *Viewer*: WebGL field renderer on the body-fitted mesh. 13 fields (Mach,
  pressure, p/Pa, temperature, density, velocity, schlieren, vorticity, total
  pressure and temperature, entropy), colormaps including ShockXRay, linear, log,
  diverging and schlieren scales, range lock, overlays (sonic line, iso-contours,
  streamlines, vectors, mesh), point probes and line profiles, fit domain, nozzle or
  plume, presentation mode, fullscreen.
- *Playback*: every run is recorded (half-precision, memory-budgeted) for scrubbing,
  looping and replay at chosen frame rates.
- *Results rail*: 2D exit-plane thrust, throat mass flow, Isp and exit Mach against
  quasi-1D, run status and diagnostics (separation screening, coarse throat, stale
  results).
- *Analysis dock*: residual history and convergence, axis, wall and exit-plane
  profiles against 1D, probe histories, the verification table, mesh cost, boundary
  conditions and provenance.
- *Export*: PNG, PNG sequence (zip), MP4/WebM, VTK for ParaView, CSV of all cells,
  project files, DXF wall contour, and a printable **engineering report** (PDF via
  the print dialog).

**Studies**: parameter sweeps over altitude (ISA), nozzle pressure ratio, chamber
pressure, throttle or expansion ratio. Cases solve in parallel workers until thrust
and mass flow plateau; results appear as a live small-multiple gallery on a shared
colour range, thrust and Isp charts against quasi-1D, a table, CSV, and a contact
sheet PNG. OPEN loads any case back into the Studio. Cases that hit the iteration
cap before settling are flagged.

**Quasi-1D**: the original design page. Drag spline control points, see 1D
telemetry update instantly, and run an animated static-fire sequence.

**Synthesis** (`/generate`): mission-driven search over contour families and
chamber pressures, ranked by objective; any candidate opens in the Studio or
Quasi-1D.

One case (`CaseSpec`) drives every workspace and is saved in browser local storage.

## 2D solver

`src/physics2d/`: conservative finite-volume axisymmetric Euler on a body-fitted
z–r mesh (per-column radii, so the nozzle wall is an exact grid line; geometric
conservation exact). HLLC (Davis wave speeds) or Rusanov fluxes, MUSCL with
minmod / van Leer / MC / superbee, SSP-RK2/3; global time step for transient runs,
local time stepping for steady runs. Total-pressure reservoir inlet, slip walls,
symmetry axis, and a characteristic-style far field (supersonic outflow
extrapolates, subsonic outflow holds ambient, inflow enters at ambient rest). Runs
in a Web Worker with recycled transfer buffers.

**WebGPU path** (`src/physics2d/gpu/`): the same scheme as WGSL compute kernels
(per-face fluxes gathered per cell, so no float atomics; dt and residual reductions on
the GPU; a whole batch of steps in one compute pass; time and residual history
accumulated on the CPU in double precision from a per-step ring). Execution AUTO uses
it when the browser offers WebGPU. Every GPU run first replays 20 impulsive-start
steps against the CPU solver and falls back to the CPU if the scaled difference
exceeds 1e-3 (measured: about 5e-7). On an Apple M-series GPU: FAST 22k cells
≈ 3,300 steps/s, FINE 54k ≈ 2,900, ULTRA 135k ≈ 1,650, i.e. 20–60× the CPU path; a
6,000-iteration steady run reproduces the CPU thrust and mass flow to every printed
digit.

Verified in tests: Sod shock tube; 2D throat mass flow within ±0.4 % of the 1D choked
value along the nozzle; exit-plane thrust just below 1D (the divergence loss);
steady convergence of a nozzle-only domain by more than 2.8 decades; sizing hits its
targets.

## Quasi-1D model

Steady isentropic flow of a calorically perfect gas with full off-design regime
handling (no flow, unchoked, shock in nozzle by bisection, over-, ideally and
under-expanded), Summerfield and Schmucker separation screens, and a quasi-steady
chamber fill/blowdown for the static-fire animation. Verified against NACA 1135
values and hand calculations (sea-level acceptance: LOX/RP-1-class gas at
Pc = 7 MPa, ε = 16 gives F ≈ 21.5 kN, Isp ≈ 283 s, c* ≈ 1773 m/s).

## Limitations

Preliminary-design fidelity. The 2D solver is inviscid (no boundary layer, so it
screens for separation but cannot show it), calorically perfect and frozen (fixed γ,
no CEA coupling; propellant presets are representative values), with hard vacuum
represented by 100 Pa ambient. Steady runs with a plume attached stall at 1.5–2
decades because plume shear layers are genuinely unsteady; the Studies tab uses a
thrust and mass-flow plateau instead. The GPU path is single precision and does not
run the viscous model (that falls back to the CPU). Numbers require qualified review
before any hardware decision.

## Credits

Built by [paxid](https://github.com/paxid), with help from Claude.
