import { useEffect, useLayoutEffect, useRef, useState } from 'react';

export interface TourStep {
  target: string | null;   // CSS selector to spotlight; null = centered welcome card
  title: string;
  body: string;
}

export const QUASI1D_STEPS: TourStep[] = [
  {
    target: null,
    title: 'OpenRPL',
    body: 'This is a live rocket-engine simulator. Everything on screen (thrust, temperatures, the plume) is computed from compressible-flow physics as you move things. This one-minute tour shows you the controls.',
  },
  {
    target: '[data-tour="canvas"]',
    title: 'Your engine, in cross-section',
    body: 'Drag the dots to reshape the chamber and nozzle, and the physics updates instantly. Double-click adds a point, Alt-click removes one. Colors show gas speed: violet is slow, orange is Mach 3+. The pinch in the middle is the throat, where the gas hits exactly the speed of sound.',
  },
  {
    target: '[data-tour="propellant"]',
    title: "What's burning",
    body: 'The propellant and mixture ratio set three numbers from NASA combustion data: temperature Tc, molecular weight M, and γ (how springy the gas is). Lighter, hotter gas leaves faster, which is why hydrogen engines top the efficiency charts. Type over any of the three to make a custom gas.',
  },
  {
    target: '[data-tour="pc"]',
    title: 'Chamber pressure',
    body: 'The push behind everything. Slide it low and watch the flow regime fall apart. A nozzle stops working when there is not enough pressure to keep the throat choked.',
  },
  {
    target: '[data-tour="pa"]',
    title: 'The atmosphere outside',
    body: 'Try the buttons: Sea level squeezes the plume into shock diamonds; Vacuum lets it balloon freely and thrust rises. A nozzle is only perfectly matched at one altitude.',
  },
  {
    target: '[data-tour="telemetry"]',
    title: 'Performance',
    body: 'Thrust and specific impulse (fuel efficiency, in seconds) are the headline numbers. The lamp at the top names the flow regime. Tap the small i buttons anywhere for a plain-English explanation of each value.',
  },
  {
    target: '[data-tour="charts"]',
    title: 'Along the engine',
    body: 'Mach, pressure, and temperature at every station from injector face to exit lip. Watch pressure collapse and speed rise through the throat. The fourth chart records thrust during a firing, like a test stand.',
  },
  {
    target: '[data-tour="fire"]',
    title: 'Light it',
    body: 'Fire runs a static-fire sequence: the valve ramps, the chamber fills, a shock sweeps out of the nozzle, and thrust holds until cutoff. Press it as soon as this tour closes.',
  },
];

