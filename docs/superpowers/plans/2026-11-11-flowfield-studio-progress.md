# Flowfield Studio (v4) — progress and handoff

**Last updated:** 2026-11-11. Resume with `claude --continue` from `~/Projects/rpl` (the session's
working directory); the code lives in **`~/Projects/openrpl`**. Design spec:
`docs/superpowers/specs/2026-11-11-flowfield-studio-design.md`.

## The ask

User: improve the app using everything from rocketpropulsionlab.net, with the **flowfield as
the primary system** and much more modularity. Reference Flowfield Studio has these pieces:
- **Setup:** modes (2D Euler / viscous / quasi-1D mapped / mesh preview).
- **Solve:** steady or transient, max iters, accuracy, limiter, residual tolerance.
- **Results viewer:** fields including schlieren, log density with a ShockXRay colormap.
- **Toolbar:** Fit Domain / Fit Nozzle, Screenshot, Presentation, Fullscreen.
- **Playback strip** for transient runs.
- **Analysis tabs:** Residuals, Profiles, Verification, Mesh & cost, Boundary conditions,
  Provenance.
- **Stale-result flags.**
- **Exports:** PNG, image sequence, MP4, VTK.
- **Case inputs:** operating point, sizing (thrust / throat / mass flow),
  bell / conical / TIC contours, separation screening, DXF.

## Committed (on `main` in openrpl)

| Commit | What |
|---|---|
| `6ca65b0` | v4 design spec |
| `63641f6` | **Solver v2**: column-wise **body-fitted mesh** (`src/physics2d/mesh.ts`) + conservative axisymmetric FV (`src/physics2d/euler2d.ts`), HLLC/Rusanov, minmod/vanleer/MC/superbee, SSP-RK2/3, transient/steady (local dt), residual history, ramped start, pressure/transmissive far field, total-pressure inlet. Export writers in `src/export/` (zip, VTK rectilinear, DXF, CSV, download). |
| `fbdc3ec` | `src/physics2d/fields.ts` (13 derived fields + scalers), `src/physics2d/analysis.ts` (profiles, exit-plane integrals, convergence classification), `src/physics/contour.ts` (Rao bell / conical / custom, chamber from L*), `src/physics/separation.ts` (Summerfield, Schmucker), `src/studio/case.ts` (CaseSpec, sizing, solveHash, project parse) |

Tests at `fbdc3ec`: **157/157 passing**, build clean.

### Key physics results (verified by tests)
- Mass flow along the nozzle is within **±0.4 %** of 1D choked flow on the body-fitted mesh.
- Things that made it worse, all fixed:
  - Stair-step walls: −7 %.
  - Reservoir cells held at rest: −10 % stagnation-pressure loss through an unsteady
    rarefaction.
  - The ghost-cell immersed-boundary attempt: ±5 %, non-conservative, abandoned.
- 2D exit-plane thrust lands slightly **below** 1D, by the conical divergence loss.
- Nozzle-only steady run converges by more than 3 decades.
- With the plume attached, the steady residual stalls near 10^−1.7. Expected: inviscid shear
  layers are unsteady. The nozzle interior is unaffected.
- The ShockXRay colormap is our own design (black → navy → blue → cyan → white).

## Uncommitted work in progress (on disk, not committed)

Typecheck currently fails. Only two causes:
1. `src/studio/analysis/AnalysisDock.tsx` lines ~182 and ~209. `Seg` is generic and the
   `setState` dispatchers don't infer. Fix: `onChange={(v) => setPWhere(v)}` /
   `onChange={(v) => setProbeField(v)}`, or give `Seg` explicit type args.
2. `src/ui/Flowfield2D.tsx`, the **old** flowfield UI, still uses the old worker protocol.
   Delete it once `StudioView` replaces it.

Files written this session, not yet committed:
- **Solver backend & worker**
  - `src/physics2d/backend.ts`: `SolverBackend` interface + `CpuBackend` wrapping `Sim`.
  - `src/physics2d/sim.worker.ts`: worker protocol v2. Commands: `init` (with `runId`,
    `autoRun`, `backend`), `running`, `step`, `p0`, `speed`, `frame-ready`. It posts
    `ready`/`frame`/`done`/`error`. Frames carry full conserved state
    (ρ, ρu, ρv, E buffers, recycled), residual history, steps/s, and sim rate. It stops on
    convergence (steady) or max iterations.
  - `src/physics2d/gpu/gpuBackend.ts`: **stub**. Always returns
    `{ backend: null, reason }`, so the worker falls back to CPU.
