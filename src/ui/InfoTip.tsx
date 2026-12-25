import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

/** Small "i" button that opens a plain-English explanation near the control.
 *  The popover renders in a body portal: the animated panels keep their own
 *  stacking contexts, which would otherwise paint the canvas zone on top. */
export function InfoTip({ text, label }: { text: string; label?: string }) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState({ top: 0, left: 0 });
  const btnRef = useRef<HTMLButtonElement>(null);
  const popRef = useRef<HTMLDivElement>(null);
  const id = useId();

  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => {
      if (btnRef.current && !btnRef.current.contains(e.target as Node)) setOpen(false);
    };
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('pointerdown', away);
    document.addEventListener('keydown', esc);
    // the panel may scroll away underneath a fixed popover
    const scrolled = () => setOpen(false);
    window.addEventListener('scroll', scrolled, true);
    return () => {
      window.removeEventListener('scroll', scrolled, true);
      document.removeEventListener('pointerdown', away);
      document.removeEventListener('keydown', esc);
    };
  }, [open]);

  // below the button when it fits, else above, always inside the window
  useLayoutEffect(() => {
    const btn = btnRef.current, pop = popRef.current;
    if (!open || !btn || !pop) return;
    const r = btn.getBoundingClientRect();
    const { width, height } = pop.getBoundingClientRect();
    const below = r.bottom + 8;
    setPos({
      top: Math.max(8, below + height <= window.innerHeight - 8 ? below : r.top - 8 - height),
      left: Math.max(8, Math.min(r.left - 12, window.innerWidth - width - 8)),
    });
  }, [open]);

  return (
    <>
      <button
        ref={btnRef} type="button" className="info-btn"
        aria-label={label ? `About ${label}` : 'Explain this'} aria-expanded={open}
        aria-describedby={open ? id : undefined} onClick={() => setOpen((o) => !o)}
      >i</button>
      {open && createPortal(
        <div ref={popRef} id={id} className="info-pop" role="note" style={{ top: pos.top, left: pos.left }}>
          {text}
        </div>,
        document.body,
      )}
    </>
  );
}
