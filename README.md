# OpenRPL

**A rocket nozzle CFD workbench that runs in your browser.**

Design a thrust chamber, press run, and watch the engine light: the starting blast, the shock diamonds and the plume, solved live on your GPU.

![Engine start-up: the blast wave leaves the nozzle and the plume settles into shock diamonds, coloured by Mach number](docs/images/startup.gif)

- **Real flow physics.** A 2D axisymmetric compressible-flow solver, not a canned animation.
- **Fast.** WebGPU compute, about 7,500 steps per second on the 22,000-cell mesh shown here. It falls back to the CPU when WebGPU is not available.
- **Checks itself.** Thrust and mass flow are compared with quasi-1D theory as it runs. In the run below, throat mass flow lands within 0.1% of theory.
- **All in the browser.** Plain TypeScript and React, with no server behind it.

## Quick start

You need [Node.js](https://nodejs.org).

```bash
git clone https://github.com/paxid/openrpl.git
cd openrpl
npm install
npm run dev
```

Open the address it prints. A sea-level LOX/RP-1 engine starts running straight away, and a short tour shows you around.

## A look inside

**Studio:** set up the engine on the left, watch the flow through the window, and read the meters on the right. Each needle compares the 2D flow with 1D theory; inside the green band, they agree.

![The Studio workspace showing a LOX/RP-1 engine at sea level](docs/images/studio.png)

**Quasi-1D:** drag the nozzle wall and see thrust, Isp and exit conditions change instantly, then fire it.

![The Quasi-1D workspace with draggable nozzle control points](docs/images/quasi1d.png)

## The four workspaces

**Studio** (default): the flowfield is the centre of the app.

- *Setup* (left): eight modules. Engine and operating point (propellant, mixture
  ratio, efficiency, chamber pressure, live throttle, ambient pressure with standard-atmosphere presets), sizing
  by throat, thrust or mass flow, nozzle and chamber (Rao bell, conical, or the
  custom spline), nozzle library (save any nozzle by name and refit it in one click,
  or begin from a starting shape), firing area (Close to Huge, with a free nozzle or a solid engine block),
  mesh (Fast, Fine, Ultra or custom), boundary conditions (ramped or
  impulsive start), and solver (HLLC or Rusanov, MUSCL limiters, SSP-RK2/3, transient
  or steady, CFL, iteration cap). With auto-run on, a change restarts the solve.
- *Viewer*: WebGL field renderer on the body-fitted mesh. 13 fields (Mach,
  pressure, p/Pa, temperature, density, velocity, schlieren, vorticity, total
  pressure and temperature, entropy), colormaps including ShockXRay, linear, log,
  diverging and schlieren scales, range lock, overlays (sonic line, iso-contours,
  streamlines, vectors, mesh), point probes and line profiles, a shape tool that
  drags the nozzle wall over the live flow, framing for the nozzle,
  plume or full firing area (the camera stays inside the simulated flow), presentation mode, fullscreen.
- *Playback*: every run is recorded (half-precision, memory-budgeted) for scrubbing,
  looping and replay at chosen frame rates.
- *Results*: a meter each for 2D exit-plane thrust, throat mass flow, Isp and exit
  Mach against quasi-1D, plus run status and diagnostics (separation screening, coarse throat, stale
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
sheet PNG. Open in Studio loads any case back. Cases that diverge, or hit the
iteration cap before settling, are flagged.

**Quasi-1D**: the original design page. Drag spline control points, see 1D
telemetry update instantly, and run an animated static-fire sequence.

**Synthesis** (`/generate`): mission-driven search over contour families and
chamber pressures, ranked by objective; any candidate opens in the Studio or
Quasi-1D.

One case (`CaseSpec`) drives every workspace and is saved in browser local storage.
The Colours menu in the header has five palettes, each with light and dark panels. The main views also work from the keyboard: in the Studio
window the arrow keys pan and + and − zoom; in Quasi-1D, Tab to a wall point, then use
the arrow keys to move it, Enter to add one and Delete to remove one.

## How it works

### 2D solver

`src/physics2d/`: conservative finite-volume axisymmetric Euler on a body-fitted
z–r mesh (per-column radii, so the nozzle wall is an exact grid line; geometric
conservation exact). HLLC (Davis wave speeds) or Rusanov fluxes, MUSCL with
minmod / van Leer / MC / superbee, SSP-RK2/3; global time step for transient runs,
local time stepping for steady runs, where each cell also heeds its neighbours' wave
speeds so that a start-up blast into thin air stays stable. Total-pressure reservoir inlet, slip walls,
symmetry axis, and a characteristic-style far field (supersonic outflow
extrapolates, subsonic outflow holds ambient, inflow enters at ambient rest). Runs
in a Web Worker with recycled transfer buffers.

**WebGPU path** (`src/physics2d/gpu/`): the same scheme as WGSL compute kernels
(per-face fluxes gathered per cell, so no float atomics; dt and residual reductions on
the GPU; a whole batch of steps in one compute pass; time and residual history
accumulated on the CPU in double precision from a per-step ring). Execution set to Auto uses
it when the browser offers WebGPU. Every GPU run first replays 20 impulsive-start
steps against the CPU solver and falls back to the CPU if the scaled difference
exceeds 1e-3 (measured: about 5e-7). On an Apple M-series GPU: Fast 22k cells
≈ 3,300 steps/s, Fine 54k ≈ 2,900, Ultra 135k ≈ 1,650, i.e. 20–60× the CPU path; a
6,000-iteration steady run reproduces the CPU thrust and mass flow to every printed
digit.

**Wall separation** (on by default, under Solver): inviscid gas clings to an oversized bell
long after a real boundary layer has let go. The solver tracks the station where wall pressure
falls to the measured separation level (Schmucker) and stalls the wall-adjacent row downstream
of it, so ambient air pushes in and lifts the jet. A nozzle that stays above that level is
untouched. Once the flow has left the wall, thrust is read from the stream ahead of separation
plus the wall pressures behind it.

Verified in tests: Sod shock tube; 2D throat mass flow within ±0.4 % of the 1D choked
value along the nozzle; exit-plane thrust just below 1D (the divergence loss);
steady start-up at 24, 30 and 47 km; the shock disc of a NASA wind-tunnel jet;
separation and thrust of a NASA overexpanded cone; steady convergence of a nozzle-only domain by more than 2.8 decades; sizing hits its
targets.

### Quasi-1D model

Steady isentropic flow of a calorically perfect gas with full off-design regime
handling (no flow, unchoked, shock in nozzle by bisection, over-, ideally and
under-expanded), Summerfield and Schmucker separation screens, and a quasi-steady
chamber fill/blowdown for the static-fire animation. Verified against NACA 1135
values and hand calculations (sea-level acceptance: LOX/RP-1-class gas at
Pc = 7 MPa, ε = 16 gives F ≈ 21.5 kN, Isp ≈ 283 s, c* ≈ 1773 m/s).

### Combustion data

Ten propellant pairs use a table made with [NASA CEA](https://github.com/nasa/cea):
shifting-equilibrium chamber temperature, c* and vacuum Isp against mixture ratio and
chamber pressure (0.1 to 30 MPa). The flow solvers need one fixed gas, so each point is
fitted with a γ and molecular weight that reproduce CEA's c* exactly and its vacuum
Isp to about 1 % for area ratios from 5 to 150. `scripts/combustion_table.py`
regenerates the table. Solids, monopropellants and cold gases keep fixed typical values.

With losses off, settled 2D runs of four engine conditions (LOX/RP-1, LOX/LH2 and
LOX/methane) give a vacuum Isp 1.0 to 1.5 % below CEA. A small shortfall is expected,
since CEA assumes the exhaust leaves perfectly straight.

CEA assumes no losses. Ten published engines (F-1, RD-180, RS-25, RL10A-3-3A, J-2,
Vulcain 2, RD-0120, AJ10-118K, Aestus, Shuttle OMS) deliver 91 to 98 % of its vacuum
Isp, so new cases start at 95 % efficiency. At that setting the quasi-1D model is
within 5 % of all ten, and `src/physics/combustion.test.ts` holds it there. Cases saved
before this data existed keep their own numbers.

### Compared with wind-tunnel data

Cold-air jets from 15° cones, against [NASA TR R-6](https://ntrs.nasa.gov/citations/19980228067)
(1959). Distance from the exit to the first shock disc, in exit diameters, on a Fast mesh
kept fine past the disc; the NASA values are read off a chart to about ±0.1.

| Exit Mach | Lip / ambient pressure | NASA | OpenRPL | Difference |
|---|---|---|---|---|
| 2.0 | 3.9 | 3.10 | 3.09 | −0.4 % |
| 2.0 | 6.95 | 4.10 | 4.10 | 0.0 % |
| 2.0 | 9.6 | 4.90 | 4.80 | −2.1 % |
| 2.0 | 18 | 6.50 | 6.36 | −2.2 % |
| 2.5 | 4.05 | 4.08 | 4.01 | −1.6 % |
| 2.5 | 14.1 | 6.95 | 7.35 | +5.7 % |
| 3.0 | 2.55 | 3.85 | 3.84 | −0.3 % |
| 3.0 | 4.85 | 5.37 | 5.49 | +2.2 % |

These are medians: the discs in steady runs wander by 3 to 15 % either way. The app's own firing
areas coarsen downstream: with them the Mach 2, 6.95 jet stays within 1.1 % (Close,
Standard and Large), and the Mach 2.5, 4.05 jet reads 7.7 % short on Standard.

Separation, against the cones of [NASA TM X-83](https://ntrs.nasa.gov/citations/20000029582)
(1959), Fast mesh, steady. Thrust is a share of the ideal, averaged over the settled part
of each run. "Attached" is quasi-1D theory without separation.

| Area ratio | Pressure ratio | NASA thrust | OpenRPL 2D | Attached | Leaves the wall at area ratio, NASA | OpenRPL 2D |
|---|---|---|---|---|---|---|
| 9 | 5.7 | 0.87 | 0.90 | 0.26 | 2.3 | 2.2 |
| 9 | 8.5 | 0.905 | 0.905 | 0.47 | 3.0 | 3.0 |
| 9 | 11.8 | 0.92 | 0.92 | 0.68 | 3.85 | 3.8 |
| 6 | 3.9 | 0.865 | 0.94 | 0.29 | | 1.5 |
| 6 | 7.5 | 0.925 | 0.91 | 0.67 | | 2.7 |

A time-accurate run at 11.8 gives the same answer. Below a pressure ratio of about 6 the
separated jet flaps and thrust swings by 20 % around these averages. The stall strength was
chosen from the wall pressures at 5.7 and 11.8; thrust was not used to set it. Quasi-1D
theory with separation reads 0.96 to 0.97 in all five, 4 to 12 % high.

Hot exhaust plumes and the second and later shock cells have not been compared.

## Limitations

Preliminary-design fidelity. The 2D solver is inviscid: separation follows a
measured criterion rather than a computed boundary layer, and flow that reattaches further
down the wall (some bells do this during start-up) is not modelled. The gas is calorically perfect (one γ through the
whole flow, so local temperatures are approximate even though c* and Isp follow CEA),
with hard vacuum represented by 100 Pa ambient. Efficiency is one number for all
losses, not a model of them. Steady runs with a plume attached stall at 1.5–2
decades because plume shear layers are genuinely unsteady; Studies uses a
thrust and mass-flow plateau instead. The GPU path is single precision and does not
run the viscous model (that falls back to the CPU). Numbers require qualified review
before any hardware decision.

## Development

```bash
npm test         # 236 tests (Vitest)
npm run build    # static production build in dist/
```

## Credits

Built by [paxid](https://github.com/paxid), with help from Claude. Typefaces: B612, National Park and Commissioner (SIL Open Font License). Inspired by [RPL Engine Workbench](https://rocketpropulsionlab.net/product/).
