# OpenRPL Engine Workbench Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.
>
> **Execution mode for this project (user-directed):** the orchestrator implements the physics tasks (2–4) inline to retain structural judgment; UI tasks (5–7) may be delegated to subagents — each task below contains the complete code a subagent needs with zero conversation context.

**Goal:** Browser-based 1D isentropic compressible-flow rocket engine simulator with a draggable spline nozzle editor and real-time telemetry (Thrust, Isp, ṁ, c*, CF) across all flow regimes.

**Architecture:** Vite + React + TypeScript SPA. Physics is a pure dependency-free TS module (`src/physics/`) tested with Vitest; React UI consumes it synchronously via `useMemo` on every input change. No backend.

**Tech Stack:** Vite, React 18+, TypeScript (strict), Vitest. No chart/state/styling libraries.

## Global Constraints

- SI units internally everywhere (Pa, K, m, kg/s); display formatting only in UI.
- `src/physics/` must not import React or DOM types.
- Solver must never surface NaN to the UI: invalid geometry or failed solve returns typed error/regime, not garbage numbers.
- g0 = 9.80665, Ru = 8314.462618 J/(kmol·K).
- Dark theme tokens (from design): bg `#0B0E1A`, panel `#11162A`, hairline `#232B47`, text `#DCE3F5`, muted `#7B87A8`, accent (data-emphasis only) `#FFA02E`. Saturated color encodes physics data only — UI chrome stays monochrome navy/slate.
- Commit after every task with a conventional message.

---

### Task 1: Scaffold (Vite + React + TS + Vitest)

**Files:**
- Create: entire Vite scaffold at repo root (`package.json`, `tsconfig*.json`, `vite.config.ts`, `index.html`, `src/main.tsx`, `src/App.tsx`)
- Create: `src/physics/smoke.test.ts` (deleted in Task 2)

**Interfaces:**
- Produces: working `npm run dev`, `npm run build`, `npm test` commands.

- [ ] **Step 1: Scaffold and install**

```bash
cd /Users/Ethan/Projects/rpl
npm create vite@latest . -- --template react-ts
npm install
npm install -D vitest
```

(Scaffolding into a non-empty dir: if the CLI prompts, choose "Ignore files and continue". `docs/` and `.git/` are preserved.)

- [ ] **Step 2: Configure Vitest via vite.config.ts**

Replace `vite.config.ts`:

```ts
/// <reference types="vitest/config" />
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  test: { environment: 'node', include: ['src/**/*.test.ts'] },
});
```

Add to `package.json` scripts: `"test": "vitest run"`.

- [ ] **Step 3: Smoke test** — `src/physics/smoke.test.ts`:

```ts
import { describe, it, expect } from 'vitest';
describe('toolchain', () => { it('runs', () => expect(1 + 1).toBe(2)); });
```

- [ ] **Step 4: Verify** — Run `npm test` (expect: 1 passed), `npm run build` (expect: built with no TS errors).

- [ ] **Step 5: Commit** — `git add -A && git commit -m "chore: scaffold Vite+React+TS with Vitest"`

---

### Task 2: Gas dynamics primitives (`src/physics/gas.ts`)

**Files:**
- Create: `src/physics/gas.ts`, `src/physics/gas.test.ts`
- Delete: `src/physics/smoke.test.ts`

**Interfaces:**
- Produces (exact signatures consumed by Tasks 3–4):
  - `class PhysicsError extends Error`
  - `stagnationTempRatio(gamma: number, M: number): number` — T0/T
  - `stagnationPressureRatio(gamma: number, M: number): number` — P0/P
  - `areaRatio(gamma: number, M: number): number` — A/A*
  - `type Branch = 'subsonic' | 'supersonic'`
  - `machFromAreaRatio(gamma: number, ratio: number, branch: Branch): number`
  - `machFromPressureRatio(gamma: number, p0OverP: number): number`
  - `shockDownstreamMach(gamma: number, M1: number): number`
  - `shockStaticPressureRatio(gamma: number, M1: number): number` — P2/P1
  - `shockStagnationPressureRatio(gamma: number, M1: number): number` — P02/P01
  - `chokedMassFlow(P0: number, T0: number, gamma: number, R: number, Astar: number): number`
  - `const G0 = 9.80665`, `const RU = 8314.462618`

- [ ] **Step 1: Write failing tests** — `src/physics/gas.test.ts`:

```ts
import { describe, it, expect } from 'vitest';
import {
  stagnationTempRatio, stagnationPressureRatio, areaRatio,
  machFromAreaRatio, machFromPressureRatio,
  shockDownstreamMach, shockStaticPressureRatio, shockStagnationPressureRatio,
  chokedMassFlow, PhysicsError,
} from './gas';

// Reference values: NACA 1135 tables, gamma = 1.4
describe('isentropic ratios', () => {
  it('T0/T at M=2 is exactly 1.8', () => {
    expect(stagnationTempRatio(1.4, 2)).toBeCloseTo(1.8, 12);
  });
  it('P0/P at M=2 matches 1.8^3.5', () => {
    expect(stagnationPressureRatio(1.4, 2)).toBeCloseTo(7.8244, 3);
  });
  it('A/A* at M=2 is exactly 1.6875 (0.5 * 1.5^3)', () => {
    expect(areaRatio(1.4, 2)).toBeCloseTo(1.6875, 10);
  });
  it('A/A* at M=1 is 1', () => {
    expect(areaRatio(1.4, 1)).toBeCloseTo(1, 12);
  });
  it('rejects gamma <= 1', () => {
    expect(() => stagnationTempRatio(1.0, 2)).toThrow(PhysicsError);
  });
});

describe('area-Mach inversion', () => {
  it('round-trips the subsonic branch', () => {
    for (const M of [0.05, 0.2, 0.5, 0.9, 0.99]) {
      expect(machFromAreaRatio(1.4, areaRatio(1.4, M), 'subsonic')).toBeCloseTo(M, 8);
    }
  });
  it('round-trips the supersonic branch', () => {
    for (const M of [1.01, 1.5, 2, 4, 8]) {
      expect(machFromAreaRatio(1.22, areaRatio(1.22, M), 'supersonic')).toBeCloseTo(M, 8);
    }
  });
  it('returns 1 at ratio 1 on both branches', () => {
    expect(machFromAreaRatio(1.4, 1, 'subsonic')).toBeCloseTo(1, 9);
    expect(machFromAreaRatio(1.4, 1, 'supersonic')).toBeCloseTo(1, 9);
  });
  it('rejects ratio < 1', () => {
    expect(() => machFromAreaRatio(1.4, 0.8, 'subsonic')).toThrow(PhysicsError);
  });
});

describe('Mach from pressure ratio', () => {
  it('inverts the stagnation pressure ratio', () => {
    expect(machFromPressureRatio(1.4, stagnationPressureRatio(1.4, 2))).toBeCloseTo(2, 8);
    expect(machFromPressureRatio(1.2, stagnationPressureRatio(1.2, 0.3))).toBeCloseTo(0.3, 8);
  });
});

describe('normal shock, gamma=1.4, M1=2 (NACA 1135)', () => {
  it('M2 = 0.57735', () => expect(shockDownstreamMach(1.4, 2)).toBeCloseTo(0.57735, 4));
  it('P2/P1 = 4.5 exactly', () => expect(shockStaticPressureRatio(1.4, 2)).toBeCloseTo(4.5, 10));
  it('P02/P01 = 0.72087', () => expect(shockStagnationPressureRatio(1.4, 2)).toBeCloseTo(0.72087, 4));
  it('is identity at M1=1', () => {
    expect(shockDownstreamMach(1.4, 1)).toBeCloseTo(1, 9);
    expect(shockStagnationPressureRatio(1.4, 1)).toBeCloseTo(1, 9);
  });
});

describe('choked mass flow', () => {
  it('matches hand-computed closed form (air, P0=1MPa, T0=300K, A*=0.01m^2)', () => {
    // mdot = P0 A*/sqrt(T0) * sqrt(g/R) * ((g+1)/2)^(-(g+1)/(2(g-1)))
    //      = 1e4/17.3205 * 0.069843 * 1.2^-3 = 23.336 kg/s
    expect(chokedMassFlow(1e6, 300, 1.4, 287, 0.01)).toBeCloseTo(23.336, 2);
  });
});
```

