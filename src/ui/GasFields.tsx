import { combustionTable, pickGas, TYPICAL_EFFICIENCY, type GasSpec } from '../physics/combustion';
import { PROPELLANTS } from '../physics/propellants';
import { Num } from '../studio/ui';
import { InfoTip } from './InfoTip';

/** Propellant, mixture ratio, gas numbers and efficiency, for Studio and Quasi-1D. */
export function GasFields({ id, gas, P0, onChange }: { id: string; gas: GasSpec; P0: number; onChange(gas: GasSpec): void }) {
  const table = combustionTable(gas.propellant);
  const fromTable = table !== null && gas.of !== undefined;
  // a typed value no longer belongs to the propellant or its mixture ratio
  const custom = (v: Partial<GasSpec>) => onChange({ ...gas, ...v, propellant: 'custom', of: undefined });
  return (
    <>
      <div className="row" data-tour="propellant">
        <span className="lbl"><label htmlFor={id}>Propellant</label>
          <InfoTip label="Propellant" text="Sets the hot gas: γ, combustion temperature and molecular weight. Lighter, hotter gas leaves faster, which is why hydrogen wins on specific impulse. Propellant pairs use NASA CEA equilibrium data; solids, monopropellants and cold gases use fixed typical values." /></span>
        <select id={id} value={gas.propellant} onChange={(e) => onChange(pickGas(e.target.value, P0) ?? { ...gas, propellant: 'custom', of: undefined })}>
          {PROPELLANTS.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          <option value="custom">Custom</option>
        </select>
      </div>
      {fromTable && (
        <Num label="Mixture ratio" value={gas.of!} min={table.ofMin} max={table.ofMax} step={0.1} onCommit={(v) => onChange({ ...gas, of: v })}
          tip="Oxidiser mass burned per unit of fuel mass. It sets how hot and how heavy the exhaust is. The three numbers below follow it, and the chamber pressure." />
      )}
      {table && !fromTable && (
        <p className="note">This case was saved with older, approximate gas values.{' '}
          <button className="chip" onClick={() => onChange(pickGas(gas.propellant, P0)!)}>Use NASA CEA data</button></p>
      )}
      <Num label="γ (Cp/Cv)" value={gas.gamma} min={1.05} max={1.67} step={0.01} onCommit={(gamma) => custom({ gamma })}
        tip={fromTable ? 'Chosen so one fixed gas expands like the reacting CEA exhaust, so it is a little different from the chamber value CEA prints. Type a value to make a custom gas.' : undefined} />
      <Num label="Tc" unit="K" value={gas.Tc} min={200} max={4500} step={10} onCommit={(Tc) => custom({ Tc })} />
      <Num label="Molecular weight" unit="kg/kmol" value={gas.mw} min={2} max={60} step={0.1} onCommit={(mw) => custom({ mw })} />
      <Num label="Efficiency" unit="%" scale={100} value={gas.efficiency ?? 1} min={0.5} max={1} step={1} onCommit={(efficiency) => onChange({ ...gas, efficiency })}
        tip={`Share of the ideal exhaust speed the engine delivers. Ten real engines gave 91 to 98 % of the ideal, so propellant pairs start at ${100 * TYPICAL_EFFICIENCY} %. 100 % is a loss-free engine.`} />
    </>
  );
}