- **Runtime & recording**
  - `src/studio/runtime.ts`: `Runtime` class (main thread). Owns the worker, run IDs (stale
    frames dropped), buffer recycling, and the subscribe/emit listener.
  - `src/studio/recorder.ts` (+ test, passing): stores frames as **(ln ρ, u, v, ln p)** in
    Float16. Raw E would overflow half precision. Memory budget, decimation when full.
- **Viewer**
  - `src/studio/viewer/fieldRenderer.ts`: WebGL2 renderer. Mesh nodes carry index coords;
    the normalized field is uploaded as an R16F texture; GPU bilinear filtering on the
    body-fitted mesh; colormap LUT texture; both half-planes drawn.
  - `src/studio/viewer/overlays.ts`: Canvas2D overlays.
    - Geometry: hatched body, exact wall, axis, mesh lines.
    - Flow: marching-squares isolines (sonic line = Mach-1 isoline), RK2 streamlines with
      chamber and entrainment seeds, vectors.
    - Annotations: probes, line segment, legend, scale bar.
    - Helpers: `sampleField` (bilinear), `fitDomain` lives in Viewer.
  - `src/studio/viewer/Viewer.tsx`: canvas stack + draw pipeline.
    - Frame pipeline: field → range (auto or locked; log / schlieren / diverging) → scaler →
      texture → overlays.
    - Interactions: wheel zoom about the cursor, drag pan (z and r), probe and line tools,
      hover readout, double-click to fit.
    - Exposes `ViewerHandle.compose()` for export. Exports `DisplayState`, `Overlays`,
      `Probe`, `Tool`, `fitDomain`.
- **Styling & controls**
  - `src/studio/colormaps.ts`: turbo, inferno, magma, viridis, **shockxray**, schlieren,
    coolwarm, diverging; LUT cache.
  - `src/studio/studio.css`: workspace grid (setup | viewer | results / dock), presentation
    mode, all component styles. **Not yet imported anywhere.**
  - `src/studio/ui.tsx`: `Section` (persisted accordion), `Seg`, `Num` (unit-scaled
    NumberField), `SliderRow`, `Toggle`; formatters `fmt`, `fmtP`, `fmtF`, `fmtLen`,
    `fmtTime`, `pct`.
  - `src/studio/SetupPanel.tsx`: six modules (01 Engine & operating point, 02 Sizing,
    03 Nozzle & chamber, 04 Mesh, 05 Boundary conditions, 06 Solver) + sticky run bar
    (RUN/RESUME/PAUSE, STEP, RESTART, auto-run toggle, speed). Takes a `RunControls` prop.
- **Analysis**
  - `src/studio/analysis/Chart.tsx`: responsive multi-series SVG chart (nice ticks, log y,
    hover readout) + `ChartLegend`.
  - `src/studio/analysis/AnalysisDock.tsx`: tabs.
    - Residuals: chart + classification + CSV.
    - Profiles: axis / wall / exit / line, 2D vs dashed quasi-1D, CSV.
    - Probes: histories, CSV, clear.
    - Verification: 2D vs 1D mdot (throat and exit), thrust, Isp, exit Mach, momentum/pressure
      split, 2D wall separation screening.
    - Also: Mesh & cost, Boundaries, Provenance.
    - Exports `verification()`, `ProbeTrack`, and `sampleProbes()`. **TODO:** pass run mode,
      so the x-axis is t for transient and steps for steady.
- **Exports**
  - `src/studio/exporters.ts`:
    - Images and video: PNG, PNG-sequence zip, MP4/WebM via MediaRecorder from recorded
      frames.
    - Data: VTK structured grid, field CSV.
    - Case and geometry: project JSON, DXF contour (mm).
  - `src/export/vtk.ts` (+ test, passing): added `writeVtkStructured` (curvilinear grid for
    the body-fitted mesh).
- `src/physics2d/fields.ts`: `computeField(id, s, out?, prims?)` reuses primitives;
  `Primitives` type exported.

## Remaining work, in order

