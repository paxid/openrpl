import { PROPELLANTS } from '../physics/propellants';
import {
  conicalPreset, bellPreset, vacuumBellPreset, compactPreset,
  dualBellPreset, longConicalPreset, microPreset, type ControlPoint,
} from '../physics/geometry';
import { fmtPressure } from './format';
import { InfoTip } from './InfoTip';

export interface GasState {
  propellant: string; gamma: number; Tc: number; mw: number;
  P0: number; Pa: number;
}

interface Props {
  gas: GasState;
  onChange(next: GasState): void;
  onPreset(points: ControlPoint[]): void;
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

export function ControlPanel(
  { gas, onChange, onPreset, firing, canFire, onFire, onAbort,
    throttle, onThrottle, burnTime, onBurnTime }: Props,
) {
  const set = (patch: Partial<GasState>) => onChange({ ...gas, ...patch });

  const pickPropellant = (id: string) => {
    const p = PROPELLANTS.find((q) => q.id === id);
    if (p) set({ propellant: id, gamma: p.gamma, Tc: p.Tc, mw: p.mw });
    else set({ propellant: 'custom' });
  };

  const num = (key: 'gamma' | 'Tc' | 'mw', min: number, max: number) => ({
    value: gas[key],
    onChange: (e: React.ChangeEvent<HTMLInputElement>) => {
      const v = Number(e.target.value);
      if (Number.isFinite(v)) {
        set({ [key]: Math.min(max, Math.max(min, v)), propellant: 'custom' });
      }
    },
  });

  return (
    <aside className="controls">
      <div className="panel-label">Static fire
        <InfoTip text="Runs a simulated test-stand firing: the feed valve ramps up, the chamber pressurizes, the throat chokes, and thrust holds for the burn time you set. ABORT jumps straight to cutoff. The thrust trace includes representative ~1% combustion roughness, like real stand data." />
      </div>
      <button
        className={`fire-btn${firing ? ' firing' : ''}`}
        disabled={!canFire} data-tour="fire"
        onClick={firing ? onAbort : onFire}
      >
        {firing ? 'ABORT' : 'FIRE'}
      </button>
      <div className="field" style={{ marginTop: 10 }}>
        <label>Burn time</label>
        <span className="slider-value">{burnTime.toFixed(0)} s</span>
      </div>
      <input
        type="range" min="2" max="30" step="1" value={burnTime}
        aria-label="Burn time"
        onChange={(e) => onBurnTime(Number(e.target.value))}
      />

      <div className="panel-label">Throttle
        <InfoTip text="Scales the feed pressure into the chamber (10–100%). Thrust follows almost linearly. Drag it while the 2D flowfield runs and the simulation responds live — deep throttle at sea level can push the shock back inside the nozzle." />
      </div>
      <input
        type="range" min="0.1" max="1" step="0.01" value={throttle}
        aria-label="Throttle"
        onChange={(e) => onThrottle(Number(e.target.value))}
      />
      <div className="slider-value">{Math.round(throttle * 100)}%
        <span style={{ color: 'var(--muted)', fontSize: 11 }}>
          {' '}· Pc {fmtPressure(gas.P0 * throttle)}
        </span>
      </div>

      <div className="panel-label">Propellant
        <InfoTip text="Sets the three gas properties the whole simulation runs on: γ (how springy the gas is when compressed), Tc (combustion temperature), and M (molecular weight — lighter gas leaves faster, which is why hydrogen wins on efficiency)." />
      </div>
      <select
        value={gas.propellant} data-tour="propellant"
        onChange={(e) => pickPropellant(e.target.value)}
      >
        {PROPELLANTS.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        <option value="custom">Custom</option>
      </select>
      <div className="field">
        <label>γ (Cp/Cv)</label>
        <input type="number" step="0.01" min="1.05" max="1.7" {...num('gamma', 1.05, 1.67)} />
      </div>
      <div className="field">
        <label>Tc [K]</label>
        <input type="number" step="10" min="200" max="4500" {...num('Tc', 200, 4500)} />
      </div>
      <div className="field">
        <label>M [kg/kmol]</label>
        <input type="number" step="0.1" min="2" max="60" {...num('mw', 2, 60)} />
      </div>

      <div className="panel-label">Chamber pressure
        <InfoTip text="Pressure of the hot gas in the chamber (Pc). More pressure shoves more mass through the throat, so thrust scales almost linearly with it. Real engines run ~1 MPa (hobby motors) to ~30 MPa (Raptor)." />
      </div>
      <input
        type="range" min="0" max="1" step="0.001" data-tour="pc"
        value={sliderFromP0(gas.P0)} aria-label="Chamber pressure"
        onChange={(e) => set({ P0: p0FromSlider(Number(e.target.value)) })}
      />
      <div className="slider-value">{fmtPressure(gas.P0)}</div>

      <div className="panel-label">Ambient pressure
        <InfoTip text="The atmosphere outside. It pushes back on the exhaust and subtracts (Pe − Pa)·Ae from thrust — every engine performs best in vacuum. It also decides the plume shape: squeezed diamonds at sea level, a free balloon in space." />
      </div>
      <input
        type="range" min="0" max="1" step="0.001" data-tour="pa"
        value={sliderFromPa(gas.Pa)} aria-label="Ambient pressure"
        onChange={(e) => set({ Pa: paFromSlider(Number(e.target.value)) })}
      />
      <div className="slider-value">{gas.Pa === 0 ? 'VACUUM' : fmtPressure(gas.Pa)}</div>
      <div className="preset-row" style={{ marginTop: 8 }}>
        {ALTITUDES.map((a) => (
          <button key={a.label} onClick={() => set({ Pa: a.pa })}>{a.label}</button>
        ))}
      </div>

      <div className="panel-label">Geometry presets
        <InfoTip text="Starting contours to edit from. Conical is the simple classic; a bell turns the flow gradually for less divergence loss. Big expansion ratios (ε) suit vacuum; small ones suit sea level — too big down low and the flow separates." />
      </div>
      <div className="preset-row">
        <button onClick={() => onPreset(conicalPreset())}>Conical 15°</button>
        <button onClick={() => onPreset(bellPreset())}>Bell 80%</button>
        <button onClick={() => onPreset(vacuumBellPreset())}>Vac bell ε40</button>
        <button onClick={() => onPreset(compactPreset())}>Compact ε4</button>
        <button onClick={() => onPreset(dualBellPreset())}>Dual bell ε25</button>
        <button onClick={() => onPreset(longConicalPreset())}>Long cone ε25</button>
        <button onClick={() => onPreset(microPreset())}>Micro ⌀8mm</button>
      </div>
      <div className="panel-label">Canvas</div>
      <div style={{ color: 'var(--muted)', fontSize: 11, lineHeight: 1.6 }}>
        Drag points to shape the wall. Double-click to add a point.
        Alt-click a point to remove it.
      </div>
    </aside>
  );
}
