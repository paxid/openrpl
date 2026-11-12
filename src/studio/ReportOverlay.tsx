import { useEffect, useRef } from 'react';
import { downloadText, timestampSlug } from '../export/download';

/**
 * In-app report viewer: the report renders in an isolated iframe, and printing
 * goes through the iframe's own print dialog (Save as PDF), so no popup window
 * is needed.
 */
export function ReportOverlay({ html, name, onClose }: { html: string; name: string; onClose(): void }) {
  const frame = useRef<HTMLIFrameElement>(null);
  useEffect(() => {
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', esc);
    return () => window.removeEventListener('keydown', esc);
  }, [onClose]);
  const slug = (name || 'case').replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '').toLowerCase() || 'case';
  return (
    <div className="report-overlay" role="dialog" aria-modal="true" aria-label="Engineering report">
      <div className="report-bar">
        <span className="vlabel">ENGINEERING REPORT</span>
        <span className="spacer" />
        <button className="btn primary" onClick={() => frame.current?.contentWindow?.print()}>PRINT / SAVE PDF</button>
        <button className="btn" onClick={() => downloadText(html, `openrpl-${slug}-report-${timestampSlug()}.html`, 'text/html;charset=utf-8')}>DOWNLOAD HTML</button>
        <button className="btn" onClick={onClose} aria-label="Close report">CLOSE</button>
      </div>
      <iframe ref={frame} title="Engineering report" srcDoc={html} />
    </div>
  );
}
