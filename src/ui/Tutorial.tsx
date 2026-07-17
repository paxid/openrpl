import { useEffect, useState } from 'react';

export interface TourStep {
  target: string | null;   // CSS selector to spotlight; null = centered welcome card
  title: string;
  body: string;
}

export const TOUR_STEPS: TourStep[] = [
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

interface Props { onClose(): void }

export function Tutorial({ onClose }: Props) {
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
