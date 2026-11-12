import { useEffect, useState } from 'react';

export interface TourStep {
  target: string | null;   // CSS selector to spotlight; null = centered welcome card
  title: string;
  body: string;
}

export const QUASI1D_STEPS: TourStep[] = [
  {
    target: null,
    title: 'OpenRPL',
    body: 'This is a live rocket-engine simulator. Everything on screen — thrust, temperatures, the plume — is computed from compressible-flow physics as you move things. This one-minute tour shows you the controls.',
  },
  {
    target: '[data-tour="canvas"]',
    title: 'Your engine, in cross-section',
    body: 'Drag the dots to reshape the chamber and nozzle — the physics updates instantly. Double-click adds a point, Alt-click removes one. Colors show gas speed: dark blue is slow, orange is Mach 3+. The pinch in the middle is the throat, where the gas hits exactly the speed of sound.',
  },
  {
    target: '[data-tour="propellant"]',
    title: "What's burning",
    body: 'Each preset sets three numbers: combustion temperature Tc, molecular weight M, and γ (how springy the gas is). Lighter, hotter gas leaves faster — that is why hydrogen engines top the efficiency charts. Edit any field to make a custom gas.',
  },
  {
    target: '[data-tour="pc"]',
    title: 'Chamber pressure',
    body: 'The push behind everything. Slide it low and watch the flow regime fall apart — a nozzle stops working when there is not enough pressure to keep the throat choked.',
  },
  {
    target: '[data-tour="pa"]',
    title: 'The atmosphere outside',
    body: 'Try the buttons: Sea level squeezes the plume into shock diamonds; Vacuum lets it balloon freely and thrust rises. A nozzle is only perfectly matched at one altitude.',
  },
  {
    target: '[data-tour="telemetry"]',
    title: 'Telemetry',
    body: 'Thrust and specific impulse (fuel efficiency, in seconds) are the headline numbers. The badge names the flow regime. Tap the small i buttons anywhere for a plain-English explanation of each value.',
  },
  {
    target: '[data-tour="charts"]',
    title: 'Along the engine',
    body: 'Mach, pressure, and temperature at every station from injector face to exit lip — watch pressure collapse and speed rise through the throat. The fourth chart records thrust during a firing, like a test stand.',
  },
  {
    target: '[data-tour="fire"]',
    title: 'Light it',
    body: 'FIRE runs a static-fire sequence: the valve ramps, the chamber fills, a shock sweeps out of the nozzle, and thrust holds until cutoff. Press it as soon as this tour closes.',
  },
];

export const STUDIO_STEPS: TourStep[] = [
  {
    target: null,
    title: 'OpenRPL Flowfield Studio',
    body: 'A 2D axisymmetric CFD workbench for rocket nozzles and plumes. You define a case on the left, the solver runs in the background, and the flowfield, diagnostics, and verification against quasi-1D theory update live. This tour takes a minute.',
  },
  {
    target: '[data-tour="setup"]',
    title: 'Case setup',
    body: 'Six modules define the run: propellant and operating point, sizing, nozzle contour (Rao bell, conical, or your own spline), mesh, boundary conditions, and solver settings. With auto-run on, any change restarts the solve; the throttle slider drives the running solver live.',
  },
  {
    target: '[data-tour="vbar"]',
    title: 'Viewer controls',
    body: 'Pick any of 13 fields (density with the ShockXRay colormap and schlieren show shocks best), colormaps and log scales, overlays like the sonic line and streamlines, and tools: PROBE places point probes, LINE samples a profile between two clicks. EXPORT saves PNG, video, VTK for ParaView, CSV, projects, and DXF.',
  },
  {
    target: '[data-tour="stage"]',
    title: 'The flowfield',
    body: 'The engine body is drawn hatched; the mesh follows the wall exactly. Scroll to zoom, drag to pan, double-click to fit. Hover anywhere for the local value. The startup blast, shock diamonds, and Mach disk all come out of the equations.',
  },
  {
    target: '[data-tour="playback"]',
    title: 'Playback',
    body: 'Every run is recorded. Leave LIVE to scrub or replay the startup frame by frame, switch fields on recorded frames, and export the playback as video.',
  },
  {
    target: '[data-tour="results"]',
    title: 'Results and diagnostics',
    body: 'Thrust and mass flow integrated over the 2D exit plane, compared with quasi-1D theory, plus run status and warnings: separation screening, coarse throat resolution, stale results.',
  },
  {
    target: '[data-tour="dock"]',
    title: 'Analysis',
    body: 'Residual history and convergence, profiles along the axis, wall, and exit plane against the 1D solution, probe histories, the full verification table, mesh cost, boundary conditions, and provenance for every run.',
  },
];