- [ ] **Step 2: Run to verify failure** — `npm test` → FAIL (module `./gas` not found).

- [ ] **Step 3: Implement** — `src/physics/gas.ts`:

```ts
export const G0 = 9.80665;           // m/s^2
export const RU = 8314.462618;       // J/(kmol K)

export class PhysicsError extends Error {}

export type Branch = 'subsonic' | 'supersonic';

function checkGamma(gamma: number): void {
  if (!(gamma > 1) || !Number.isFinite(gamma)) {
    throw new PhysicsError(`gamma must be finite and > 1, got ${gamma}`);
  }
}

/** T0/T = 1 + (g-1)/2 M^2 */
export function stagnationTempRatio(gamma: number, M: number): number {
  checkGamma(gamma);
  if (M < 0) throw new PhysicsError(`M must be >= 0, got ${M}`);
  return 1 + ((gamma - 1) / 2) * M * M;
}

/** P0/P = (T0/T)^(g/(g-1)) */
export function stagnationPressureRatio(gamma: number, M: number): number {
  return Math.pow(stagnationTempRatio(gamma, M), gamma / (gamma - 1));
}

/** A/A* = (1/M) [ (2/(g+1)) (1 + (g-1)/2 M^2) ]^((g+1)/(2(g-1))) */
export function areaRatio(gamma: number, M: number): number {
  checkGamma(gamma);
  if (!(M > 0)) throw new PhysicsError(`M must be > 0, got ${M}`);
  const e = (gamma + 1) / (2 * (gamma - 1));
  return Math.pow((2 / (gamma + 1)) * stagnationTempRatio(gamma, M), e) / M;
}

/** Invert A/A* -> M on the requested branch via bisection (areaRatio is
 *  strictly decreasing on (0,1] and strictly increasing on [1,inf)). */
export function machFromAreaRatio(gamma: number, ratio: number, branch: Branch): number {
  checkGamma(gamma);
  if (ratio < 1 - 1e-12) throw new PhysicsError(`A/A* must be >= 1, got ${ratio}`);
  if (ratio <= 1) return 1;
  let lo: number, hi: number;
  if (branch === 'subsonic') {
    lo = 1e-10; hi = 1;
  } else {
    lo = 1; hi = 2;
    while (areaRatio(gamma, hi) < ratio) {
      hi *= 2;
      if (hi > 1e6) throw new PhysicsError(`area ratio ${ratio} out of range`);
    }
  }
  for (let i = 0; i < 200; i++) {
    const mid = 0.5 * (lo + hi);
    const f = areaRatio(gamma, mid) - ratio;
    const highSide = branch === 'subsonic' ? f > 0 : f < 0; // side where M is too low
    if (highSide) lo = mid; else hi = mid;
    if (hi - lo < 1e-13 * Math.max(1, hi)) break;
  }
  return 0.5 * (lo + hi);
}

/** M from P0/P (isentropic): M = sqrt( ((P0/P)^((g-1)/g) - 1) * 2/(g-1) ) */
export function machFromPressureRatio(gamma: number, p0OverP: number): number {
  checkGamma(gamma);
  if (p0OverP < 1) throw new PhysicsError(`P0/P must be >= 1, got ${p0OverP}`);
  return Math.sqrt((Math.pow(p0OverP, (gamma - 1) / gamma) - 1) * 2 / (gamma - 1));
}

function checkShockMach(M1: number): void {
  if (M1 < 1) throw new PhysicsError(`shock requires M1 >= 1, got ${M1}`);
}

/** M2 after a normal shock */
export function shockDownstreamMach(gamma: number, M1: number): number {
  checkGamma(gamma); checkShockMach(M1);
  return Math.sqrt(
    (1 + ((gamma - 1) / 2) * M1 * M1) / (gamma * M1 * M1 - (gamma - 1) / 2),
  );
}

/** P2/P1 across a normal shock */
export function shockStaticPressureRatio(gamma: number, M1: number): number {
  checkGamma(gamma); checkShockMach(M1);
  return 1 + (2 * gamma / (gamma + 1)) * (M1 * M1 - 1);
}

/** P02/P01 across a normal shock (Rayleigh-Pitot form) */
export function shockStagnationPressureRatio(gamma: number, M1: number): number {
  checkGamma(gamma); checkShockMach(M1);
  const a = Math.pow(
    ((gamma + 1) / 2 * M1 * M1) / (1 + ((gamma - 1) / 2) * M1 * M1),
    gamma / (gamma - 1),
  );
  const b = Math.pow(
    1 / ((2 * gamma / (gamma + 1)) * M1 * M1 - (gamma - 1) / (gamma + 1)),
    1 / (gamma - 1),
  );
  return a * b;
}

/** Choked mass flow through a sonic throat. */
export function chokedMassFlow(
  P0: number, T0: number, gamma: number, R: number, Astar: number,
): number {
  checkGamma(gamma);
  if (!(P0 > 0 && T0 > 0 && R > 0 && Astar > 0)) {
    throw new PhysicsError('P0, T0, R, Astar must all be > 0');
  }
  return (
    (P0 * Astar / Math.sqrt(T0)) *
    Math.sqrt(gamma / R) *
    Math.pow((gamma + 1) / 2, -(gamma + 1) / (2 * (gamma - 1)))
  );
}
```

- [ ] **Step 4: Verify** — `rm src/physics/smoke.test.ts && npm test` → all gas tests PASS.

- [ ] **Step 5: Commit** — `git add -A && git commit -m "feat: gas dynamics primitives (isentropic, area-Mach, normal shock)"`

---

### Task 3: Geometry (`src/physics/geometry.ts`)

**Files:**
- Create: `src/physics/geometry.ts`, `src/physics/geometry.test.ts`

**Interfaces:**
- Produces (consumed by Task 4 and UI):

```ts
export interface ControlPoint { x: number; r: number }        // meters
export interface Profile {
  x: Float64Array; r: Float64Array; A: Float64Array;          // n samples
  n: number;
  throatIndex: number; xThroat: number;
  Astar: number; Ae: number; epsilon: number;                 // Ae/Astar
}
export type GeometryResult =
  | { ok: true; profile: Profile }
  | { ok: false; error: string };
export function buildProfile(points: ControlPoint[], n?: number): GeometryResult; // n default 300
export function conicalPreset(): ControlPoint[];
export function bellPreset(): ControlPoint[];
```

- [ ] **Step 1: Write failing tests** — `src/physics/geometry.test.ts`:

```ts
import { describe, it, expect } from 'vitest';
import { buildProfile, conicalPreset, bellPreset, ControlPoint } from './geometry';

describe('buildProfile with conical preset', () => {
  const res = buildProfile(conicalPreset());
  it('builds successfully', () => expect(res.ok).toBe(true));
  if (res.ok) {
    const p = res.profile;
    it('throat radius 25mm -> Astar = pi*0.025^2 (0.1% — sampling grid misses the exact knot)', () => {
      const exact = Math.PI * 0.025 * 0.025;
      expect(Math.abs(p.Astar - exact) / exact).toBeLessThan(1e-3);
    });
    it('expansion ratio ~16', () => expect(p.epsilon).toBeGreaterThan(15.5));
    it('throat is interior and near x=0.19', () => {
      expect(p.xThroat).toBeGreaterThan(0.15);
      expect(p.xThroat).toBeLessThan(0.23);
    });
    it('areas are pi r^2', () => {
      for (let i = 0; i < p.n; i += 37) {
        expect(p.A[i]).toBeCloseTo(Math.PI * p.r[i] * p.r[i], 12);
      }
    });
  }
});

describe('validation', () => {
  it('rejects double-throat (W) contours', () => {
    const w: ControlPoint[] = [
      { x: 0, r: 0.06 }, { x: 0.05, r: 0.03 }, { x: 0.1, r: 0.05 },
      { x: 0.15, r: 0.03 }, { x: 0.2, r: 0.06 },
    ];
    const res = buildProfile(w);
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error).toMatch(/throat/i);
  });
  it('rejects converging-only contours (throat at exit)', () => {
    const conv: ControlPoint[] = [
      { x: 0, r: 0.06 }, { x: 0.1, r: 0.05 }, { x: 0.2, r: 0.035 }, { x: 0.3, r: 0.02 },
    ];
    expect(buildProfile(conv).ok).toBe(false);
  });
  it('rejects non-positive radii', () => {
    const bad: ControlPoint[] = [
      { x: 0, r: 0.06 }, { x: 0.1, r: -0.01 }, { x: 0.2, r: 0.02 }, { x: 0.3, r: 0.05 },
    ];
    expect(buildProfile(bad).ok).toBe(false);
  });
  it('rejects fewer than 4 points', () => {
    expect(buildProfile([{ x: 0, r: 1 }, { x: 1, r: 0.5 }, { x: 2, r: 1 }]).ok).toBe(false);
  });
});

describe('monotone interpolation', () => {
  it('does not undershoot the throat knot (no overshoot property)', () => {
    const res = buildProfile(conicalPreset());
    expect(res.ok).toBe(true);
    if (res.ok) {
      const rMin = Math.min(...Array.from(res.profile.r));
      expect(rMin).toBeGreaterThanOrEqual(0.025 - 1e-9);
    }
  });
});

describe('bell preset', () => {
  it('builds with epsilon ~16 and same throat', () => {
    const res = buildProfile(bellPreset());
    expect(res.ok).toBe(true);
    if (res.ok) {
      const exact = Math.PI * 0.025 * 0.025;
      expect(Math.abs(res.profile.Astar - exact) / exact).toBeLessThan(1e-3);
      expect(res.profile.epsilon).toBeGreaterThan(15);
    }
  });
});
```

