import type { EngineSolution, Regime } from '../physics/engine';
import { fmtForce, fmtNum, fmtPressure } from './format';
import { InfoTip } from './InfoTip';

const REGIME_COLOR: Record<Regime, string> = {
  'underexpanded': 'var(--info)', 'ideal': 'var(--good)', 'overexpanded': 'var(--warn)',
  'shock-in-nozzle': 'var(--bad)', 'unchoked': 'var(--s4)', 'no-flow': 'var(--edge)',
};
const REGIME_LABEL: Record<Regime, string> = {
  'underexpanded': 'Underexpanded', 'ideal': 'Ideally expanded',
  'overexpanded': 'Overexpanded', 'shock-in-nozzle': 'Shock in nozzle',
  'unchoked': 'Unchoked (subsonic)', 'no-flow': 'No flow',
};
const REGIME_EXPLAIN: Record<Regime, string> = {
  'underexpanded': 'Exit pressure is above ambient, so the plume keeps expanding past the lip. Common at altitude/vacuum.',
  'ideal': 'Exit pressure equals ambient: peak nozzle efficiency for this atmosphere.',
  'overexpanded': 'Exit pressure is below ambient, so the atmosphere squeezes the jet into shock diamonds.',
  'shock-in-nozzle': 'Back-pressure pushed a normal shock inside the divergent section; flow leaves subsonic.',
  'unchoked': 'The throat never reaches Mach 1, so this is a venturi and not a rocket. Raise the chamber pressure.',
  'no-flow': 'Ambient pressure is at or above chamber pressure. Nothing flows.',
};

interface Props { solution: EngineSolution | null; firing?: boolean; separation?: boolean }

export function Telemetry({ solution, firing = false, separation = true }: Props) {
  if (!solution) {
    return (
      <aside className="results" aria-label="Performance" data-tour="telemetry">
        <h2 className="subhead">Performance</h2>
        <p className="note">Fix the geometry to resume the solve.</p>
      </aside>
    );
  }
  const s = solution;
  return (
    <aside className="results" aria-label="Performance" data-tour="telemetry">
      <div className="row status-row">
        <span className="status" role="status" style={{ ['--lamp' as string]: REGIME_COLOR[s.regime] }}><i />{REGIME_LABEL[s.regime]}</span>
        <InfoTip label="flow regime" text="How exit pressure compares to the atmosphere. This one comparison decides whether the plume balloons outward, gets squeezed into shock diamonds, or the shock is pushed back inside the nozzle." />
      </div>
      <p className="note">{REGIME_EXPLAIN[s.regime]}</p>
      {s.separated ? (
        <p className="note bad">The bell is too big for this ambient pressure: the flow should leave the wall near area ratio {fmtNum(s.separated.areaRatio, 1)}. {separation
          ? 'Thrust and specific impulse count the nozzle only up to there; the exit figures assume it stays attached.'
          : `Wall separation is off in Studio, so these figures assume it stays attached. A real nozzle would make about ${fmtForce(s.separated.thrust)}.`}</p>
      ) : s.separationWarning && (
        <p className="note bad">Pe/Pa is below 0.4, close to where the flow starts to leave the wall. Treat these results with care.</p>
      )}

      <h2 className="subhead">Performance
        <InfoTip label="Performance" text="Thrust: F = ṁ·Ve + (Pe − Pa)·Ae, momentum thrown backward plus a pressure correction at the exit. Specific impulse is fuel efficiency in seconds (thrust per weight of propellant burned per second): about 250 s for solids, 450 s for hydrogen." /></h2>
      <div className={`headline${firing ? ' live' : ''}`}><span>Thrust</span><strong>{fmtForce(s.thrust)}</strong></div>
      <div className="headline small"><span>Specific impulse</span><strong>{fmtNum(s.isp, 1)} s</strong></div>
      <div className="headline small"><span>Mass flow</span><strong>{fmtNum(s.mdot, 2)} kg/s</strong></div>

      <h2 className="subhead">Exit and efficiency
        <InfoTip label="Exit and efficiency" text="Exit-plane state and figure-of-merit numbers. c* rates the combustion (independent of nozzle); CF rates the nozzle (how much the bell amplifies P0·A*, typically 1.3–1.9); ε is exit area over throat area, which sets exit Mach." /></h2>
      <div className="kv">
        <span className="k">c*</span><span className="v">{fmtNum(s.cstar, 0)} m/s</span>
        <span className="k">CF</span><span className="v">{fmtNum(s.cf, 3)}</span>
        <span className="k">Exit Mach</span><span className="v">{fmtNum(s.Me, 2)}</span>
        <span className="k">Exit velocity</span><span className="v">{fmtNum(s.Ve, 0)} m/s</span>
        <span className="k">Exit pressure</span><span className="v">{fmtPressure(s.Pe)}</span>
        <span className="k">Exit temperature</span><span className="v">{fmtNum(s.Te, 0)} K</span>
        <span className="k">Expansion ratio ε</span><span className="v">{fmtNum(s.epsilon, 1)}</span>
        <span className="k">Shock at</span><span className="v">{s.shockX == null ? 'No shock' : `${fmtNum(1000 * s.shockX, 0)} mm`}</span>
      </div>
    </aside>
  );
}
