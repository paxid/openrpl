import { PROPELLANTS } from '../physics/propellants';
import {
  conicalPreset, bellPreset, vacuumBellPreset, compactPreset,
  dualBellPreset, longConicalPreset, microPreset, type ControlPoint,
} from '../physics/geometry';
import { fmtPressure } from './format';
import { InfoTip } from './InfoTip';
import { Num, SliderRow } from '../studio/ui';

export interface GasState {
  propellant: string; gamma: number; Tc: number; mw: number;
  P0: number; Pa: number;
}

interface Props {
  gas: GasState;
  onChange(next: GasState): void;
  onPreset(points: ControlPoint[]): void;
  /** set while a starting shape has replaced a wall that can be put back */
  onUndoPreset?: () => void;
  firing: boolean;
  canFire: boolean;
  onFire(): void;
  onAbort(): void;
  throttle: number;           // 0.1 .. 1
  onThrottle(v: number): void;
  burnTime: number;           // seconds of mainstage burn
  onBurnTime(v: number): void;
}

// Chamber pressure slider: log scale 0.1 -> 30 MPa
const P0_MIN = 1e5, P0_MAX = 3e7;
const p0FromSlider = (v: number) => P0_MIN * Math.pow(P0_MAX / P0_MIN, v);
const sliderFromP0 = (p: number) =>
  Math.log(Math.min(P0_MAX, Math.max(P0_MIN, p)) / P0_MIN) / Math.log(P0_MAX / P0_MIN);

// Ambient slider: 0 = hard vacuum, else log 100 Pa -> 200 kPa
const paFromSlider = (v: number) => (v <= 0 ? 0 : 100 * Math.pow(2000, v));
const sliderFromPa = (p: number) =>
  p <= 0 ? 0 : Math.min(1, Math.max(0, Math.log(p / 100) / Math.log(2000)));

const ALTITUDES = [
  { label: 'Sea level', pa: 101325 },
  { label: '10 km', pa: 26436 },
  { label: '25 km', pa: 2549 },
  { label: 'Vacuum', pa: 0 },
];

const SHAPES: { label: string; make(): ControlPoint[] }[] = [
  { label: 'Conical 15°', make: conicalPreset }, { label: 'Bell 80 %', make: bellPreset },
  { label: 'Vacuum bell ε 40', make: vacuumBellPreset }, { label: 'Compact ε 4', make: compactPreset },
  { label: 'Dual bell ε 25', make: dualBellPreset }, { label: 'Long cone ε 25', make: longConicalPreset },
  { label: 'Micro ⌀ 8 mm', make: microPreset },
];

