export interface Propellant { id: string; name: string; gamma: number; Tc: number; mw: number }

/**
 * Fixed representative numbers. Pairs that have a table in combustionTable.ts
 * use NASA CEA data instead; these values remain only for older saved cases.
 */
export const PROPELLANTS: Propellant[] = [
  { id: 'lox-rp1', name: 'LOX / RP-1', gamma: 1.22, Tc: 3670, mw: 23.3 },
  { id: 'lox-lh2', name: 'LOX / LH2', gamma: 1.26, Tc: 3540, mw: 13.5 },
  { id: 'lox-ch4', name: 'LOX / CH4', gamma: 1.21, Tc: 3530, mw: 21.4 },
  { id: 'n2o4-mmh', name: 'N2O4 / MMH', gamma: 1.23, Tc: 3400, mw: 22.6 },
  { id: 'n2o-htpb', name: 'N2O / HTPB (hybrid)', gamma: 1.24, Tc: 3100, mw: 26.0 },
  { id: 'lox-eth', name: 'LOX / Ethanol 75%', gamma: 1.21, Tc: 3250, mw: 23.8 },
  { id: 'h2o2-rp1', name: 'H2O2 90% / RP-1', gamma: 1.19, Tc: 2750, mw: 21.8 },
  { id: 'n2o4-udmh', name: 'N2O4 / UDMH', gamma: 1.25, Tc: 3415, mw: 23.6 },
  { id: 'apcp', name: 'APCP (solid)', gamma: 1.18, Tc: 3200, mw: 28.0 },
  { id: 'lox-propane', name: 'LOX / Propane', gamma: 1.21, Tc: 3450, mw: 22.5 },
  { id: 'nto-a50', name: 'N2O4 / Aerozine-50', gamma: 1.22, Tc: 3350, mw: 21.5 },
  { id: 'h2o2-mono', name: 'H2O2 98% (monoprop)', gamma: 1.27, Tc: 1220, mw: 22.1 },
  { id: 'n2h4-mono', name: 'Hydrazine (monoprop)', gamma: 1.27, Tc: 1170, mw: 13.0 },
  { id: 'knsb', name: 'KNSB (sugar)', gamma: 1.14, Tc: 1600, mw: 39.9 },
  { id: 'kndx', name: 'KNDX (sugar)', gamma: 1.13, Tc: 1710, mw: 42.4 },
  { id: 'rcandy', name: 'R-Candy (sorbitol)', gamma: 1.13, Tc: 1650, mw: 41.0 },
  { id: 'n2-cold', name: 'N2 (cold gas)', gamma: 1.40, Tc: 298, mw: 28.0 },
  { id: 'he-cold', name: 'He (cold gas)', gamma: 1.66, Tc: 298, mw: 4.0 },
  { id: 'co2-cold', name: 'CO2 (cold gas)', gamma: 1.29, Tc: 298, mw: 44.0 },
];
