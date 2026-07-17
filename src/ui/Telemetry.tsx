import type { EngineSolution, Regime } from '../physics/engine';
import { fmtForce, fmtNum, fmtPressure } from './format';
import { InfoTip } from './InfoTip';

const REGIME_COLOR: Record<Regime, string> = {
  'underexpanded': '#58a6ff', 'ideal': '#3fb950', 'overexpanded': '#d29922',
  'shock-in-nozzle': '#f85149', 'unchoked': '#a371f7', 'no-flow': '#7b87a8',
};
const REGIME_LABEL: Record<Regime, string> = {
  'underexpanded': 'Underexpanded', 'ideal': 'Ideally expanded',
  'overexpanded': 'Overexpanded', 'shock-in-nozzle': 'Shock in nozzle',
  'unchoked': 'Unchoked (subsonic)', 'no-flow': 'No flow',
};
const REGIME_EXPLAIN: Record<Regime, string> = {
  'underexpanded': 'Exit pressure above ambient — the plume keeps expanding past the lip. Common at altitude/vacuum.',
  'ideal': 'Exit pressure equals ambient — peak nozzle efficiency for this atmosphere.',
  'overexpanded': 'Exit pressure below ambient — the atmosphere squeezes the jet and reflects oblique shocks: shock diamonds.',
  'shock-in-nozzle': 'Back-pressure pushed a normal shock inside the divergent section; flow leaves subsonic.',
  'unchoked': 'The throat never reaches Mach 1 — this is a venturi, not a rocket. Raise chamber pressure.',
  'no-flow': 'Ambient pressure is at or above chamber pressure. Nothing flows.',
};

interface Props { solution: EngineSolution | null; firing?: boolean }

export function Telemetry({ solution, firing = false }: Props) {
  if (!solution) {
    return (
      <aside className="telemetry" data-tour="telemetry">
        <div className="panel-label">Telemetry</div>
        <div style={{ color: 'var(--muted)', fontSize: 12 }}>
          Fix the geometry to resume the solve.
        </div>
      </aside>
    );
  }
  const s = solution;
  return (
    <aside className="telemetry" data-tour="telemetry">
      <div className="panel-label">Flow regime
        <InfoTip text="How exit pressure compares to the atmosphere. This one comparison decides whether the plume balloons outward, gets squeezed into shock diamonds, or the shock is pushed back inside the nozzle." />
      </div>
      <span className="badge" key={s.regime} style={{ color: REGIME_COLOR[s.regime] }}>
        {REGIME_LABEL[s.regime]}
      </span>
      <div className="regime-note">{REGIME_EXPLAIN[s.regime]}</div>
      {s.separationWarning && (
        <div className="warn">⚠ Pe/Pa &lt; 0.4 — flow separation likely; results unreliable</div>
      )}

      <div className="panel-label">Performance
        <InfoTip text="Thrust: F = ṁ·Ve + (Pe − Pa)·Ae — momentum thrown backward plus a pressure correction at the exit. Specific impulse is fuel efficiency in seconds (thrust per weight of propellant burned per second): ~250 s for solids, ~450 s for hydrogen." />
      </div>
      <div className={`readout primary${firing ? ' live' : ''}`}>
        <div className="k">Thrust</div>
        <div className="v">{fmtForce(s.thrust)}</div>
      </div>
      <div className="readout">
        <div className="k">Specific impulse</div>
        <div className="v">{fmtNum(s.isp, 1)} s</div>
      </div>
      <div className="readout">
        <div className="k">Mass flow</div>
        <div className="v">{fmtNum(s.mdot, 2)} kg/s</div>
      </div>

      <div className="panel-label">Detail
        <InfoTip text="Exit-plane state and figure-of-merit numbers. c* rates the combustion (independent of nozzle); CF rates the nozzle (how much the bell amplifies P0·A*, typically 1.3–1.9); ε is exit area over throat area, which sets exit Mach." />
      </div>
      <div className="readout-grid">
        <div className="readout"><div className="k">c*</div>
          <div className="v">{fmtNum(s.cstar, 0)} m/s</div></div>
        <div className="readout"><div className="k">CF</div>
          <div className="v">{fmtNum(s.cf, 3)}</div></div>
        <div className="readout"><div className="k">Exit Mach</div>
          <div className="v">{fmtNum(s.Me, 2)}</div></div>
        <div className="readout"><div className="k">Exit velocity</div>
          <div className="v">{fmtNum(s.Ve, 0)} m/s</div></div>
        <div className="readout"><div className="k">Exit pressure</div>
          <div className="v" style={{ fontSize: 13 }}>{fmtPressure(s.Pe)}</div></div>
        <div className="readout"><div className="k">Exit temp</div>
          <div className="v">{fmtNum(s.Te, 0)} K</div></div>
        <div className="readout"><div className="k">Expansion ε</div>
          <div className="v">{fmtNum(s.epsilon, 1)}</div></div>
        <div className="readout"><div className="k">Shock at</div>
          <div className="v" style={{ fontSize: 13 }}>
            {s.shockX == null ? '—' : `${fmtNum(1000 * s.shockX, 0)} mm`}
          </div></div>
      </div>
    </aside>
  );
}
