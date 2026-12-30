import { useEffect, useRef } from 'react';
import { tr } from '../../i18n';

/** Righe di un aggiornamento del portale. Mentre arrivano si vede sempre l'ultima, finché non si torna su a leggere. */
export function PortalConsole({ lines, running, empty }: { lines: string[]; running: boolean; empty: string }) {
  const box = useRef<HTMLPreElement>(null);
  const atEnd = useRef(true);
  const text = lines.join('\n');
  useEffect(() => {
    if (running && atEnd.current && box.current) box.current.scrollTop = box.current.scrollHeight;
  }, [running, text]);
  return (
    <pre
      ref={box}
      tabIndex={0}
      role="region"
      aria-label={tr('Console portale')}
      onScroll={(e) => { const el = e.currentTarget; atEnd.current = el.scrollHeight - el.scrollTop - el.clientHeight < 24; }}
      className="portal-console text-xs leading-relaxed rounded-md p-3 max-h-56 overflow-y-auto whitespace-pre-wrap wrap-anywhere font-mono focus-ring"
    >
      {text || (running ? '…' : empty)}
    </pre>
  );
}
