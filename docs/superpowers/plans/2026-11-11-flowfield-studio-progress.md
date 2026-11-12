# Flowfield Studio (v4) — progress and handoff

**Last updated:** 2026-11-12 (WebGPU done). Resume with `claude --continue` from `~/Projects/rpl` (the session's
working directory); the code lives in **`~/Projects/openrpl`**. Design spec:
`docs/superpowers/specs/2026-11-11-flowfield-studio-design.md`.

## The ask

User: improve the app using everything from rocketpropulsionlab.net, with the **flowfield as
the primary system** and much more modularity.

## Committed (on `main` in openrpl)

| Commit | What |
|---|---|
| `6ca65b0` | v4 design spec |
| `63641f6` | Solver v2: body-fitted mesh + conservative axisymmetric FV, export writers |
| `fbdc3ec` | fields, analysis, contour (bell/conical/custom), separation screens, `CaseSpec` |
| `3423e9b` | **Flowfield Studio as primary workspace**: setup modules, WebGL viewer + overlays, playback recorder, results rail, analysis dock (7 tabs), exports. App shell with tabs; old design page → `src/quasi1d/Quasi1DView.tsx`; old `Flowfield2D.tsx` deleted; Synthesis page relabelled |
| `77ff762` | **Studies tab** (`src/studio/studies/`): sweeps over altitude (ISA), NPR, P0, throttle, ε; parallel workers; plateau stop; live gallery on shared colour range; thrust/Isp charts vs 1D; table, CSV, contact-sheet PNG; OPEN → Studio. ISA moved to `src/physics/atmosphere.ts`; Studio altitude chips set Pa and Ta |
| `0673acc` | **WebGPU solver path** (`src/physics2d/gpu/kernels.ts`, `gpuBackend.ts`): WGSL port, per-face flux + per-cell gather, GPU reductions, batched compute passes, CPU f64 time/residual from a per-step ring; startup cross-check vs CPU (20 impulsive steps, scaled max diff < 1e-3, measured ~5e-7) with CPU fallback; recorded in provenance |
| `6c86633` | **Engineering report** (`src/studio/report.ts`, `ReportOverlay.tsx`): EXPORT → report in an in-app iframe overlay; print → PDF or download HTML. Studies tour steps |

Tests: **179/179 passing**, typecheck and build clean (2026-11-12). The GPU path has no Node tests (no WebGPU in Node); it is validated in the browser and by its own startup cross-check.

### Verified in the browser pane (2026-11-12)
- Studio: auto-run startup, presentation mode (Esc exits), all 7 dock tabs render, no console
  errors on clean load.
- Quasi-1D tab renders with the shared case.
- Studies: 2-case altitude sweep ran end to end; gallery, charts, table, UNSETTLED flags at a
  1000-iteration cap; OPEN loaded the 20 km case (Pa 5.47 kPa) into the Studio; stale note shown.
- Report overlay: KPIs, flowfield image, contour and profile SVGs.
- **Not exercised in the browser:** file downloads (PNG/CSV/VTK/video/contact sheet/HTML) —
  writers are unit-tested; the actual download clicks were skipped.

### Key physics results (verified by tests or Node benchmarks)
- Mass flow along the nozzle within **±0.4 %** of 1D choked flow on the body-fitted mesh.
- 2D exit-plane thrust slightly **below** 1D (divergence loss): −2.8 % for the default bell.
- Steady LTS on FAST (22k cells), plume attached: thrust settles by ~6000 iterations
  (~37 s/case in Node); 1000–3000 iterations still carry start-up overshoot. Hence the
  Studies plateau monitor (±0.5 % over 1500 iterations, min 3000) and default cap 8000.
- Transient-mode residual grows during start-up: classifier now reports "Time-accurate run"
  rather than "Diverging" in transient mode.

## Remaining work, in order

1. Stretch: TIC contour via the method of characteristics.
2. Possible polish: default Studio view could fit nozzle + plume instead of the whole domain;
   with the GPU path, FINE could become the default mesh (keep FAST when falling back to CPU);
   GPU FAST throughput is dispatch-bound (~30 dispatches/step) — kernel fusion would help.

### WebGPU validation (browser pane, Apple Metal 3, 2026-11-12)
- Impulsive start, FAST: scaled max diff vs CPU 5e-7 (20 steps), 5e-5 (300 steps); time equal to 5 digits.
- Variants steady / RK3 / Rusanov / minmod / MC / superbee / 1st order / vacuum: all ≤ 1.1e-6.
- Steady 6000 iterations, FAST: thrust and throat mass flow identical to the Node CPU benchmark at
  1000/2000/3000/4000/6000 (21,086 N, 7.857 kg/s at 6000), 1.6 s vs 37 s.
- Throughput: FAST 22k 3,313 steps/s; FINE 54k 2,883; ULTRA 135k 1,655.
- Studies, default altitude sweep 0–30 km (6 cases, FAST): 35 s total in a hidden pane, all cases
  stopped on plateau, throat mass flow within 0.3 % of choked theory, 2D thrust 1.9–2.4 % below 1D.

## Notes and gotchas
- Preview: `.claude/launch.json` lives in `~/Projects/rpl`. Config `openrpl` runs
  `npm --prefix ~/Projects/openrpl run dev -- --port 5175`.
- The browser pane is often **hidden**: workers and timers are throttled (5–100 steps/s).
  Benchmark in Node (`npx vite-node <script>` with absolute imports works).
- The embedded pane blocks `window.open` popups; that is why the report is an in-app overlay.
- After HMR of modules with non-component exports, React can hold stale closures (and logged
  a dev-only `DataCloneError` from React's performance track once). Reload before judging a fix.
- `tsconfig` has `erasableSyntaxOnly`: no parameter properties, enums, or namespaces.
- Studies view stays mounted (hidden) once opened so a sweep keeps running across tabs.
