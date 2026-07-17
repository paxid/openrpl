# OpenRPL Engine Workbench — Design

**Date:** 2026-07-15
**Status:** Approved (decisions delegated to Claude by user; autonomous execution authorized)

## Purpose

A browser-based 1D isentropic compressible-flow rocket propulsion simulator, inspired by
RPL Engine Workbench (rocketpropulsionlab.net). The user visually edits a custom
nozzle/chamber wall contour and sees propulsion telemetry (Thrust, Isp, mass flow, c*, CF,
exit conditions, flow regime) update in real time as chamber pressure, ambient pressure,
and propellant properties change.

## Architecture

**Stack:** Vite + React + TypeScript single-page app. No backend.

- The physics core is a **pure, dependency-free TypeScript module** (`src/physics/`) —
  no React imports, no DOM. Tested with **Vitest**.
- The UI (`src/ui/`, `src/App.tsx`) consumes the physics core synchronously: the solver
  is O(hundreds of Newton iterations) per frame, so it recomputes on every input change
  with no debouncing or workers needed.
- Runs on macOS and Windows 11 in any modern browser; deployable as static files.

### Module boundaries

| Unit | Responsibility | Interface |
|---|---|---|
| `physics/gas.ts` | Isentropic ratios, area–Mach inversion (both branches), normal-shock relations | pure functions of (γ, M) |
| `physics/geometry.ts` | Spline contour → sampled `r(x)`, `A(x)`; throat detection; validation | `buildProfile(controlPoints, n) → Profile \| GeometryError` |
| `physics/engine.ts` | Regime classification + full solve: station distributions M(x), P(x), T(x) and telemetry | `solveEngine(profile, gas, P0, T0, Pa) → EngineSolution` |
| `physics/propellants.ts` | Preset table {name, γ, Tc, Mw} + custom | data |
| `ui/GeometryCanvas` | SVG contour editor: draggable control points, mirrored wall, field colormap | props: profile, solution, callbacks |
| `ui/ControlPanel` | Propellant select, γ/Tc/Mw fields, Pc & Pa sliders, altitude presets, geometry presets | props/state |
| `ui/Telemetry` | Numeric readouts + regime badge | props: solution |
| `ui/Charts` | M(x), P(x), T(x) line charts | props: solution |

## Physics model (no shortcuts)

Quasi-1D steady flow of a calorically perfect gas. R = R_u / M_w.

**Core relations**
- Stagnation: T0/T = 1 + (γ−1)/2·M²; P0/P = (T0/T)^(γ/(γ−1))
- Area–Mach: A/A* = (1/M)·[(2/(γ+1))(1 + (γ−1)/2·M²)]^((γ+1)/(2(γ−1))), inverted
  numerically on each branch (bracketed Newton/bisection hybrid)
- Choked mass flow: ṁ = P0·A*/√T0 · √(γ/R) · ((γ+1)/2)^(−(γ+1)/(2(γ−1)))
- Normal shock (M1>1): M2², P2/P1, T2/T1, P02/P01 standard relations
- Thrust: F = ṁ·Ve + (Pe − Pa)·Ae;  Isp = F/(ṁ·g0);  c* = P0·A*/ṁ;  CF = F/(P0·A*)

**Regime classification** — compute Pe_sup (supersonic isentropic exit pressure),
P_sub (exit pressure of the just-choked subsonic-diffuser solution), and P_nse
(pressure behind a normal shock at the exit plane). Given ambient Pa:

1. **No flow:** Pa ≥ P0 — all telemetry zero.
2. **Unchoked (venturi):** P_sub < Pa < P0 — exit M from P0/Pa, effective A* from exit
   conditions, subsonic branch everywhere; ṁ from exit state.
3. **Normal shock in nozzle:** P_nse < Pa ≤ P_sub — bisect on pre-shock Mach
   M1 ∈ (1, Me_sup]: post-shock stagnation P02 = P01·(P02/P01)(M1), A*₂ = A*·P01/P02,
   exit Mach from subsonic branch of Ae/A*₂, match Pe(M_e) = Pa. Distributions:
   supersonic branch to shock station, subsonic branch (A*₂) after.
4. **Overexpanded:** Pe_sup < Pa ≤ P_nse — full supersonic solution, negative pressure
   thrust term. **Separation warning** when Pe_sup < 0.4·Pa (Summerfield criterion);
   telemetry still reported, flagged unreliable.
5. **Ideally expanded:** Pa = Pe_sup (within tolerance).
6. **Underexpanded:** Pa < Pe_sup (includes vacuum, Pa = 0).