export function ControlPanel(
  { gas, onChange, onPreset, onUndoPreset, firing, canFire, onFire, onAbort,
    throttle, onThrottle, burnTime, onBurnTime }: Props,
) {
  const set = (patch: Partial<GasState>) => onChange({ ...gas, ...patch });

  const setGas = (key: 'gamma' | 'Tc' | 'mw', v: number) => set({ [key]: v, propellant: 'custom' });

  const pickPropellant = (id: string) => {
    const p = PROPELLANTS.find((q) => q.id === id);
    if (p) set({ propellant: id, gamma: p.gamma, Tc: p.Tc, mw: p.mw });
    else set({ propellant: 'custom' });
  };

  return (
    <aside className="setup" aria-label="Engine controls">
      <div className="setup-scroll"><div className="setup-pad">
        <h2 className="subhead">Gas</h2>
        <div className="row" data-tour="propellant">
          <span className="lbl"><label htmlFor="q1d-propellant">Propellant</label>
            <InfoTip label="Propellant" text="Sets the three gas properties the whole simulation runs on: γ (how springy the gas is when compressed), Tc (combustion temperature), and M (molecular weight: lighter gas leaves faster, which is why hydrogen wins on efficiency)." /></span>
          <select id="q1d-propellant" value={gas.propellant} onChange={(e) => pickPropellant(e.target.value)}>
            {PROPELLANTS.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            <option value="custom">Custom</option>
          </select>
        </div>
        <Num label="γ (Cp/Cv)" value={gas.gamma} min={1.05} max={1.67} step={0.01} onCommit={(v) => setGas('gamma', v)} />
        <Num label="Tc" unit="K" value={gas.Tc} min={200} max={4500} step={10} onCommit={(v) => setGas('Tc', v)} />
        <Num label="Molecular weight" unit="kg/kmol" value={gas.mw} min={2} max={60} step={0.1} onCommit={(v) => setGas('mw', v)} />

        <h2 className="subhead">Operating point</h2>
        <div data-tour="pc">
          <SliderRow label="Chamber pressure" value={sliderFromP0(gas.P0)} min={0} max={1} step={0.001}
            display={fmtPressure(gas.P0)} onChange={(v) => set({ P0: p0FromSlider(v) })}
            tip="Pressure of the hot gas in the chamber (Pc). More pressure shoves more mass through the throat, so thrust scales almost linearly with it. Real engines run from about 1 MPa (hobby motors) to 30 MPa (Raptor)." />
        </div>
        <SliderRow label="Throttle" value={throttle} min={0.1} max={1} step={0.01}
          display={`${Math.round(throttle * 100)} %, ${fmtPressure(gas.P0 * throttle)}`} onChange={onThrottle}
          tip="Scales the feed pressure into the chamber (10–100 %). Thrust follows almost linearly. Drag it while the 2D flowfield runs and the simulation responds live: deep throttle at sea level can push the shock back inside the nozzle." />
        <div data-tour="pa">
          <SliderRow label="Ambient pressure" value={sliderFromPa(gas.Pa)} min={0} max={1} step={0.001}
            display={gas.Pa === 0 ? 'Vacuum' : fmtPressure(gas.Pa)} onChange={(v) => set({ Pa: paFromSlider(v) })}
            tip="The atmosphere outside. It pushes back on the exhaust and subtracts (Pe − Pa)·Ae from thrust, so every engine performs best in vacuum. It also decides the plume shape: squeezed diamonds at sea level, a free balloon in space." />
          <div className="chips">
            {ALTITUDES.map((a) => (
              <button key={a.label} className="chip" aria-pressed={Math.abs(gas.Pa - a.pa) < 1} onClick={() => set({ Pa: a.pa })}>{a.label}</button>
            ))}
          </div>
        </div>

        <h2 className="subhead">Starting shapes
          <InfoTip label="Starting shapes" text="Contours to edit from. Conical is the simple classic; a bell turns the flow gradually for less divergence loss. Big expansion ratios (ε) suit vacuum and small ones suit sea level: too big down low and the flow separates." /></h2>
        <div className="chips">
          {SHAPES.map((s) => <button key={s.label} className="chip" onClick={() => onPreset(s.make())}>{s.label}</button>)}
          {onUndoPreset && <button className="chip on" onClick={onUndoPreset}>Undo shape change</button>}
        </div>
        <p className="note">Drag a point to shape the wall. Double-click to add one, Alt-click to remove one.
          With the keyboard, Tab to a point, then use the arrow keys, Enter to add and Delete to remove.</p>
      </div></div>

      <div className="setup-foot">
        <SliderRow label="Burn time" value={burnTime} min={2} max={30} step={1} display={`${burnTime.toFixed(0)} s`} onChange={onBurnTime}
          tip="Fire runs a simulated test-stand firing: the feed valve ramps up, the chamber pressurizes, the throat chokes, and thrust holds for this long. Abort jumps straight to cutoff. The thrust trace includes representative 1 % combustion roughness, like real stand data." />
        <button className={`btn fire-btn ${firing ? '' : 'fire'}`} disabled={!canFire} data-tour="fire" onClick={firing ? onAbort : onFire}>
          {firing ? 'Abort' : 'Fire'}
        </button>
      </div>
    </aside>
  );
}