- [ ] **Step 2: Run to verify failure** — `npm test` → FAIL (module not found).

- [ ] **Step 3: Implement** — `src/physics/geometry.ts`:

```ts
export interface ControlPoint { x: number; r: number }

export interface Profile {
  x: Float64Array; r: Float64Array; A: Float64Array;
  n: number;
  throatIndex: number; xThroat: number;
  Astar: number; Ae: number; epsilon: number;
}

export type GeometryResult =
  | { ok: true; profile: Profile }
  | { ok: false; error: string };

/** Fritsch-Carlson monotone cubic interpolant: no overshoot between knots. */
function monotoneCubic(xs: number[], ys: number[]): (x: number) => number {
  const n = xs.length;
  const h: number[] = [], d: number[] = [];
  for (let i = 0; i < n - 1; i++) {
    h.push(xs[i + 1] - xs[i]);
    d.push((ys[i + 1] - ys[i]) / h[i]);
  }
  const m: number[] = new Array(n);
  m[0] = d[0];
  m[n - 1] = d[n - 2];
  for (let i = 1; i < n - 1; i++) m[i] = d[i - 1] * d[i] <= 0 ? 0 : (d[i - 1] + d[i]) / 2;
  for (let i = 0; i < n - 1; i++) {
    if (d[i] === 0) { m[i] = 0; m[i + 1] = 0; continue; }
    const a = m[i] / d[i], b = m[i + 1] / d[i];
    const s = a * a + b * b;
    if (s > 9) {
      const t = 3 / Math.sqrt(s);
      m[i] = t * a * d[i];
      m[i + 1] = t * b * d[i];
    }
  }
  return (x: number): number => {
    if (x <= xs[0]) return ys[0];
    if (x >= xs[n - 1]) return ys[n - 1];
    let lo = 0, hi = n - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (xs[mid] <= x) lo = mid; else hi = mid;
    }
    const t = (x - xs[lo]) / h[lo];
    const t2 = t * t, t3 = t2 * t;
    return (
      ys[lo] * (2 * t3 - 3 * t2 + 1) +
      m[lo] * h[lo] * (t3 - 2 * t2 + t) +
      ys[lo + 1] * (-2 * t3 + 3 * t2) +
      m[lo + 1] * h[lo] * (t3 - t2)
    );
  };
}

export function buildProfile(points: ControlPoint[], n = 300): GeometryResult {
  if (points.length < 4) return { ok: false, error: 'Need at least 4 control points.' };
  const sorted = [...points].sort((a, b) => a.x - b.x);
  for (let i = 0; i < sorted.length - 1; i++) {
    if (sorted[i + 1].x - sorted[i].x < 1e-6) {
      return { ok: false, error: 'Control points must have distinct x positions.' };
    }
  }
  if (sorted.some((p) => p.r <= 0)) {
    return { ok: false, error: 'Wall radius must be positive everywhere.' };
  }

  const f = monotoneCubic(sorted.map((p) => p.x), sorted.map((p) => p.r));
  const x0 = sorted[0].x, x1 = sorted[sorted.length - 1].x;
  const x = new Float64Array(n), r = new Float64Array(n), A = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    x[i] = x0 + ((x1 - x0) * i) / (n - 1);
    r[i] = f(x[i]);
    A[i] = Math.PI * r[i] * r[i];
  }

  // Throat: global minimum of A. Must be interior.
  let throatIndex = 0;
  for (let i = 1; i < n; i++) if (A[i] < A[throatIndex]) throatIndex = i;
  if (throatIndex === 0 || throatIndex === n - 1) {
    return { ok: false, error: 'Contour must converge to an interior throat and re-expand.' };
  }

  // Exactly one valley: count descending->ascending transitions with tolerance.
  const rMax = Math.max(...Array.from(r));
  const tol = 1e-9 * rMax;
  let valleys = 0;
  let state: -1 | 0 | 1 = 0; // last non-flat direction
  for (let i = 1; i < n; i++) {
    const dr = r[i] - r[i - 1];
    const dir: -1 | 0 | 1 = dr > tol ? 1 : dr < -tol ? -1 : 0;
    if (dir === 0) continue;
    if (state === -1 && dir === 1) valleys++;
    state = dir;
  }
  if (valleys !== 1) {
    return {
      ok: false,
      error: `Contour has ${valleys} throats; quasi-1D flow needs exactly one.`,
    };
  }

  const Astar = A[throatIndex];
  const Ae = A[n - 1];
  return {
    ok: true,
    profile: {
      x, r, A, n, throatIndex, xThroat: x[throatIndex],
      Astar, Ae, epsilon: Ae / Astar,
    },
  };
}

/** Cylindrical chamber, circular-arc convergence, 15deg conical divergent, eps=16. */
export function conicalPreset(): ControlPoint[] {
  return [
    { x: 0.0, r: 0.06 }, { x: 0.10, r: 0.06 }, { x: 0.14, r: 0.048 },
    { x: 0.17, r: 0.028 }, { x: 0.19, r: 0.025 }, { x: 0.21, r: 0.028 },
    { x: 0.30, r: 0.052 }, { x: 0.40, r: 0.078 }, { x: 0.47, r: 0.10 },
  ];
}

/** ~80% bell: fast initial expansion, flattening toward exit, eps=16. */
export function bellPreset(): ControlPoint[] {
  return [
    { x: 0.0, r: 0.06 }, { x: 0.10, r: 0.06 }, { x: 0.14, r: 0.046 },
    { x: 0.175, r: 0.027 }, { x: 0.19, r: 0.025 }, { x: 0.205, r: 0.029 },
    { x: 0.25, r: 0.052 }, { x: 0.32, r: 0.078 }, { x: 0.38, r: 0.093 },
    { x: 0.42, r: 0.10 },
  ];
}
```

- [ ] **Step 4: Verify** — `npm test` → gas + geometry suites PASS.

- [ ] **Step 5: Commit** — `git add -A && git commit -m "feat: spline geometry profile with throat detection and validation"`

---

### Task 4: Engine solver + propellants (`src/physics/engine.ts`, `src/physics/propellants.ts`)

**Files:**
- Create: `src/physics/engine.ts`, `src/physics/engine.test.ts`, `src/physics/propellants.ts`

**Interfaces:**
- Consumes: everything from `gas.ts`, `Profile` from `geometry.ts`.
- Produces:

```ts
export type Regime =
  | 'no-flow' | 'unchoked' | 'shock-in-nozzle'
  | 'overexpanded' | 'ideal' | 'underexpanded';
export interface EngineInputs {
  P0: number; T0: number; gamma: number; mw: number; Pa: number; // SI
}
export interface EngineSolution {
  regime: Regime; separationWarning: boolean;
  thrust: number; isp: number; mdot: number; cstar: number; cf: number;
  Pe: number; Te: number; Me: number; Ve: number; epsilon: number;
  shockX: number | null;
  M: Float64Array; P: Float64Array; T: Float64Array;  // per profile station
}
export function solveEngine(profile: Profile, inp: EngineInputs): EngineSolution;
// propellants.ts:
export interface Propellant { id: string; name: string; gamma: number; Tc: number; mw: number }
export const PROPELLANTS: Propellant[];
```