**Geometry** — control points (x, r) → monotone cubic (Fritsch–Carlson) interpolated
wall radius, sampled at N=300 stations. Validation: r > 0 everywhere and exactly one
interior local minimum of A(x) (the throat); invalid geometry renders an error state and
telemetry is suppressed rather than computed from garbage. Presets (cylindrical chamber +
circular-arc convergence + conical or 80%-bell divergent) generate initial control points.

**Propellant presets** (γ, Tc [K], Mw [kg/kmol], CEA-order-of-magnitude values):
LOX/RP-1, LOX/LH2, LOX/CH4, N2O4/MMH, N2O/HTPB, KNSB (sugar), cold-gas N2, plus Custom.
Presets are editable — selecting one fills the γ/Tc/Mw fields, which stay user-adjustable.

## UI layout

Three-region workbench, dark theme (matches reference aesthetic):
- **Left panel:** propellant + gas properties, chamber pressure slider (log scale,
  0.1–30 MPa), ambient pressure slider with altitude presets (sea level 101.325 kPa,
  10 km, 25 km, vacuum), geometry preset buttons.
- **Center canvas (SVG):** mirrored nozzle contour, draggable control points
  (add on double-click, remove via context/modifier click), interior filled with a Mach
  or pressure colormap extruded from the 1D solution; throat marker; shock-location
  marker when regime 3 is active.
- **Right panel:** telemetry readouts (F, Isp, ṁ, c*, CF, Pe, Me, Te, ε) with regime
  badge, and M/P/T vs x charts (lightweight inline SVG charts, no chart library).

Units: SI internally; display kN/N auto-scaled, MPa/kPa, seconds, kg/s.

## Error handling

- Geometry invalid → canvas error overlay, telemetry dimmed, no solve.
- Solver non-convergence (pathological inputs) → explicit `regime: "error"` result,
  never NaN in the UI.
- All physics functions throw typed errors on domain violations (M ≤ 0, γ ≤ 1, etc.);
  UI clamps inputs so these are unreachable through normal interaction.

## Testing

Vitest, colocated `*.test.ts` per physics module:
- Isentropic ratios vs. published table values (γ=1.4: M=2 → P0/P=7.824, T0/T=1.8).
- Area–Mach inversion round-trips both branches; A/A*=1 → M=1.
- Normal shock vs. table (γ=1.4, M1=2 → M2=0.5774, P2/P1=4.5, P02/P01=0.7209).
- Choked ṁ against hand-computed closed form.
- Regime boundary sweep: Pa from >P0 down to 0 hits regimes 1→2→3→4→5→6 in order.
- **Sea-level acceptance test (required by user):** canonical engine (Pc=7 MPa,
  Tc=3500 K, γ=1.2, Mw=22, ε≈16, conical preset) at Pa=101.325 kPa yields positive
  thrust, Isp in the physically plausible 250–330 s band, and exact agreement with the
  closed-form thrust equation computed independently in the test.
- Geometry: throat detection, multi-throat rejection, r≤0 rejection.

## Out of scope (v1)

2D/axisymmetric flowfield (method of characteristics), plume rendering, reacting
chemistry/real CEA coupling, injector/feed sizing, DXF/PDF export, transient startup.

---

# Phase 2 — Static fire & plume (added 2026-07-15, user-approved)

## Static-fire sequence (`physics/transient.ts`)

Quasi-steady transient: the chamber is a lumped gas volume, each instant rendered
with the steady solver at the current chamber pressure Pc(t).

Mass balance in the chamber (volume V_c integrated from the drawn contour up to the
throat — so *your geometry* sets the fill dynamics):

    (V_c / R·Tc) · dPc/dt = ṁ_in(t) − ṁ_out(Pc)

- ṁ_in: feed valve smoothstep ramp (default 0.9 s) up to the steady mass flow for the
  target Pc, slammed shut at cutoff (0.12 s).
- ṁ_out: choked closed form once Pc/Pa exceeds the geometry-referenced choking
  ratio (subsonic-branch exit pressure recovery — barely above 1 for large ε,
  consistent with the steady solver); subsonic exit-matched flow before that.
- Integrated with sub-stepped explicit Euler (dt_internal ≤ τ/5 where
  τ = V_c·Pc_t/(R·Tc·ṁ_ss) is the chamber time constant — ~1 ms for the preset,
  i.e. the gas dynamics track the valve almost instantly, which is physically correct:
  real startup transients are feed-system-dominated).
- Events reported: ignition, choked (the moment the throat locks at Mach 1),
  steady (99% Pc), cutoff, flameout.
