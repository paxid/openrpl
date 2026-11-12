# Flowfield Studio (v4) — progress and handoff

**Last updated:** 2026-11-12. Resume with `claude --continue` from `~/Projects/rpl` (the session's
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
| `6c86633` | **Engineering report** (`src/studio/report.ts`, `ReportOverlay.tsx`): EXPORT → report in an in-app iframe overlay; print → PDF or download HTML. Studies tour steps |

Tests: **179/179 passing**, typecheck and build clean (2026-11-12).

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

1. **WebGPU backend** in `src/physics2d/gpu/gpuBackend.ts` (stub today; worker falls back to
   CPU). Port the same scheme to WGSL compute, dt reduction on the GPU, state readback only for
   frames. Must match CPU after N steps on a verification case; check in the pane (WebGPU is
   available there: Apple Metal 3).
2. Stretch: TIC contour via the method of characteristics.
3. Possible polish: default Studio view could fit nozzle + plume instead of the whole domain;
   report image uses whatever view the Studio shows (WYSIWYG).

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