- [ ] **Step 1: Write failing tests** — `src/physics/engine.test.ts`:

```ts
import { describe, it, expect } from 'vitest';
import { solveEngine } from './engine';
import { buildProfile, conicalPreset } from './geometry';
import {
  areaRatio, machFromAreaRatio, stagnationPressureRatio, stagnationTempRatio,
  shockStaticPressureRatio, chokedMassFlow, G0, RU,
} from './gas';

const geo = buildProfile(conicalPreset());
if (!geo.ok) throw new Error('preset must build');
const profile = geo.profile;

// Canonical LOX/RP-1-class gas
const gas = { gamma: 1.2, T0: 3500, mw: 22 };
const R = RU / gas.mw;
const P0 = 7e6;

// Independent regime boundaries computed from gas.ts primitives
const eps = profile.epsilon;
const MeSup = machFromAreaRatio(gas.gamma, eps, 'supersonic');
const MeSub = machFromAreaRatio(gas.gamma, eps, 'subsonic');
const PeSup = P0 / stagnationPressureRatio(gas.gamma, MeSup);
const PSub = P0 / stagnationPressureRatio(gas.gamma, MeSub);
const PNse = PeSup * shockStaticPressureRatio(gas.gamma, MeSup);

const solve = (Pa: number) => solveEngine(profile, { ...gas, P0, Pa });

describe('regime classification sweep (high Pa -> vacuum)', () => {
  it('no-flow above chamber pressure', () => {
    expect(solve(1.1 * P0).regime).toBe('no-flow');
  });
  it('unchoked between P_sub and P0', () => {
    const s = solve(0.5 * (PSub + P0));
    expect(s.regime).toBe('unchoked');
    // throat stays subsonic
    expect(s.M[profile.throatIndex]).toBeLessThan(1);
  });
  it('normal shock in nozzle between P_nse and P_sub', () => {
    const Pa = 0.5 * (PNse + PSub);
    const s = solve(Pa);
    expect(s.regime).toBe('shock-in-nozzle');
    expect(s.shockX).not.toBeNull();
    expect(s.shockX!).toBeGreaterThan(profile.xThroat);
    expect(s.shockX!).toBeLessThan(profile.x[profile.n - 1]);
    // exit pressure recovers to ambient (within 1%)
    expect(Math.abs(s.Pe - Pa) / Pa).toBeLessThan(0.01);
    // mass conservation at exit: rho_e Ve Ae == mdot
    const rhoE = s.Pe / (R * s.Te);
    expect(rhoE * s.Ve * profile.Ae).toBeCloseTo(s.mdot, 1);
  });
  it('overexpanded between Pe_sup and P_nse', () => {
    expect(solve(0.5 * (PeSup + PNse)).regime).toBe('overexpanded');
  });
  it('ideal at Pe_sup', () => {
    expect(solve(PeSup).regime).toBe('ideal');
  });
  it('underexpanded below Pe_sup, including vacuum', () => {
    expect(solve(0.5 * PeSup).regime).toBe('underexpanded');
    expect(solve(0).regime).toBe('underexpanded');
  });
  it('flags separation deep overexpanded (Pe < 0.4 Pa)', () => {
    const s = solve(PeSup / 0.3); // Pe/Pa = 0.3
    expect(s.regime).toBe('overexpanded');
    expect(s.separationWarning).toBe(true);
  });
});

describe('sea-level acceptance (user-required)', () => {
  const Pa = 101325;
  const s = solve(Pa);
  it('is overexpanded but attached at sea level', () => {
    expect(s.regime).toBe('overexpanded');
    expect(s.separationWarning).toBe(false);
  });
  it('mass flow matches choked closed form exactly', () => {
    expect(s.mdot).toBeCloseTo(chokedMassFlow(P0, gas.T0, gas.gamma, R, profile.Astar), 6);
  });
  it('thrust matches independent momentum + pressure computation', () => {
    const Te = gas.T0 / stagnationTempRatio(gas.gamma, MeSup);
    const Ve = MeSup * Math.sqrt(gas.gamma * R * Te);
    const F = s.mdot * Ve + (PeSup - Pa) * profile.Ae;
    expect(s.thrust).toBeCloseTo(F, 0);
    expect(s.thrust).toBeGreaterThan(0);
  });
  it('Isp is physically plausible (250-330 s)', () => {
    expect(s.isp).toBeGreaterThan(250);
    expect(s.isp).toBeLessThan(330);
  });
  it('c* in 1700-1850 m/s band, CF consistent', () => {
    expect(s.cstar).toBeGreaterThan(1700);
    expect(s.cstar).toBeLessThan(1850);
    expect(s.cf * P0 * profile.Astar).toBeCloseTo(s.thrust, 0);
  });
  it('station arrays are finite and supersonic at exit', () => {
    expect(s.M[profile.n - 1]).toBeCloseTo(MeSup, 4);
    for (let i = 0; i < profile.n; i++) {
      expect(Number.isFinite(s.M[i])).toBe(true);
      expect(Number.isFinite(s.P[i])).toBe(true);
      expect(Number.isFinite(s.T[i])).toBe(true);
    }
  });
});

describe('distribution branch structure when choked-supersonic', () => {
  const s = solve(0); // vacuum
  it('subsonic before throat, M=1 at throat, supersonic after', () => {
    expect(s.M[0]).toBeLessThan(1);
    expect(s.M[profile.throatIndex]).toBeCloseTo(1, 3);
    expect(s.M[profile.n - 1]).toBeGreaterThan(1);
  });
  it('pressure decreases monotonically through the nozzle', () => {
    for (let i = 1; i < profile.n; i++) expect(s.P[i]).toBeLessThanOrEqual(s.P[i - 1] + 1);
  });
});
```

- [ ] **Step 2: Run to verify failure** — `npm test` → FAIL (module not found).

- [ ] **Step 3: Implement** — `src/physics/propellants.ts`:

```ts
export interface Propellant { id: string; name: string; gamma: number; Tc: number; mw: number }

/** Representative CEA-order-of-magnitude combustion properties (editable in UI). */
export const PROPELLANTS: Propellant[] = [
  { id: 'lox-rp1', name: 'LOX / RP-1', gamma: 1.22, Tc: 3670, mw: 23.3 },
  { id: 'lox-lh2', name: 'LOX / LH2', gamma: 1.26, Tc: 3540, mw: 13.5 },
  { id: 'lox-ch4', name: 'LOX / CH4', gamma: 1.21, Tc: 3530, mw: 21.4 },
  { id: 'n2o4-mmh', name: 'N2O4 / MMH', gamma: 1.23, Tc: 3400, mw: 22.6 },
  { id: 'n2o-htpb', name: 'N2O / HTPB (hybrid)', gamma: 1.24, Tc: 3100, mw: 26.0 },
  { id: 'knsb', name: 'KNSB (sugar)', gamma: 1.14, Tc: 1600, mw: 39.9 },
  { id: 'n2-cold', name: 'N2 (cold gas)', gamma: 1.40, Tc: 298, mw: 28.0 },
];
```

and `src/physics/engine.ts`:

