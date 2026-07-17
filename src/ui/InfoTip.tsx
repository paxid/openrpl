import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

/** Small "i" button that opens a plain-English explanation near the control.
 *  The popover renders in a body portal: the animated panels keep their own
 *  stacking contexts, which would otherwise paint the canvas zone on top. */
export function InfoTip({ text }: { text: string }) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState({ top: 0, left: 0 });
  const btnRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => {
      if (btnRef.current && !btnRef.current.contains(e.target as Node)) setOpen(false);
    };
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('pointerdown', away);
    document.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('pointerdown', away);
      document.removeEventListener('keydown', esc);
    };
  }, [open]);

  const toggle = () => {
    if (!open && btnRef.current) {
      const r = btnRef.current.getBoundingClientRect();
      const width = 270;
      setPos({
        top: Math.min(r.bottom + 8, window.innerHeight - 180),
        left: Math.min(Math.max(8, r.left - 12), window.innerWidth - width - 12),
      });
    }
    setOpen((o) => !o);
  };

  return (
    <>
      <button
        ref={btnRef} type="button" className="info-btn"
        aria-label="Explain this" aria-expanded={open} onClick={toggle}
      >i</button>
      {open && createPortal(
        <div className="info-pop" role="note" style={{ top: pos.top, left: pos.left }}>
          {text}
        </div>,
        document.body,
      )}
    </>
  );
}