export const STUDIES_STEPS: TourStep[] = [
  {
    target: null,
    title: 'Parameter studies',
    body: 'One run answers one question. A study runs the current case several times, changing a single input (altitude, pressure ratio, chamber pressure, throttle, or expansion ratio), so you can see how the plume and the performance respond.',
  },
  {
    target: '[data-tour="study-setup"]',
    title: 'Define the sweep',
    body: 'Pick the parameter, its range, and how many cases. Each case runs the steady solver until thrust and mass flow stop changing. FAST meshes are fine for comparing plume shapes; several cases solve in parallel on separate CPU cores.',
  },
  {
    target: '[data-tour="study-bar"]',
    title: 'Gallery display',
    body: 'Every thumbnail shares one colour range, so the same colour means the same value in every case. Switch the field (try density on a log scale to see shock cells), then export a contact sheet PNG or the results table as CSV.',
  },
  {
    target: '[data-tour="study-gallery"]',
    title: 'Results',
    body: 'Thumbnails update live while cases run. Below them: thrust and Isp against the swept value, with the quasi-1D prediction dashed for comparison, and a table with separation screening. OPEN loads any case back into the Studio for a closer look.',
  },
];

interface Props { onClose(): void; steps?: TourStep[] }

export function Tutorial({ onClose, steps = STUDIO_STEPS }: Props) {
  const TOUR_STEPS = steps;
  const [i, setI] = useState(0);
  const [rect, setRect] = useState<DOMRect | null>(null);
  const step = TOUR_STEPS[i];
  const last = i === TOUR_STEPS.length - 1;

  useEffect(() => {
    if (!step.target) { setRect(null); return; }
    const el = document.querySelector(step.target);
    if (!el) { setRect(null); return; }
    el.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    const update = () => setRect(el.getBoundingClientRect());
    update();
    const settle = setTimeout(update, 350); // re-measure after smooth scroll
    window.addEventListener('resize', update);
    window.addEventListener('scroll', update, true);
    return () => {
      clearTimeout(settle);
      window.removeEventListener('resize', update);
      window.removeEventListener('scroll', update, true);
    };
  }, [step.target]);

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      if (e.key === 'ArrowRight' && !last) setI((n) => n + 1);
      if (e.key === 'ArrowLeft' && i > 0) setI((n) => n - 1);
    };
    document.addEventListener('keydown', key);
    return () => document.removeEventListener('keydown', key);
  }, [i, last, onClose]);

  // Card placement: under the spotlight when there is room, else above; centered otherwise.
  const cardW = 330, cardH = 190, pad = 14;
  let cardStyle: React.CSSProperties;
  if (rect) {
    const below = rect.bottom + pad + cardH < window.innerHeight;
    cardStyle = {
      top: below ? rect.bottom + pad : Math.max(pad, rect.top - pad - cardH),
      left: Math.min(Math.max(pad, rect.left), window.innerWidth - cardW - pad),
    };
  } else {
    cardStyle = { top: '50%', left: '50%', transform: 'translate(-50%, -50%)' };
  }

  return (
    <div className="tour" aria-live="polite">
      {rect ? (
        <div
          className="tour-spot"
          style={{
            top: rect.top - 6, left: rect.left - 6,
            width: rect.width + 12, height: rect.height + 12,
          }}
        />
      ) : (
        <div className="tour-dim" />
      )}
      <div className="tour-card" style={cardStyle} role="dialog" aria-label={step.title}>
        <div className="tour-count">{i + 1} / {TOUR_STEPS.length}</div>
        <div className="tour-title">{step.title}</div>
        <div className="tour-body">{step.body}</div>
        <div className="tour-nav">
          <button className="tour-skip" onClick={onClose}>Skip tour</button>
          <span style={{ flex: 1 }} />
          {i > 0 && <button onClick={() => setI(i - 1)}>Back</button>}
          {last
            ? <button className="tour-next" onClick={onClose}>Done</button>
            : <button className="tour-next" onClick={() => setI(i + 1)}>Next</button>}
        </div>
      </div>
    </div>
  );
}