```ts
import {
  G0, RU, areaRatio, machFromAreaRatio, machFromPressureRatio,
  stagnationPressureRatio, stagnationTempRatio,
  shockDownstreamMach, shockStaticPressureRatio, shockStagnationPressureRatio,
  chokedMassFlow,
} from './gas';
import type { Profile } from './geometry';

export type Regime =
  | 'no-flow' | 'unchoked' | 'shock-in-nozzle'
  | 'overexpanded' | 'ideal' | 'underexpanded';

export interface EngineInputs {
  P0: number; T0: number; gamma: number; mw: number; Pa: number;
}

export interface EngineSolution {
  regime: Regime; separationWarning: boolean;
  thrust: number; isp: number; mdot: number; cstar: number; cf: number;
  Pe: number; Te: number; Me: number; Ve: number; epsilon: number;
  shockX: number | null;
  M: Float64Array; P: Float64Array; T: Float64Array;
}

const IDEAL_TOL = 1e-3;          // relative window for "ideally expanded"
const SEPARATION_RATIO = 0.4;    // Summerfield: separated if Pe < 0.4 Pa

export function solveEngine(profile: Profile, inp: EngineInputs): EngineSolution {
  const { P0, T0, gamma, mw, Pa } = inp;
  const R = RU / mw;
  const { n, A, Astar, Ae, epsilon, throatIndex, x } = profile;

  const M = new Float64Array(n), P = new Float64Array(n), T = new Float64Array(n);

  const base = {
    epsilon, shockX: null as number | null, M, P, T,
    separationWarning: false,
  };

  // --- Regime 1: no flow -------------------------------------------------
  if (Pa >= P0) {
    P.fill(Math.min(P0, Pa)); T.fill(T0); // M stays 0
    return {
      ...base, regime: 'no-flow',
      thrust: 0, isp: 0, mdot: 0, cstar: 0, cf: 0,
      Pe: Pa, Te: T0, Me: 0, Ve: 0,
    };
  }

  // Critical back-pressures for classification
  const MeSup = machFromAreaRatio(gamma, epsilon, 'supersonic');
  const MeSub = machFromAreaRatio(gamma, epsilon, 'subsonic');
  const PeSup = P0 / stagnationPressureRatio(gamma, MeSup);
  const PSub = P0 / stagnationPressureRatio(gamma, MeSub);
  const PNse = PeSup * shockStaticPressureRatio(gamma, MeSup);

  const fillIsentropic = (
    from: number, to: number, branch: 'subsonic' | 'supersonic',
    AstarEff: number, P0Eff: number,
  ): void => {
    for (let i = from; i <= to; i++) {
      const ratio = Math.max(1, A[i] / AstarEff);
      M[i] = machFromAreaRatio(gamma, ratio, branch);
      P[i] = P0Eff / stagnationPressureRatio(gamma, M[i]);
      T[i] = T0 / stagnationTempRatio(gamma, M[i]);
    }
  };

  const exitState = (Me: number, P0Eff: number) => {
    const Te = T0 / stagnationTempRatio(gamma, Me);
    const Pe = P0Eff / stagnationPressureRatio(gamma, Me);
    const Ve = Me * Math.sqrt(gamma * R * Te);
    return { Me, Te, Pe, Ve };
  };

  // --- Regime 2: unchoked venturi flow ------------------------------------
  if (Pa > PSub) {
    const Me = machFromPressureRatio(gamma, P0 / Pa);
    const AstarEff = Ae / areaRatio(gamma, Me);
    const { Te, Pe, Ve } = exitState(Me, P0);
    const rhoE = Pe / (R * Te);
    const mdot = rhoE * Ve * Ae;
    fillIsentropic(0, n - 1, 'subsonic', AstarEff, P0);
    const thrust = mdot * Ve; // Pe == Pa
    return {
      ...base, regime: 'unchoked',
      thrust, isp: thrust / (mdot * G0), mdot,
      cstar: (P0 * Astar) / mdot, cf: thrust / (P0 * Astar),
      Pe, Te, Me, Ve,
    };
  }

  // From here the throat is sonic.
  const mdot = chokedMassFlow(P0, T0, gamma, R, Astar);
  const cstar = (P0 * Astar) / mdot;

  // --- Regime 3: normal shock inside the divergent section ---------------
  if (Pa > PNse) {
    // Exit pressure as a function of pre-shock Mach M1 (monotone decreasing).
    const exitPressure = (M1: number): { Pe: number; P02: number; Me2: number } => {
      const P02 = P0 * shockStagnationPressureRatio(gamma, M1);
      const Astar2 = Astar * (P0 / P02);          // P01 A1* = P02 A2*
      const ratio2 = Math.max(1, Ae / Astar2);
      const Me2 = machFromAreaRatio(gamma, ratio2, 'subsonic');
      return { Pe: P02 / stagnationPressureRatio(gamma, Me2), P02, Me2 };
    };
    let lo = 1 + 1e-9, hi = MeSup;
    for (let i = 0; i < 120; i++) {
      const mid = 0.5 * (lo + hi);
      if (exitPressure(mid).Pe > Pa) lo = mid; else hi = mid;
    }
    const M1 = 0.5 * (lo + hi);
    const { P02, Me2 } = exitPressure(M1);
    const Astar2 = Astar * (P0 / P02);

    // Shock station: first divergent-section sample with A >= A(M1)
    const As = Astar * areaRatio(gamma, M1);
    let shockIdx = throatIndex + 1;
    while (shockIdx < n - 1 && A[shockIdx] < As) shockIdx++;

    fillIsentropic(0, throatIndex, 'subsonic', Astar, P0);
    fillIsentropic(throatIndex, shockIdx - 1, 'supersonic', Astar, P0);
    // Overwrite throat sample with M=1 branch seam handled by ratio clamp.
    fillIsentropic(shockIdx, n - 1, 'subsonic', Astar2, P02);

    const { Te, Pe, Ve } = exitState(Me2, P02);
    const thrust = mdot * Ve + (Pe - Pa) * Ae;
    return {
      ...base, regime: 'shock-in-nozzle', shockX: x[shockIdx],
      thrust, isp: thrust / (mdot * G0), mdot, cstar, cf: thrust / (P0 * Astar),
      Pe, Te, Me: Me2, Ve,
    };
  }

  // --- Regimes 4-6: full supersonic expansion -----------------------------
  fillIsentropic(0, throatIndex, 'subsonic', Astar, P0);
  fillIsentropic(throatIndex, n - 1, 'supersonic', Astar, P0);
  const { Te, Pe, Ve } = exitState(MeSup, P0);
  const thrust = mdot * Ve + (Pe - Pa) * Ae;

  let regime: Regime;
  if (Math.abs(Pa - PeSup) <= IDEAL_TOL * PeSup) regime = 'ideal';
  else if (Pa > PeSup) regime = 'overexpanded';
  else regime = 'underexpanded';

  return {
    ...base, regime,
    separationWarning: regime === 'overexpanded' && Pe < SEPARATION_RATIO * Pa,
    thrust, isp: thrust / (mdot * G0), mdot, cstar, cf: thrust / (P0 * Astar),
    Pe, Te, Me: MeSup, Ve,
  };
}
```

- [ ] **Step 4: Verify** — `npm test` → all suites PASS (gas, geometry, engine). If the shock-regime exit-pressure assertion fails, check the bisection direction (stronger shock = M1 higher = lower Pe).

- [ ] **Step 5: Commit** — `git add -A && git commit -m "feat: full-regime 1D engine solver with propellant presets"`

---

### Task 5: App shell, state, styles, ControlPanel

**Files:**
- Create: `src/ui/ControlPanel.tsx`, `src/ui/format.ts`, `src/styles.css`
- Modify: `src/App.tsx`, `src/main.tsx` (import `./styles.css`), `index.html` (title)
- Delete: `src/App.css`, `src/index.css`, `src/assets/react.svg`, `public/vite.svg` references

**Interfaces:**
- Consumes: `buildProfile`, presets, `solveEngine`, `PROPELLANTS`.
- Produces: `<ControlPanel inputs={EngineInputs-like state} onChange={...} onPreset={(pts: ControlPoint[]) => void} />`; `fmt` helpers used by Task 7:
  - `fmtPressure(pa: number): string` (auto Pa/kPa/MPa), `fmtForce(n: number): string` (N/kN), `fmtNum(x: number, digits?: number): string`

`src/ui/format.ts`:

```ts
export function fmtNum(x: number, digits = 1): string {
  if (!Number.isFinite(x)) return '—';
  return x.toLocaleString('en-US', {
    minimumFractionDigits: digits, maximumFractionDigits: digits,
  });
}
export function fmtPressure(pa: number): string {
  if (!Number.isFinite(pa)) return '—';
  if (pa >= 1e6) return `${fmtNum(pa / 1e6, 2)} MPa`;
  if (pa >= 1e3) return `${fmtNum(pa / 1e3, 1)} kPa`;
  return `${fmtNum(pa, 0)} Pa`;
}
export function fmtForce(n: number): string {
  if (!Number.isFinite(n)) return '—';
  return n >= 1e4 ? `${fmtNum(n / 1e3, 2)} kN` : `${fmtNum(n, 0)} N`;
}
```