- Teaching note: V_c/A_t is the classic L* (characteristic length).

**Assumptions:** Tc constant from ignition (no ignition chemistry), no injector/feed
line dynamics beyond the valve ramp, blowdown at constant Tc.

## Plume & shock diamonds (`physics/plume.ts`)

Pure module mapping the 1D exit state to a stylized-but-physics-grounded plume:

- Regimes: `none` (no flow), `subsonic` (unchoked or shock-in-nozzle: short tapering
  jet, no cells), `matched` (|Pe−Pa| small: clean straight plume), `over`, `under`.
- Shock-cell wavelength from the Prandtl scaling λ ∝ D_e·√(Me²−1), modulated by the
  pressure mismatch m = Pe/Pa (compressed ~2× versus physical length for framing —
  real Me≈3.6 cells are meters long).
- Envelope: alternating wide/narrow nodes — overexpanded jets neck first (ambient
  squeezes them), underexpanded jets barrel first — with amplitude decaying per cell
  (turbulent mixing).
- Diamonds (Mach disks) at the compression nodes, brightness ∝ |log m| decaying
  downstream; **hard vacuum has no diamonds** (no ambient to reflect the expansion
  back into the jet — the plume just keeps widening).

## UI

FIRE/ABORT button (static-fire section), rAF loop feeding Pc(t) into the existing
solve pipeline so canvas/telemetry/charts all animate; T+ clock and phase label
(PRESTAGE/IGNITION/RAMP-UP/MAINSTAGE/SHUTDOWN) in the canvas title block; thrust
strip chart (4th chart cell) accumulating like test-stand data; Mach colormap legend;
one-line regime explainers under the badge. 6 new propellants; vacuum bell (ε≈40)
and compact (ε≈4) geometry presets. Later additions: 8-step guided tour, InfoTip
popovers, reduced-motion-aware animation layer.

---

# Phase 3 — 2D Flowfield Studio (added 2026-07-15, user-requested "real fluid physics")

Real CFD, not stylization: a finite-volume **axisymmetric compressible Euler** solver
(`src/physics2d/euler2d.ts`, pure TS + typed arrays, no DOM).

- Conservative variables [ρ, ρu, ρv, E]; ideal gas. Cylindrical geometry via the
  standard source-term form: S = −(1/r)[ρv, ρuv, ρv², v(E+p)].
- MUSCL (minmod-limited) reconstruction of primitives + Rusanov flux; Heun RK2;
  CFL-limited global time step. Positivity floors on ρ and p.
- Boundaries: axis mirror (v→−v), stair-step slip walls from the drawn contour
  (nozzle exterior is a solid block), reservoir inflow cells held at chamber
  stagnation state (mass flow self-selects via choking — not imposed), far-field
  extrapolation/ambient ghost by local flow direction. Vacuum clamped to 100 Pa
  (Euler needs finite back-pressure).
- Startup transient is physical: initialize quiescent ambient, switch the reservoir
  on, and the starting blast wave / mushroom vortex / diamond formation emerge.
- Validation (Vitest): Sod shock tube vs exact Riemann plateaus (ρ*L = 0.4263,
  ρ2 = 0.2656 at t = 0.15), freestream preservation with axisym sources active,
  and a steady nozzle run cross-checked against the 1D choked mass flow.

UI: DESIGN / FLOWFIELD header toggle. Flowfield view renders per-cell fields
(Mach → turbo; pressure/temperature → inferno, matching the reference video) to a
<canvas> mirrored about the centerline, with run/pause/reset, field selector,
quality selector (fast 288×64 / fine 384×88 / ultra 512×112), sim-time readout,
wall-contour overlay. Domain extends 3× the nozzle length (long plume); default view
fits the whole domain, with wheel zoom, drag pan, and −/+/FIT controls; 2× field-space
bilinear upsampling on the smaller grids for crisper shocks. The sim runs in a Web
Worker (page rAF and timers throttle to ~1 Hz in hidden tabs; workers are exempt) —
same reason the 1D firing loop uses setInterval. Playback is inherently slow-motion
(physical startup is milliseconds). Telemetry stays 1D and is labeled as such.

Later additions (user-requested): feed THROTTLE slider (10–100%, scales the operating
Pc everywhere, live into the running 2D sim), BURN TIME control (2–30 s) pacing the
static-fire sequence, ~1% representative combustion roughness on the thrust trace,
and a portal-rendered InfoTip popover (the animated panels' stacking contexts were
painting the canvas zone over it).
