import type { ResolvedCase, CaseSpec } from './case';
import { DEFAULT_CUSTOM_POINTS, FIRING_AREAS, firingAreaOf, type FiringArea } from './case';
import { wallPointsOf } from './wallPoints';
import { useNozzles } from './nozzles';
import { NozzleLibrary } from '../ui/NozzleLibrary';
import type { MeshStats } from '../physics2d/mesh';
import { MESH_PRESETS } from '../physics2d/mesh';
import type { Limiter } from '../physics2d/euler2d';
import type { Speed } from '../physics2d/sim.worker';
import { Section, Seg, Num, SliderRow, Toggle, fmt, fmtP, fmtLen } from './ui';
import { InfoTip } from '../ui/InfoTip';
import { GasFields } from '../ui/GasFields';
import { Icon } from '../ui/Icon';
import { isaAtmosphere } from '../physics/atmosphere';

type Patch = (fn: (c: CaseSpec) => CaseSpec) => void;

const P0_MIN = 2e5, P0_MAX = 3e7;
const logSlider = (v: number, a: number, b: number) => Math.log(v / a) / Math.log(b / a);
const fromLog = (t: number, a: number, b: number) => a * Math.pow(b / a, t);
const paFromSlider = (t: number) => (t <= 0 ? 0 : 100 * Math.pow(2000, t));
const sliderFromPa = (p: number) => (p <= 0 ? 0 : Math.min(1, Math.max(0, Math.log(p / 100) / Math.log(2000))));

/** Standard-atmosphere presets: ambient pressure and temperature together. */
const ALTITUDES = [
  ...[0, 5, 10, 20, 30].map((km) => {
    const a = isaAtmosphere(km * 1000);
    return { label: km === 0 ? 'Sea level' : `${km} km`, pa: a.p, ta: a.T as number | null };
  }),
  { label: 'Vacuum', pa: 0, ta: null as number | null },
];

const RUN_LENGTHS = [
  { v: 0.01, label: '10 ms' }, { v: 0.05, label: '50 ms' }, { v: 0.2, label: '200 ms' }, { v: 0, label: '∞' },
];

export interface RunControls {
  status: 'idle' | 'starting' | 'running' | 'paused' | 'done' | 'error';
  /** finished on its end time or iteration cap: RUN continues instead of restarting */
  canContinue: boolean;
  autoRun: boolean;
  speed: Speed;
  onRun(): void;
  onPause(): void;
  onStep(): void;
  onRestart(): void;
  setAutoRun(v: boolean): void;
  setSpeed(s: Speed): void;
}