`src/styles.css` (design tokens + layout; color only for data):

```css
:root {
  --bg: #0b0e1a; --panel: #11162a; --line: #232b47;
  --text: #dce3f5; --muted: #7b87a8; --accent: #ffa02e;
  --mono: ui-monospace, 'SF Mono', 'Cascadia Code', Consolas, monospace;
  --sans: 'Inter', system-ui, -apple-system, sans-serif;
}
* { box-sizing: border-box; }
html, body, #root { height: 100%; margin: 0; }
body { background: var(--bg); color: var(--text); font-family: var(--sans); font-size: 14px; }

.workbench { display: grid; height: 100%; grid-template-rows: 48px 1fr;
  grid-template-columns: 250px 1fr 300px;
  grid-template-areas: "head head head" "controls canvas telemetry"; }
.workbench-head { grid-area: head; display: flex; align-items: center; gap: 16px;
  padding: 0 20px; border-bottom: 1px solid var(--line); }
.wordmark { font-family: var(--mono); font-size: 13px; letter-spacing: 0.22em;
  color: var(--text); }
.wordmark span { color: var(--muted); }
.controls { grid-area: controls; border-right: 1px solid var(--line);
  padding: 16px; overflow-y: auto; }
.canvas-zone { grid-area: canvas; display: grid; grid-template-rows: 1fr 168px; min-width: 0; }
.telemetry { grid-area: telemetry; border-left: 1px solid var(--line);
  padding: 16px; overflow-y: auto; }

.panel-label { font-family: var(--mono); font-size: 10px; letter-spacing: 0.18em;
  text-transform: uppercase; color: var(--muted); margin: 18px 0 8px; }
.panel-label:first-child { margin-top: 0; }

.field { display: flex; align-items: center; justify-content: space-between; margin: 6px 0; }
.field label { color: var(--muted); font-size: 12px; }
.field input[type="number"], .controls select {
  width: 110px; background: var(--bg); color: var(--text);
  border: 1px solid var(--line); border-radius: 4px; padding: 5px 8px;
  font-family: var(--mono); font-size: 12px; }
.controls select { width: 100%; }
input[type="range"] { width: 100%; accent-color: var(--muted); }
.slider-value { font-family: var(--mono); font-size: 13px; color: var(--text); }

.preset-row { display: flex; gap: 6px; flex-wrap: wrap; }
.preset-row button { background: transparent; color: var(--muted);
  border: 1px solid var(--line); border-radius: 4px; padding: 5px 10px;
  font-family: var(--mono); font-size: 11px; cursor: pointer; }
.preset-row button:hover { color: var(--text); border-color: var(--muted); }
.preset-row button:focus-visible, .controls :focus-visible {
  outline: 2px solid var(--accent); outline-offset: 1px; }

.readout { border: 1px solid var(--line); border-radius: 6px; padding: 10px 12px; margin: 8px 0; }
.readout .k { font-family: var(--mono); font-size: 10px; letter-spacing: 0.18em;
  text-transform: uppercase; color: var(--muted); }
.readout .v { font-family: var(--mono); font-size: 20px; margin-top: 2px; }
.readout.primary .v { font-size: 28px; color: var(--accent); }
.readout .sub { font-size: 11px; color: var(--muted); font-family: var(--mono); }
.readout-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 0 8px; }
.readout-grid .readout .v { font-size: 15px; }

.badge { display: inline-block; font-family: var(--mono); font-size: 11px;
  letter-spacing: 0.08em; padding: 4px 10px; border-radius: 3px;
  border: 1px solid currentColor; text-transform: uppercase; }
.warn { color: #f85149; font-family: var(--mono); font-size: 11px; margin-top: 8px; }

.charts { display: grid; grid-template-columns: 1fr 1fr 1fr; gap: 1px;
  background: var(--line); border-top: 1px solid var(--line); }
.chart-cell { background: var(--bg); padding: 8px 10px 4px; min-width: 0; }
.chart-cell .k { font-family: var(--mono); font-size: 10px; letter-spacing: 0.18em;
  color: var(--muted); text-transform: uppercase; }

.geometry-canvas { width: 100%; height: 100%; display: block; touch-action: none; }
.geo-error { position: absolute; inset: 0; display: grid; place-items: center;
  background: rgba(11, 14, 26, 0.82); }
.geo-error div { border: 1px solid #f85149; color: #f85149; padding: 14px 22px;
  border-radius: 6px; font-family: var(--mono); font-size: 12px; }
.canvas-wrap { position: relative; min-height: 0; }

@media (prefers-reduced-motion: no-preference) {
  .readout .v { transition: color 120ms linear; }
}
```

`src/App.tsx`:

```tsx
import { useMemo, useState } from 'react';
import { buildProfile, conicalPreset, ControlPoint } from './physics/geometry';
import { solveEngine } from './physics/engine';
import { ControlPanel, GasState } from './ui/ControlPanel';
import { GeometryCanvas } from './ui/GeometryCanvas';
import { Telemetry } from './ui/Telemetry';
import { Charts } from './ui/Charts';

export default function App() {
  const [gas, setGas] = useState<GasState>({
    propellant: 'lox-rp1', gamma: 1.22, Tc: 3670, mw: 23.3,
    P0: 7e6, Pa: 101325,
  });
  const [points, setPoints] = useState<ControlPoint[]>(conicalPreset());

  const geometry = useMemo(() => buildProfile(points), [points]);
  const solution = useMemo(
    () => geometry.ok
      ? solveEngine(geometry.profile, {
          P0: gas.P0, T0: gas.Tc, gamma: gas.gamma, mw: gas.mw, Pa: gas.Pa,
        })
      : null,
    [geometry, gas],
  );

  return (
    <div className="workbench">
      <header className="workbench-head">
        <div className="wordmark">OPENRPL <span>/ ENGINE WORKBENCH</span></div>
      </header>
      <ControlPanel gas={gas} onChange={setGas} onPreset={setPoints} />
      <div className="canvas-zone">
        <div className="canvas-wrap">
          <GeometryCanvas
            points={points} onChange={setPoints}
            geometry={geometry} solution={solution}
          />
          {!geometry.ok && (
            <div className="geo-error"><div>INVALID GEOMETRY — {geometry.error}</div></div>
          )}
        </div>
        <Charts geometry={geometry} solution={solution} />
      </div>
      <Telemetry solution={geometry.ok ? solution : null} />
    </div>
  );
}
```

`src/ui/ControlPanel.tsx`:

```tsx
import { PROPELLANTS } from '../physics/propellants';
import { conicalPreset, bellPreset, ControlPoint } from '../physics/geometry';
import { fmtPressure } from './format';

export interface GasState {
  propellant: string; gamma: number; Tc: number; mw: number;
  P0: number; Pa: number;
}

interface Props {
  gas: GasState;
  onChange(next: GasState): void;
  onPreset(points: ControlPoint[]): void;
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

export function ControlPanel({ gas, onChange, onPreset }: Props) {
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
      <div className="panel-label">Propellant</div>
      <select value={gas.propellant} onChange={(e) => pickPropellant(e.target.value)}>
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

      <div className="panel-label">Chamber pressure</div>
      <input
        type="range" min="0" max="1" step="0.001"
        value={sliderFromP0(gas.P0)} aria-label="Chamber pressure"
        onChange={(e) => set({ P0: p0FromSlider(Number(e.target.value)) })}
      />
      <div className="slider-value">{fmtPressure(gas.P0)}</div>

      <div className="panel-label">Ambient pressure</div>
      <input
        type="range" min="0" max="1" step="0.001"
        value={sliderFromPa(gas.Pa)} aria-label="Ambient pressure"
        onChange={(e) => set({ Pa: paFromSlider(Number(e.target.value)) })}
      />
      <div className="slider-value">{gas.Pa === 0 ? 'VACUUM' : fmtPressure(gas.Pa)}</div>
      <div className="preset-row" style={{ marginTop: 8 }}>
        {ALTITUDES.map((a) => (
          <button key={a.label} onClick={() => set({ Pa: a.pa })}>{a.label}</button>
        ))}
      </div>

      <div className="panel-label">Geometry presets</div>
      <div className="preset-row">
        <button onClick={() => onPreset(conicalPreset())}>Conical 15°</button>
        <button onClick={() => onPreset(bellPreset())}>Bell 80%</button>
      </div>
      <div className="panel-label">Canvas</div>
      <div style={{ color: 'var(--muted)', fontSize: 11, lineHeight: 1.6 }}>
        Drag points to shape the wall. Double-click to add a point.
        Alt-click a point to remove it.
      </div>
    </aside>
  );
}
```