1. **Fix the two typecheck issues** above. Run `npx vitest run src/studio src/export src/physics2d`.
2. **Write `src/studio/ViewerToolbar.tsx`**
   - Field select (from `FIELDS`); selecting a field applies its default colormap and scale.
   - Colormap select, scale (lin/log/auto), range auto/lock.
   - Smooth/flat toggle; overlays menu (mesh, sonic, contours, streamlines, vectors, probes,
     legend, scale bar).
   - Tools: PAN / PROBE / LINE.
   - Fit Domain / Fit Nozzle / Fit Plume, zoom ±.
   - Screenshot, Presentation, Fullscreen, and an Export menu: PNG, PNG sequence, video,
     VTK, field CSV, project JSON, DXF.
3. **Write `src/studio/PlaybackStrip.tsx`**: LIVE vs playback, play/pause, scrubber over
   `Recorder` frames, loop, fps, ms/s clock toggle, recorded memory readout.
4. **Write `src/studio/ResultsRail.tsx`**
   - Run status badge and convergence label.
   - Big numbers: 2D thrust (exit plane) with 1D, mass flow, Isp, exit Mach.
   - Sim time, steps, steps/s, backend.
   - Warnings: 1D separation screens (`resolved.separation`), vacuum clamp, rows across
     throat < 8, stale results, GPU fallback reason.
5. **Write `src/studio/StudioView.tsx` (orchestrator)**
   - State: `Runtime` + `Recorder` in refs; React state for display, view, tool, probes
     (`ProbeTrack[]` in a ref), line, playback.
   - Pipeline: `resolveCase(c)` → `buildMesh(profile, meshSpecOf(c))` → `meshStats` →
     memory estimate (~30 floats × 4 B per cell).
   - On each frame: offer to the recorder, `sampleProbes`, throttle React updates to
     ~15 Hz. The `FlowState` for display is the live frame, or the recorder frame during
     playback.
   - **Stale handling:** compare `solveHash(case)` with `runtime.meta.caseHash`. When
     auto-run is on, restart debounced (~400 ms); otherwise show the stale banner with
     RE-RUN. Throttle changes go to `runtime.setP0` live (no restart).
   - Presentation mode (`.studio.presentation`); Fullscreen API on the viewer element.
6. **Restructure `src/App.tsx`**
   - Tabs: STUDIO (default) | QUASI-1D | STUDIES | REPORT, plus a GENERATE link.
   - One persisted `CaseSpec` (localStorage `openrpl-case-v1`; migrate the old
     `openrpl-workbench-v1` gas/points). Import `studio.css`.
   - Move the old design page into a `Quasi1DView`. It shows the case's contour, and
     "Edit as custom spline" converts it to `family: 'custom'`.
   - Delete `src/ui/Flowfield2D.tsx`.
   - Update `/generate` to write a `CaseSpec` (custom points + gas) instead of the old
     `GENERATED_KEY` format.
7. **Verify in the browser.** Launch config `openrpl`, port 5175. Check:
   - startup blast, ShockXRay density, schlieren
   - steady mode converges
   - Verification tab numbers
   - exports download
   - presentation and fullscreen modes
8. **Commit** (Co-Authored-By line per the session reminder).
9. **Studies tab**: ambient-pressure (also chamber-pressure and throttle) sweep at study
   resolution in a background worker; small-multiple gallery like the user's reference CFD
   image (Mach panels at 101325 → 100 Pa); thrust/Isp/mdot table and chart; PNG + CSV export.
10. **WebGPU backend** in `src/physics2d/gpu/gpuBackend.ts`
    - Port of the same scheme to WGSL compute.
    - dt reduction on the GPU, state readback only for frames.
    - Must match CPU after N steps on a verification case; check in the pane (WebGPU is
      available there: Apple Metal 3).
11. **REPORT tab**: print-ready summary (case, 1D performance, 2D verification, warnings,
    provenance, snapshot) → browser PDF.
12. Update README, the tutorial steps (they target the old Design page), and memory.
13. Stretch: TIC contour via the method of characteristics.

## Notes and gotchas
- Preview: `.claude/launch.json` lives in `~/Projects/rpl`. Config `openrpl` runs
  `npm --prefix ~/Projects/openrpl run dev -- --port 5175`. The pane stops idle servers, so
  re-run `preview_start`.
- In a hidden pane, timers and the worker are throttled (about 5 steps/s). Benchmark in Node
  (vitest scratch tests) instead.
- `tsconfig` has `erasableSyntaxOnly`: no parameter properties, enums, or namespaces.
- `MeshSpec` now requires `exitSpacing`. Tests spread `DEFAULT_MESH`.
- FAST mesh (8 cells/Rt) for the default bell ≈ 30–40k cells; CPU ≈ 150–180 steps/s in Node
  at ~30k cells.
