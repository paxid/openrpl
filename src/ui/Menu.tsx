import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Icon, type IconName } from './Icon';

/** Button with a pop-up. Closes on Escape, an outside click, or a [data-close] item. */
export function Menu(
  { label, icon, children, wide = false }:
  { label: string; /** shows only this icon; the label becomes its name */ icon?: IconName; children: ReactNode; wide?: boolean },
) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const btn = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') { setOpen(false); btn.current?.focus(); } };
    document.addEventListener('pointerdown', away);
    document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('pointerdown', away); document.removeEventListener('keydown', esc); };
  }, [open]);
  return (
    <div className="menu" ref={ref}>
      <button ref={btn} className={`chip${open ? ' on' : ''}${icon ? ' icon-only' : ''}`} aria-expanded={open}
        aria-label={icon && label} title={icon && label} onClick={() => setOpen((o) => !o)}>
        {icon ? <Icon name={icon} /> : <>{label}<Icon name="down" /></>}
      </button>
      {open && <div className={`menu-pop${wide ? ' wide' : ''}`} onClick={(e) => {
        if ((e.target as HTMLElement).closest('[data-close]')) { btn.current?.focus(); setOpen(false); }
      }}>{children}</div>}
    </div>
  );
}