`src/main.tsx` — replace scaffold with:

```tsx
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import './styles.css';

createRoot(document.getElementById('root')!).render(
  <StrictMode><App /></StrictMode>,
);
```

`index.html` — set `<title>OpenRPL Engine Workbench</title>`, remove vite.svg icon link.

- [ ] **Step: stubs so it compiles** — until Tasks 6–7 land, create placeholder `GeometryCanvas`, `Telemetry`, `Charts` returning `null` with the exact prop types listed in their tasks (Task 6/7 replace the bodies).
- [ ] **Step: verify** — `npm test` (physics still green) and `npm run build` (no TS errors).
- [ ] **Step: commit** — `git add -A && git commit -m "feat: workbench shell, control panel, design tokens"`

---

### Task 6: GeometryCanvas (SVG editor + flowfield colormap)

**Files:**
- Create: `src/ui/colormap.ts`, replace stub `src/ui/GeometryCanvas.tsx`

**Interfaces:**
- Consumes: `GeometryResult`, `Profile`, `ControlPoint`, `EngineSolution`.
- Produces:

```tsx
interface Props {
  points: ControlPoint[];
  onChange(points: ControlPoint[]): void;
  geometry: GeometryResult;
  solution: EngineSolution | null;
}
export function GeometryCanvas(props: Props): JSX.Element;
// colormap.ts
export function turbo(t: number): string;  // t in [0,1] -> 'rgb(r,g,b)'
```

`src/ui/colormap.ts` (Google turbo polynomial approximation):

```ts
const clamp255 = (v: number) => Math.max(0, Math.min(255, Math.round(v)));

/** Turbo colormap, t in [0,1]. Returns CSS rgb() string. */
export function turbo(t: number): string {
  const x = Math.max(0, Math.min(1, t));
  const r = 34.61 + x * (1172.33 + x * (-10793.56 + x * (33300.12 + x * (-38394.49 + x * 14825.05))));
  const g = 23.31 + x * (557.33 + x * (1225.33 + x * (-3574.96 + x * (1073.77 + x * 707.56))));
  const b = 27.2 + x * (3211.1 + x * (-15327.97 + x * (27814.0 + x * (-22569.18 + x * 6838.66))));
  return `rgb(${clamp255(r)},${clamp255(g)},${clamp255(b)})`;
}
```

`src/ui/GeometryCanvas.tsx` — complete implementation:

```tsx
import { useCallback, useRef, useState } from 'react';
import type { ControlPoint, GeometryResult } from '../physics/geometry';
import type { EngineSolution } from '../physics/engine';
import { turbo } from './colormap';

interface Props {
  points: ControlPoint[];
  onChange(points: ControlPoint[]): void;
  geometry: GeometryResult;
  solution: EngineSolution | null;
}

const VB_W = 1000, VB_H = 520, PAD = 70;
const M_SCALE_MAX = 5; // Mach value mapped to top of colormap

export function GeometryCanvas({ points, onChange, geometry, solution }: Props) {
  const svgRef = useRef<SVGSVGElement>(null);
  const [drag, setDrag] = useState<number | null>(null);

  // World -> view transform from control-point extents
  const xMin = Math.min(...points.map((p) => p.x));
  const xMax = Math.max(...points.map((p) => p.x));
  const rMax = Math.max(...points.map((p) => p.r), 0.02);
  const kx = (VB_W - 2 * PAD) / Math.max(1e-6, xMax - xMin);
  const ky = (VB_H / 2 - PAD) / (rMax * 1.15);
  const k = Math.min(kx, ky);
  const cy = VB_H / 2;
  const sx = (x: number) => PAD + (x - xMin) * k;
  const sy = (r: number) => cy - r * k;   // top wall; bottom is mirrored

  const toWorld = useCallback((e: { clientX: number; clientY: number }) => {
    const svg = svgRef.current!;
    const pt = new DOMPoint(e.clientX, e.clientY).matrixTransform(
      svg.getScreenCTM()!.inverse(),
    );
    return { x: (pt.x - PAD) / k + xMin, r: Math.abs(cy - pt.y) / k };
  }, [k, xMin, cy]);

  const onPointerMove = (e: React.PointerEvent) => {
    if (drag === null) return;
    const w = toWorld(e);
    const next = points.slice();
    const loX = drag > 0 ? points[drag - 1].x + 2e-3 : points[drag].x;
    const hiX = drag < points.length - 1 ? points[drag + 1].x - 2e-3 : points[drag].x;
    next[drag] = {
      x: drag === 0 || drag === points.length - 1
        ? points[drag].x                             // endpoints keep x
        : Math.min(hiX, Math.max(loX, w.x)),
      r: Math.min(0.25, Math.max(0.004, w.r)),
    };
    onChange(next);
  };

  const onDoubleClick = (e: React.MouseEvent) => {
    const w = toWorld(e);
    if (w.x <= xMin + 1e-3 || w.x >= xMax - 1e-3) return;
    const next = [...points, { x: w.x, r: Math.min(0.25, Math.max(0.004, w.r)) }]
      .sort((a, b) => a.x - b.x);
    onChange(next);
  };

  const removePoint = (i: number, e: React.MouseEvent) => {
    if (!e.altKey || points.length <= 4) return;
    e.stopPropagation();
    onChange(points.filter((_, j) => j !== i));
  };

  const profile = geometry.ok ? geometry.profile : null;

  // Wall path (top + mirrored bottom) from sampled profile
  let wallPath = '', topPath = '', botPath = '';
  if (profile) {
    const top = Array.from({ length: profile.n }, (_, i) =>
      `${sx(profile.x[i]).toFixed(2)},${sy(profile.r[i]).toFixed(2)}`);
    const bot = Array.from({ length: profile.n }, (_, i) =>
      `${sx(profile.x[i]).toFixed(2)},${(2 * cy - sy(profile.r[i])).toFixed(2)}`);
    topPath = `M ${top.join(' L ')}`;
    botPath = `M ${bot.join(' L ')}`;
    wallPath = `M ${top.join(' L ')} L ${bot.reverse().join(' L ')} Z`;
  }

  // Flowfield gradient: one stop every 6 stations, colored by local Mach
  const stops = profile && solution
    ? Array.from({ length: Math.ceil(profile.n / 6) }, (_, j) => {
        const i = Math.min(profile.n - 1, j * 6);
        return {
          off: (i / (profile.n - 1)) * 100,
          color: turbo(solution.M[i] / M_SCALE_MAX),
        };
      })
    : [];

  return (
    <svg
      ref={svgRef} className="geometry-canvas" viewBox={`0 0 ${VB_W} ${VB_H}`}
      onPointerMove={onPointerMove}
      onPointerUp={() => setDrag(null)}
      onDoubleClick={onDoubleClick}
      role="application" aria-label="Nozzle geometry editor"
    >
      <defs>
        <linearGradient
          id="flowmap" gradientUnits="userSpaceOnUse"
          x1={sx(xMin)} x2={sx(xMax)} y1="0" y2="0"
        >
          {stops.map((s, i) => (
            <stop key={i} offset={`${s.off}%`} stopColor={s.color} />
          ))}
        </linearGradient>
        <pattern id="grid" width="40" height="40" patternUnits="userSpaceOnUse">
          <path d="M 40 0 L 0 0 0 40" fill="none" stroke="#161d36" strokeWidth="1" />
        </pattern>
      </defs>

      <rect width={VB_W} height={VB_H} fill="url(#grid)" />

      {profile && solution && solution.regime !== 'no-flow' && (
        <path d={wallPath} fill="url(#flowmap)" opacity="0.9" />
      )}
      {profile && (!solution || solution.regime === 'no-flow') && (
        <path d={wallPath} fill="#1a2138" />
      )}

      {/* wall */}
      {profile && <path d={topPath} fill="none" stroke="#8b96b5" strokeWidth="2" />}
      {profile && <path d={botPath} fill="none" stroke="#8b96b5" strokeWidth="2" />}

      {/* centerline: engineering dash-dot */}
      <line
        x1={PAD - 30} y1={cy} x2={VB_W - PAD + 30} y2={cy}
        stroke="#3d4566" strokeWidth="1" strokeDasharray="18 6 3 6" opacity="0.9"
      />

      {/* throat marker */}
      {profile && (
        <g fontFamily="var(--mono)" fontSize="10" fill="#7b87a8">
          <line
            x1={sx(profile.xThroat)} y1={sy(profile.r[profile.throatIndex]) - 16}
            x2={sx(profile.xThroat)} y2={sy(profile.r[profile.throatIndex]) - 4}
            stroke="#ffa02e" strokeWidth="1.5"
          />
          <text x={sx(profile.xThroat)} y={sy(profile.r[profile.throatIndex]) - 22}
            textAnchor="middle" fill="#ffa02e">
            THROAT ⌀{(2000 * profile.r[profile.throatIndex]).toFixed(1)}mm
          </text>
        </g>
      )}

      {/* shock marker */}
      {profile && solution?.shockX != null && (
        <g>
          <line
            x1={sx(solution.shockX)} y1={cy - 0.98 * k * rMax}
            x2={sx(solution.shockX)} y2={cy + 0.98 * k * rMax}
            stroke="#f85149" strokeWidth="1.5" strokeDasharray="6 4"
          />
          <text
            x={sx(solution.shockX) + 6} y={cy - 0.98 * k * rMax + 12}
            fontFamily="var(--mono)" fontSize="10" fill="#f85149"
          >NORMAL SHOCK</text>
        </g>
      )}

      {/* title block */}
      <g fontFamily="var(--mono)" fontSize="10" fill="#4a5578">
        <text x={VB_W - PAD} y={VB_H - 18} textAnchor="end">
          OPENRPL — SECTION A-A — SCALE AUTO
        </text>
      </g>

      {/* control points */}
      {points.map((p, i) => (
        <circle
          key={i} cx={sx(p.x)} cy={sy(p.r)} r="6"
          fill={drag === i ? '#ffa02e' : '#0b0e1a'}
          stroke={drag === i ? '#ffa02e' : '#8b96b5'} strokeWidth="1.5"
          style={{ cursor: 'grab' }}
          onPointerDown={(e) => {
            (e.target as Element).setPointerCapture(e.pointerId);
            setDrag(i);
          }}
          onClick={(e) => removePoint(i, e)}
        />
      ))}
    </svg>
  );
}
```