export function SetupPanel(
  { c, patch, resolved, stats, memMB, run, shaping, onShape }:
  { c: CaseSpec; patch: Patch; resolved: ResolvedCase; stats: MeshStats | null; memMB: number; run: RunControls; shaping: boolean; onShape(): void },
) {
  const set = <K extends keyof CaseSpec>(key: K, val: Partial<CaseSpec[K]>) =>
    patch((x) => ({ ...x, [key]: { ...(x[key] as object), ...val } }));
  const info = resolved.info;
  const g = c.geometry;
  const s = c.solver;
  // a first custom wall starts from the contour on screen
  const ownWall = () => { const w = wallPointsOf(g, resolved); return w.length ? w : DEFAULT_CUSTOM_POINTS; };
  const running = run.status === 'running';
  const savedCount = useNozzles().length;
  const area = firingAreaOf(c.mesh);

  return (
    <aside className="setup" aria-label="Case setup">
      <div className="setup-scroll" data-tour="setup">
      <Section id="engine" title="Engine and operating point" defaultOpen
        meta={fmtP(c.operating.P0 * c.operating.throttle)}>
        <GasFields id="setup-propellant" gas={c.gas} P0={c.operating.P0} onChange={(gas) => patch((x) => ({ ...x, gas }))} />
        <SliderRow label="Chamber pressure" value={logSlider(c.operating.P0, P0_MIN, P0_MAX)} min={0} max={1} step={0.001}
          display={fmtP(c.operating.P0)} onChange={(t) => set('operating', { P0: fromLog(t, P0_MIN, P0_MAX) })}
          tip="Design chamber stagnation pressure (full throttle). Sizing uses this value." />
        <SliderRow label="Throttle" value={c.operating.throttle} min={0.1} max={1} step={0.01}
          display={`${Math.round(c.operating.throttle * 100)} %, ${fmtP(c.operating.P0 * c.operating.throttle)}`}
          onChange={(v) => set('operating', { throttle: v })}
          tip="Scales the chamber pressure of the run. The running solver follows it live without restarting." />
        <SliderRow label="Ambient pressure" value={sliderFromPa(c.operating.Pa)} min={0} max={1} step={0.001}
          display={c.operating.Pa === 0 ? 'Vacuum' : fmtP(c.operating.Pa)}
          onChange={(t) => set('operating', { Pa: paFromSlider(t) })} />
        <div className="chips">
          {ALTITUDES.map((a) => (
            <button key={a.label} className="chip" aria-pressed={Math.abs(c.operating.Pa - a.pa) < 1}
              onClick={() => set('operating', a.ta === null ? { Pa: a.pa } : { Pa: a.pa, Ta: a.ta })}>{a.label}</button>
          ))}
        </div>
      </Section>

      <Section id="sizing" title="Sizing" meta={info ? `⌀t ${(info.Rt * 2000).toFixed(1)} mm` : undefined}>
        <Seg full value={c.sizing.mode} label="Sizing basis" onChange={(v) => set('sizing', { mode: v })}
          options={[{ v: 'throat', label: 'Throat' }, { v: 'thrust', label: 'Thrust' }, { v: 'mdot', label: 'Mass flow' }]} />
        {c.sizing.mode === 'throat' && (
          <Num label="Throat diameter" unit="mm" scale={1000} value={c.sizing.throatDiameter} min={0.001} max={2} step={0.5}
            onCommit={(v) => set('sizing', { throatDiameter: v })} />
        )}
        {c.sizing.mode === 'thrust' && (
          <Num label="Target thrust" unit="kN" scale={1e-3} value={c.sizing.thrust} min={1} max={1e7} step={0.5}
            onCommit={(v) => set('sizing', { thrust: v })}
            tip="Sizes the throat so the quasi-1D thrust at full throttle and this ambient matches the target." />
        )}
        {c.sizing.mode === 'mdot' && (
          <Num label="Target mass flow" unit="kg/s" value={c.sizing.mdot} min={0.001} max={5000} step={0.1}
            onCommit={(v) => set('sizing', { mdot: v })} />
        )}
        <div className="note">{resolved.sizingNote}</div>
      </Section>

      <Section id="geometry" title="Nozzle and chamber"
        meta={g.family === 'custom' ? 'Custom' : `${g.family === 'bell' ? 'Bell' : 'Conical'}, ε ${fmt(g.expansionRatio, 2)}`}>
        <Seg full value={g.family} label="Contour family"
          onChange={(v) => set('geometry', {
            family: v, customPoints: v === 'custom' ? (g.customPoints ?? ownWall()) : g.customPoints,
          })}
          options={[{ v: 'bell', label: 'Rao bell' }, { v: 'conical', label: 'Conical' }, { v: 'custom', label: 'Custom' }]} />
        <button className="chip" onClick={onShape} aria-pressed={shaping}>Drag the wall by hand</button>
        {g.family !== 'custom' ? (
          <>
            <SliderRow label="Expansion ratio ε" value={Math.log(g.expansionRatio)} min={Math.log(1.5)} max={Math.log(120)} step={0.001}
              display={fmt(g.expansionRatio, 2)} onChange={(t) => set('geometry', { expansionRatio: Math.exp(t) })}
              tip="Exit area over throat area. Bigger ε expands the gas further: more thrust in vacuum, but overexpansion and separation at sea level." />
            {g.family === 'bell' ? (
              <div className="row">
                <span className="lbl">Bell length<InfoTip label="Bell length" text="Rao bell length as a fraction of a 15° cone with the same ε. 80 % is the classic choice." /></span>
                <Seg value={Math.round(g.bellFraction * 100)} label="Bell length"
                  onChange={(v) => set('geometry', { bellFraction: v / 100 })}
                  options={[60, 70, 80, 90].map((v) => ({ v, label: `${v}%` }))} />
              </div>
            ) : (
              <Num label="Half-angle α" unit="°" value={g.conicalAngle} min={5} max={30} step={0.5}
                onCommit={(v) => set('geometry', { conicalAngle: v })} />
            )}
            <Num label="Contraction ratio" value={g.contractionRatio} min={1.3} max={25} step={0.1}
              onCommit={(v) => set('geometry', { contractionRatio: v })}
              tip="Chamber area over throat area." />
            <Num label="Convergent angle" unit="°" value={g.convergentAngle} min={15} max={60} step={1}
              onCommit={(v) => set('geometry', { convergentAngle: v })} />
            <Num label="L*" unit="m" value={g.lstar} min={0.2} max={5} step={0.05}
              onCommit={(v) => set('geometry', { lstar: v })}
              tip="Characteristic length: chamber volume over throat area. Sets the chamber length." />
            <div className="subhead">Throat arcs, in throat radii</div>
            <Num label="Upstream radius" value={g.upstreamRadius} min={0.5} max={3} step={0.05}
              onCommit={(v) => set('geometry', { upstreamRadius: v })} />
            <Num label="Downstream radius" value={g.downstreamRadius} min={0.1} max={2} step={0.01}
              onCommit={(v) => set('geometry', { downstreamRadius: v })} />
          </>
        ) : (
          <div className="note">Your own wall, scaled to the sized throat. Drag its dots in the window or in Quasi-1D.</div>
        )}
        {info && (
          <div className="kv">
            <span className="k">Throat / exit ⌀</span><span className="v">{(info.Rt * 2000).toFixed(1)} / {(info.Re * 2000).toFixed(0)} mm</span>
            <span className="k">Chamber ⌀</span><span className="v">{(info.Rc * 2000).toFixed(0)} mm</span>
            {Number.isFinite(info.thetaN) && (<><span className="k">θn / θe</span><span className="v">{info.thetaN.toFixed(1)}° / {info.thetaE.toFixed(1)}°</span></>)}
            <span className="k">Nozzle length</span><span className="v">{fmtLen(info.nozzleLength)}</span>
            <span className="k">Overall length</span><span className="v">{fmtLen(info.totalLength)}</span>
            <span className="k">L* achieved</span><span className="v">{info.lstar.toFixed(2)} m</span>
          </div>
        )}
        {!resolved.geometry.ok && <div className="note bad">{resolved.geometry.error}</div>}
      </Section>

      <Section id="library" title="Nozzle library" meta={savedCount ? `${savedCount} saved` : 'Starting shapes'}>
        <NozzleLibrary c={c} resolved={resolved} patch={patch} />
      </Section>

      <Section id="area" title="Firing area"
        meta={`${area === 'custom' ? 'Custom' : FIRING_AREAS[area].label}${stats ? `, ${stats.zLength.toFixed(1)} m` : ''}`}>
        <Seg full value={area} label="Firing area size"
          onChange={(v) => { if (v !== 'custom') { const { plumeLength, radialExtent } = FIRING_AREAS[v]; set('mesh', { plumeLength, radialExtent }); } }}
          options={[
            ...(Object.keys(FIRING_AREAS) as FiringArea[]).map((v) => ({ v: v as FiringArea | 'custom', label: FIRING_AREAS[v].label })),
            ...(area === 'custom' ? [{ v: 'custom' as const, label: 'Custom' }] : []),
          ]} />
        <Num label="Length" unit="× L" value={c.mesh.plumeLength} min={0.2} max={60} step={0.5}
          onCommit={(v) => set('mesh', { plumeLength: v })} tip="How far downstream the flow is simulated, in engine lengths (injector to exit)." />
        <Num label="Radius" unit="× r" value={c.mesh.radialExtent} min={1.5} max={80} step={0.5}
          onCommit={(v) => set('mesh', { radialExtent: v })} tip="How far out to the side the flow is simulated, in largest wall radii." />
        <div className="row">
          <span className="lbl">Engine body<InfoTip label="Engine body" text="Nozzle only: a free nozzle with open air around it. Solid block: the engine sits in a wall that ends flat at the exit plane, like a vehicle base." /></span>
          <Seg value={c.mesh.body} label="Engine body" onChange={(v) => set('mesh', { body: v })}
            options={[{ v: 'thin', label: 'Nozzle only' }, { v: 'base', label: 'Solid block' }]} />
        </div>
        {stats && <div className="note">{stats.zLength.toFixed(2)} m long and {(2 * stats.rLength).toFixed(2)} m across, {(stats.cells / 1000).toFixed(0)}k cells. A larger area takes longer to solve.</div>}
      </Section>

      <Section id="mesh" title="Mesh" meta={stats ? `${(stats.cells / 1000).toFixed(1)}k cells` : undefined}>
        <Seg full value={c.mesh.preset} label="Mesh resolution"
          onChange={(v) => set('mesh', { preset: v, ...(v !== 'custom' ? { cellsPerThroatRadius: MESH_PRESETS[v] } : {}) })}
          options={[{ v: 'fast', label: 'Fast' }, { v: 'fine', label: 'Fine' }, { v: 'ultra', label: 'Ultra' }, { v: 'custom', label: 'Custom' }]} />
        {c.mesh.preset === 'custom' && (
          <Num label="Cells per throat radius" value={c.mesh.cellsPerThroatRadius} min={3} max={64} step={1}
            onCommit={(v) => set('mesh', { cellsPerThroatRadius: Math.round(v) })} />
        )}
        <Num label="Exit radial spacing" unit="× Δz" value={c.mesh.exitSpacing} min={0.5} max={4} step={0.1}
          onCommit={(v) => set('mesh', { exitSpacing: v })}
          tip="Radial cell size at the exit plane relative to the axial size. Smaller = more rows inside the nozzle." />
        <Num label="Growth ratio" value={c.mesh.growth} min={1} max={1.15} step={0.005}
          onCommit={(v) => set('mesh', { growth: v })} />
        {stats && (
          <div className="kv">
            <span className="k">Cells (fluid)</span><span className="v">{stats.cells.toLocaleString()} ({stats.fluidCells.toLocaleString()})</span>
            <span className="k">Rows across throat</span><span className="v">{stats.cellsAcrossThroat}</span>
            <span className="k">Finest cell</span><span className="v">{fmtLen(Math.min(stats.dzMin, stats.hrMin))}</span>
            <span className="k">Solver memory</span><span className="v">≈ {memMB.toFixed(0)} MB</span>
          </div>
        )}
      </Section>

      <Section id="bc" title="Boundary conditions" meta={c.bc.start === 'ramp' ? 'Ramp' : 'Impulsive'}>
        <div className="row">
          <span className="lbl">Start<InfoTip label="Start" text="Impulsive: the chamber jumps to full pressure (diaphragm burst). Ramp: chamber pressure rises smoothly over the ramp time (transient runs)." /></span>
          <Seg value={c.bc.start} label="Start type" onChange={(v) => set('bc', { start: v })}
            options={[{ v: 'impulsive', label: 'Impulsive' }, { v: 'ramp', label: 'Ramp' }]} />
        </div>
        {c.bc.start === 'ramp' && (
          <Num label="Ramp time" unit="ms" scale={1000} value={c.bc.rampTime} min={1e-5} max={0.05} step={0.05}
            onCommit={(v) => set('bc', { rampTime: v })} />
        )}
        <Num label="Ambient temperature" unit="K" value={c.operating.Ta} min={150} max={400} step={1}
          onCommit={(v) => set('operating', { Ta: v })} />
        <div className="note">Inlet: total-pressure reservoir at (P0, Tc). Walls: slip (Euler) or no-slip (viscous-lite). Axis: symmetry. Far field: pressure outlet at Pa, ambient inflow.</div>
      </Section>

      <Section id="solver" title="Solver" meta={`${s.flux === 'hllc' ? 'HLLC' : 'Rusanov'}, ${s.mode}`}>
        <div className="row">
          <span className="lbl">Model</span>
          <Seg value={s.model} label="Flow model" onChange={(v) => set('solver', { model: v })}
            options={[{ v: 'euler', label: 'Euler' }, { v: 'viscous', label: 'Viscous-lite' }]} />
        </div>
        {s.model === 'viscous' && (
          <Num label="Effective ν" unit="m²/s" value={s.kinematicViscosity} min={1e-6} max={0.05} step={0.0005}
            onCommit={(v) => set('solver', { kinematicViscosity: v })}
            tip="Physical plus unresolved-mixing viscosity of the operator-split diffusion model. Approximate; not a turbulence model." />
        )}
        <div className="row">
          <span className="lbl">Wall separation<InfoTip label="Wall separation" text="Real exhaust lets go of the wall when a bell is too big for the outside air. On: the flow leaves where measured nozzles do, and air fills the space behind it. Off: it clings to the exit and thrust reads too low. Makes no difference to nozzles that stay attached." /></span>
          <Seg value={s.separation ? 'on' : 'off'} label="Wall separation" onChange={(v) => set('solver', { separation: v === 'on' })}
            options={[{ v: 'on', label: 'On' }, { v: 'off', label: 'Off' }]} />
        </div>
        <div className="row">
          <span className="lbl">Mode<InfoTip label="Mode" text="Transient: time-accurate, shows startup and unsteady structures. Steady: local time stepping drives the residual down; plume shear layers may keep it from converging fully." /></span>
          <Seg value={s.mode} label="Run mode" onChange={(v) => set('solver', { mode: v })}
            options={[{ v: 'transient', label: 'Transient' }, { v: 'steady', label: 'Steady' }]} />
        </div>
        <div className="row">
          <span className="lbl">Flux</span>
          <Seg value={s.flux} label="Flux" onChange={(v) => set('solver', { flux: v })}
            options={[{ v: 'hllc', label: 'HLLC' }, { v: 'rusanov', label: 'Rusanov' }]} />
        </div>
        <div className="row">
          <span className="lbl">Accuracy</span>
          <Seg value={s.order} label="Order" onChange={(v) => set('solver', { order: v })}
            options={[{ v: 1, label: '1st order' }, { v: 2, label: '2nd order' }]} />
        </div>
        <div className="row">
          <label className="lbl" htmlFor="setup-limiter">Limiter</label>
          <select id="setup-limiter" value={s.limiter} onChange={(e) => set('solver', { limiter: e.target.value as Limiter })} disabled={s.order === 1}>
            <option value="minmod">minmod (robust)</option>
            <option value="vanleer">van Leer</option>
            <option value="mc">MC</option>
            <option value="superbee">superbee (sharp)</option>
          </select>
        </div>
        <div className="row">
          <span className="lbl">Time integration</span>
          <Seg value={s.rk} label="Runge-Kutta" onChange={(v) => set('solver', { rk: v })}
            options={[{ v: 2, label: 'SSP-RK2' }, { v: 3, label: 'SSP-RK3' }]} />
        </div>
        <Num label="CFL" value={s.cfl} min={0.05} max={0.9} step={0.05} onCommit={(v) => set('solver', { cfl: v })} />
        {s.mode === 'transient' ? (
          <>
            <div className="row">
              <span className="lbl">Run length<InfoTip label="Run length" text="How much simulated time to compute. Real nozzle start-ups take a few milliseconds; the plume needs roughly 1 ms per pass through the domain to settle. ∞ keeps running until you pause. After a run finishes, Continue adds the same length again." /></span>
              <Seg value={RUN_LENGTHS.some((r) => r.v === s.endTime) ? s.endTime : -1} label="Run length"
                onChange={(v) => { if (v >= 0) set('solver', { endTime: v }); }}
                options={[...RUN_LENGTHS, ...(RUN_LENGTHS.some((r) => r.v === s.endTime) ? [] : [{ v: -1, label: 'Custom' }])]} />
            </div>
            {s.endTime > 0 && (
              <Num label="End time" unit="ms" scale={1000} value={s.endTime} min={0.0001} max={10} step={1}
                onCommit={(v) => set('solver', { endTime: v })} />
            )}
          </>
        ) : (
          <Num label="Max iterations" value={s.maxIters} min={10} max={10_000_000} step={1000}
            onCommit={(v) => set('solver', { maxIters: Math.round(v) })} />
        )}
        {s.mode === 'steady' && (
          <Num label="Residual target" unit="decades" value={s.tolOrders} min={1} max={10} step={0.5}
            onCommit={(v) => set('solver', { tolOrders: v })} />
        )}
        <div className="row">
          <span className="lbl">Execution<InfoTip label="Execution" text="Auto uses the WebGPU solver when the browser offers it (typically 20–60× faster) and the CPU worker otherwise. Every GPU run is first checked against the CPU solver; on any mismatch it falls back to the CPU. Provenance records the path used." /></span>
          <Seg value={s.backend} label="Backend" onChange={(v) => set('solver', { backend: v })}
            options={[{ v: 'auto', label: 'Auto' }, { v: 'gpu', label: 'GPU' }, { v: 'cpu', label: 'CPU' }]} />
        </div>
      </Section>

      </div>

      <div className="setup-foot">
        <div className="run-buttons">
          {running
            ? <button className="btn" onClick={run.onPause}><Icon name="pause" />Pause</button>
            : <button className="btn primary" onClick={run.onRun} disabled={!resolved.geometry.ok}>
                <Icon name="play" />
                {run.canContinue ? 'Continue' : run.status === 'idle' || run.status === 'done' || run.status === 'error' ? 'Run' : 'Resume'}
              </button>}
          <button className="btn" onClick={run.onStep} disabled={running || run.status === 'idle'}>Step</button>
          <button className="btn" onClick={run.onRestart} disabled={!resolved.geometry.ok}>Restart</button>
        </div>
        <div className="row">
          <Toggle label="Auto-run on change" checked={run.autoRun} onChange={run.setAutoRun} />
          <Seg value={run.speed} label="Solver speed" onChange={run.setSpeed}
            options={[{ v: 1, label: '1×' }, { v: 2, label: '2×' }, { v: 4, label: '4×' }]} />
        </div>
      </div>
    </aside>
  );
}
