import { useLayoutEffect, useRef } from 'react';
import { downloadText, timestampSlug } from '../export/download';

/**
 * In-app report viewer: the report renders in an isolated iframe, and printing
 * goes through the iframe's own print dialog (Save as PDF), so no popup window
 * is needed. A modal <dialog> keeps focus inside and handles Escape.
 */
export function ReportOverlay({ html, name, onClose }: { html: string; name: string; onClose(): void }) {
  const frame = useRef<HTMLIFrameElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  // layout effect: closing must run while the dialog is still in the page, so focus goes back to Export
  useLayoutEffect(() => {
    const d = dialog.current;
    if (d && !d.open) d.showModal();
    return () => d?.close();
  }, []);
  const slug = (name || 'case').replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '').toLowerCase() || 'case';
  return (
    <dialog className="report-overlay" ref={dialog} aria-labelledby="report-title"
      onCancel={(e) => { e.preventDefault(); onClose(); }}>
      <div className="report-bar">
        <h2 id="report-title">Engineering report</h2>
        <span className="spacer" />
        <button className="btn primary" onClick={() => frame.current?.contentWindow?.print()}>Print or save PDF</button>
        <button className="btn" onClick={() => downloadText(html, `openrpl-${slug}-report-${timestampSlug()}.html`, 'text/html;charset=utf-8')}>Download HTML</button>
        <button className="btn" onClick={onClose}>Close report</button>
      </div>
      <iframe ref={frame} title="Engineering report" srcDoc={html} />
    </dialog>
  );
}