export const STUDIO_STEPS: TourStep[] = [
  {
    target: null,
    title: 'OpenRPL Studio',
    body: 'A 2D axisymmetric CFD workbench for rocket nozzles and plumes. You define a case on the left, the solver runs in the background, and the flowfield, diagnostics, and verification against quasi-1D theory update live. This tour takes a minute.',
  },
  {
    target: '[data-tour="setup"]',
    title: 'Case setup',
    body: 'Eight sections define the run: propellant and operating point, sizing, nozzle contour (Rao bell, conical, or your own spline), a library of nozzles you save by name, firing area, mesh, boundary conditions, and solver settings. With auto-run on, any change restarts the solve; the throttle slider drives the running solver live.',
  },
  {
    target: '[data-tour="vbar"]',
    title: 'What the window shows',
    body: 'Pick any of 13 fields (density with the ShockXRay colormap and schlieren show shocks best), colormaps and log scales, and overlays like the sonic line and streamlines. Export saves PNG, video, VTK for ParaView, CSV, projects, and DXF.',
  },
  {
    target: '[data-tour="tools"]',
    title: 'Tools',
    body: 'Probe places points that record pressure, Mach and temperature over time. Line samples a profile between two clicks. Shape puts dots on the nozzle wall: drag them, and the simulation reruns when you let go. The rest frame the nozzle, the plume or the full firing area.',
  },
  {
    target: '[data-tour="stage"]',
    title: 'The flowfield',
    body: 'The nozzle wall is drawn hatched, with open air around it. Scroll to zoom, drag to pan, double-click to return to the plume. Firing area on the left sets how far the simulation reaches. Hover anywhere for the local value. The startup blast, shock diamonds, and Mach disk all come out of the equations.',
  },
  {
    target: '[data-tour="playback"]',
    title: 'Playback',
    body: 'Every run is recorded. Leave Live to scrub or replay the startup frame by frame, switch fields on recorded frames, and export the playback as video.',
  },
  {
    target: '[data-tour="results"]',
    title: 'The solver checks itself',
    body: 'Each needle compares the 2D flow with quasi-1D theory. They rest at the stop, then swing onto the green band as the engine lights. Below them: warnings about separation, coarse throat resolution and stale results, then run status.',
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
    body: 'Pick the parameter, its range, and how many cases. Each case runs the steady solver until thrust and mass flow stop changing. Fast meshes are fine for comparing plume shapes; several cases solve in parallel on separate CPU cores.',
  },
  {
    target: '[data-tour="study-bar"]',
    title: 'Gallery display',
    body: 'Every thumbnail shares one colour range, so the same colour means the same value in every case. Switch the field (try density on a log scale to see shock cells), then export a contact sheet PNG or the results table as CSV.',
  },
  {
    target: '[data-tour="study-gallery"]',
    title: 'Results',
    body: 'Thumbnails update live while cases run. Below them: thrust and Isp against the swept value, with the quasi-1D prediction dashed for comparison, and a table with separation screening. Open in Studio loads any case back for a closer look.',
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
    // centred, so a panel footer pinned to the bottom edge cannot cover it
    const fits = el.getBoundingClientRect().height < window.innerHeight * 0.8;
    el.scrollIntoView({ block: fits ? 'center' : 'start' });
    const update = () => setRect(el.getBoundingClientRect());
    update();
    window.addEventListener('resize', update);
    window.addEventListener('scroll', update, true);
    return () => {
      window.removeEventListener('resize', update);
      window.removeEventListener('scroll', update, true);
    };
  }, [step.target]);

  const cardRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      if (e.key === 'Tab') { // keep focus on the card: the page behind it is dimmed
        const stops = [...(cardRef.current?.querySelectorAll('button') ?? [])];
        const at = stops.indexOf(document.activeElement as HTMLButtonElement);
        const to = e.shiftKey ? (at <= 0 ? stops.length - 1 : at - 1) : (at + 1) % stops.length;
        stops[to]?.focus();
        e.preventDefault();
      }
      if (e.key === 'ArrowRight' && !last) setI((n) => n + 1);
      if (e.key === 'ArrowLeft' && i > 0) setI((n) => n - 1);
    };
    document.addEventListener('keydown', key);
    return () => document.removeEventListener('keydown', key);
  }, [i, last, onClose]);

  // focus moves into the tour, and back to where it was when the tour closes
  const nextRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    nextRef.current?.focus();
    return () => before?.focus?.();
  }, []);

  // Back disappears on the first step; do not drop focus on the page behind
  useEffect(() => {
    if (document.activeElement === document.body) nextRef.current?.focus();
  }, [i]);

  // Card placement: beside the spotlight wherever the card really fits. A target
  // that fills the screen gets the card over its lower edge.
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);
  useLayoutEffect(() => {
    const card = cardRef.current;
    if (!card) return;
    const { offsetWidth: w, offsetHeight: h } = card;
    const W = window.innerWidth, H = window.innerHeight, gap = 18, edge = 14;
    const fit = (v: number, max: number) => Math.min(Math.max(edge, v), Math.max(edge, max - edge));
    if (!rect) { setPos({ top: fit((H - h) / 2, H - h), left: fit((W - w) / 2, W - w) }); return; }
    const alongX = fit(rect.left, W - w), alongY = fit(rect.top, H - h);
    if (rect.bottom + gap + h + edge <= H) setPos({ top: rect.bottom + gap, left: alongX });
    else if (rect.top - gap - h >= edge) setPos({ top: rect.top - gap - h, left: alongX });
    else if (rect.right + gap + w + edge <= W) setPos({ top: alongY, left: rect.right + gap });
    else if (rect.left - gap - w >= edge) setPos({ top: alongY, left: rect.left - gap - w });
    else setPos({ top: H - h - edge, left: fit(rect.left + (rect.width - w) / 2, W - w) });
  }, [rect, i]);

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
      <div className="tour-card" ref={cardRef} style={pos ?? { opacity: 0 }} role="dialog" aria-modal="true" aria-label={step.title}>
        <h2 className="tour-title">{step.title}</h2>
        <p className="tour-body">{step.body}</p>
        <div className="tour-nav">
          <span className="tour-count">{i + 1} of {TOUR_STEPS.length}</span>
          <span className="spacer" />
          {!last && <button className="chip" onClick={onClose}>Skip tour</button>}
          {i > 0 && <button className="chip" onClick={() => setI(i - 1)}>Back</button>}
          <button ref={nextRef} className="chip on" onClick={last ? onClose : () => setI(i + 1)}>{last ? 'Done' : 'Next'}</button>
        </div>
      </div>
    </div>
  );
}
