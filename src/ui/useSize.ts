import { useLayoutEffect, useRef, useState } from 'react';

/** Tracks an element's size, so plots are drawn 1:1 and their text never stretches. */
export function useSize<E extends HTMLElement>(minW = 120, minH = 60) {
  const ref = useRef<E>(null);
  const [size, setSize] = useState({ w: 400, h: 160 });
  // measured before first paint, so nothing flashes at the placeholder size
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => {
      const r = el.getBoundingClientRect();
      setSize({ w: Math.max(minW, r.width), h: Math.max(minH, r.height) });
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [minW, minH]);
  return { ref, ...size };
}
