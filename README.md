# OpenRPL

A browser-based 1D compressible-flow rocket engine simulator. Shape a nozzle/chamber
contour by dragging spline control points and watch propulsion telemetry — thrust,
specific impulse, mass flow, c*, thrust coefficient — update in real time as chamber
pressure, ambient pressure, and propellant properties change. Press **FIRE** to run an
animated static-fire sequence (ignition → choke → shock sweep → mainstage → cutoff →
blowdown) with a live exhaust plume, shock diamonds, and a test-stand thrust trace.

Inspired by [RPL Engine Workbench](https://rocketpropulsionlab.net/product/).

## Run

```bash
npm install
npm run dev      # dev server (any modern browser, macOS/Windows/Linux)
npm test         # physics test suite (Vitest)
npm run build    # static production build in dist/
```

## Physics model

Quasi-1D steady isentropic flow of a calorically perfect gas, with full off-design
regime handling. Given the wall contour A(x) (monotone-cubic spline through your
control points, exactly one throat enforced), chamber stagnation conditions
(P0, Tc, γ, molecular weight) and ambient pressure Pa, the solver classifies the
operating point by comparing Pa against three critical back-pressures:

| Regime | Condition | Solution |
|---|---|---|
| No flow | Pa ≥ P0 | all zeros |
| Unchoked | P_sub < Pa < P0 | subsonic venturi flow, exit matched to Pa |
| Shock in nozzle | P_nse < Pa ≤ P_sub | normal-shock location solved by bisection so the post-shock subsonic diffusion recovers exactly to Pa |
| Overexpanded | Pe < Pa ≤ P_nse | full supersonic expansion, negative pressure thrust; Summerfield separation warning when Pe < 0.4·Pa |
| Ideally expanded | Pa = Pe | — |
| Underexpanded | Pa < Pe (incl. vacuum) | — |

Core relations: isentropic stagnation ratios, the area–Mach relation (inverted
numerically on both branches), normal-shock jump conditions, choked mass flow
ṁ = P0·A*/√T0 · √(γ/R) · ((γ+1)/2)^(−(γ+1)/(2(γ−1))), and
F = ṁ·Ve + (Pe − Pa)·Ae.

**Static fire** (`src/physics/transient.ts`): quasi-steady chamber filling/blowdown —
(V_c/R·Tc)·dPc/dt = ṁ_in − ṁ_out, with V_c integrated from your drawn contour, a
smoothstep feed-valve ramp, geometry-referenced choking, and quasi-static balance in
the (stiff, microsecond-scale) unchoked phase. Each animation frame renders the steady
solver at Pc(t), so the startup naturally walks unchoked → shock-in-nozzle (watch the
red shock marker sweep downstream) → overexpanded steady state.

**Plume** (`src/physics/plume.ts`): stylized but physics-grounded — shock-cell
wavelength from the Prandtl scaling λ ∝ D_e·√(Me²−1), overexpanded jets neck first /
underexpanded jets barrel first, Mach-disk brightness ∝ |log(Pe/Pa)| decaying
downstream, and no diamonds in hard vacuum (nothing to reflect the expansion).

**Flowfield view** (`src/physics2d/`): real CFD — a finite-volume **axisymmetric
compressible Euler** solver (MUSCL/minmod + Rusanov, Heun RK2, CFL-limited) running
in a Web Worker, rendered per-cell to canvas. The startup blast wave, barrel
expansion, and shock diamonds emerge from the equations. Reservoir inflow cells hold
the chamber stagnation state, so mass flow self-selects by choking. The engine is a
solid body with a flat base at the exit plane, so exhaust cannot wrap back around
the lip. Validated against the Sod shock-tube exact solution and cross-checked
against the 1D choked mass flow. Playback is inherently slow motion: real nozzle
transients last milliseconds.

**Generate** (`/generate`, `src/physics/synthesis.ts`): mission-driven search —
every contour family × 40 chamber pressures through the full off-design solver,
scaled to the target thrust by geometric similarity and ranked by objective
(efficiency / balanced / compact), best operating point per family. Any candidate
opens straight into Design or the 2D flowfield.

The workbench remembers your nozzle, propellant, and settings between visits
(browser local storage).

The physics core (`src/physics/`) is pure TypeScript with no React/DOM dependencies,
verified against NACA 1135 table values and closed-form hand calculations
(84 tests, including a sea-level acceptance case: LOX/RP-1-class gas at
Pc = 7 MPa, ε = 16 → F ≈ 21.5 kN, Isp ≈ 283 s, c* ≈ 1773 m/s).

## Limitations

Preliminary-design fidelity only: performance numbers are quasi-1D; the 2D
flowfield is inviscid Euler on a uniform grid (~2.5 cells across the throat on
FAST, ~3.5 on FINE); calorically perfect gas (fixed γ), fixed
combustion properties (no CEA coupling, presets are representative order-of-magnitude
values), no boundary layer, no heat transfer, steady state only. Numbers require
qualified review before any hardware decision.