- [ ] **Verify:** `npm run build` clean; `npm run dev` + browser check: contour renders with colormap, points drag smoothly, double-click adds, alt-click removes, invalid geometry shows overlay.
- [ ] **Commit:** `git add -A && git commit -m "feat: interactive geometry canvas with flowfield colormap"`

---

### Task 7: Telemetry panel + Charts

**Files:**
- Replace stubs: `src/ui/Telemetry.tsx`, `src/ui/Charts.tsx`

**Interfaces:**
- Consumes: `EngineSolution`, `GeometryResult`, `fmtForce`, `fmtPressure`, `fmtNum`.

`src/ui/Telemetry.tsx`:

```tsx
import type { EngineSolution, Regime } from '../physics/engine';
import { fmtForce, fmtNum, fmtPressure } from './format';

const REGIME_COLOR: Record<Regime, string> = {
  'underexpanded': '#58a6ff', 'ideal': '#3fb950', 'overexpanded': '#d29922',
  'shock-in-nozzle': '#f85149', 'unchoked': '#a371f7', 'no-flow': '#7b87a8',
};
const REGIME_LABEL: Record<Regime, string> = {
  'underexpanded': 'Underexpanded', 'ideal': 'Ideally expanded',
  'overexpanded': 'Overexpanded', 'shock-in-nozzle': 'Shock in nozzle',
  'unchoked': 'Unchoked (subsonic)', 'no-flow': 'No flow',
};

export function Telemetry({ solution }: { solution: EngineSolution | null }) {
  if (!solution) {
    return (
      <aside className="telemetry">
        <div className="panel-label">Telemetry</div>
        <div style={{ color: 'var(--muted)', fontSize: 12 }}>
          Fix the geometry to resume the solve.
        </div>
      </aside>
    );
  }
  const s = solution;
  return (
    <aside className="telemetry">
      <div className="panel-label">Flow regime</div>
      <span className="badge" style={{ color: REGIME_COLOR[s.regime] }}>
        {REGIME_LABEL[s.regime]}
      </span>
      {s.separationWarning && (
        <div className="warn">⚠ Pe/Pa &lt; 0.4 — flow separation likely; results unreliable</div>
      )}

      <div className="panel-label">Performance</div>
      <div className="readout primary">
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

      <div className="panel-label">Detail</div>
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
```

`src/ui/Charts.tsx`:

```tsx
import type { GeometryResult } from '../physics/geometry';
import type { EngineSolution } from '../physics/engine';

interface LineProps {
  xs: Float64Array; ys: Float64Array; color: string; label: string;
  fmt(v: number): string;
}

function LineChart({ xs, ys, color, label, fmt }: LineProps) {
  const W = 300, H = 120, P = 8;
  const n = xs.length;
  let yMax = -Infinity, yMin = Infinity;
  for (let i = 0; i < n; i++) {
    if (ys[i] > yMax) yMax = ys[i];
    if (ys[i] < yMin) yMin = ys[i];
  }
  if (!(yMax > yMin)) { yMax = yMin + 1; }
  const x0 = xs[0], x1 = xs[n - 1];
  const px = (x: number) => P + ((x - x0) / (x1 - x0)) * (W - 2 * P);
  const py = (y: number) => H - P - ((y - yMin) / (yMax - yMin)) * (H - 2 * P);
  const d = Array.from({ length: n }, (_, i) =>
    `${i ? 'L' : 'M'}${px(xs[i]).toFixed(1)},${py(ys[i]).toFixed(1)}`).join(' ');
  return (
    <div className="chart-cell">
      <div className="k">{label} · max {fmt(yMax)}</div>
      <svg viewBox={`0 0 ${W} ${H}`} style={{ width: '100%', display: 'block' }}>
        <path d={d} fill="none" stroke={color} strokeWidth="1.5" />
      </svg>
    </div>
  );
}

export function Charts(
  { geometry, solution }: { geometry: GeometryResult; solution: EngineSolution | null },
) {
  if (!geometry.ok || !solution) return <div className="charts" />;
  const { x } = geometry.profile;
  return (
    <div className="charts">
      <LineChart xs={x} ys={solution.M} color="#58a6ff" label="Mach"
        fmt={(v) => v.toFixed(2)} />
      <LineChart xs={x} ys={solution.P} color="#ffa02e" label="Pressure"
        fmt={(v) => `${(v / 1e6).toFixed(2)} MPa`} />
      <LineChart xs={x} ys={solution.T} color="#f85149" label="Temperature"
        fmt={(v) => `${v.toFixed(0)} K`} />
    </div>
  );
}
```

- [ ] **Verify:** `npm run build` clean; browser: telemetry updates live while dragging sliders; regime badge changes across the Pa sweep; charts track.
- [ ] **Commit:** `git add -A && git commit -m "feat: telemetry readouts, regime badge, station charts"`

---

### Task 8: End-to-end verification + README

**Files:**
- Create: `README.md`

- [ ] **Step 1:** `npm test` — every suite green (gas, geometry, engine).
- [ ] **Step 2:** `npm run build` — clean production build.
- [ ] **Step 3:** Launch dev server via preview tooling; verify visually:
  - Sea-level default: overexpanded badge, thrust ≈ 21–22 kN, Isp ≈ 280 s.
  - Vacuum preset: underexpanded badge, Isp rises to ≈ 300+ s.
  - Drag Pc to minimum at sea level: regime walks overexpanded → shock-in-nozzle (red shock line appears in canvas) → unchoked.
  - Deform nozzle into a W: error overlay appears, telemetry suspends.
- [ ] **Step 4:** Write `README.md`: what it is, physics model summary (regimes, equations), how to run (`npm install && npm run dev`), test (`npm test`), limitations (quasi-1D, perfect gas, fixed thermochem).
- [ ] **Step 5:** Final commit.
