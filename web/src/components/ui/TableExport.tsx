import { useEffect, useRef, useState } from 'react';
import { Download } from 'lucide-react';
import { apiDownloadBlob } from '../../api/client';
import { tr } from '../../i18n';
import type { DataTableState } from './DataTable';
import { Menu, MenuItem } from './Menu';
import { useToast } from './Toast';

/** Il testo che si legge in una cella: di una scelta solo la voce scelta; ciò che è per i lettori di schermo solo se non c'è altro. */
function textOf(cell: HTMLElement): string {
  const read = (el: Element, hidden: boolean): string => [...el.childNodes].map((n) => {
    if (n.nodeType === Node.TEXT_NODE) return n.textContent ?? '';
    if (!(n instanceof HTMLElement) || n.getAttribute('aria-hidden') === 'true' || (!hidden && n.classList.contains('sr-only'))) return '';
    if (n instanceof HTMLSelectElement) return n.selectedOptions[0]?.text ?? '';
    // Due riquadri uno sotto l'altro sono due parole, non una; un testo in linea resta attaccato
    return /^(?:SPAN|A|B|STRONG|EM|I)$/.test(n.tagName) && !/\b(?:block|flex|px-)/.test(n.className) ? read(n, hidden) : ` ${read(n, hidden)} `;
  }).join('');
  const clean = (s: string) => s.replace(/\s+/g, ' ').trim();
  return clean(read(cell, false)) || clean(read(cell, true));
}

/** Un numero o un importo resta tale nel foglio, ma solo se è proprio quello scritto nella cella. */
function valueOf(text: string, value: unknown): string | number {
  if (typeof value !== 'number' || !/^-?[\d.]*\d(?:,\d+)?(?: €)?$/.test(text)) return text;
  const shown = Number(text.replace(' €', '').replaceAll('.', '').replace(',', '.'));
  return Math.abs(shown - value) < 0.005 ? shown : text;
}

/**
 * «Esporta questa vista», accanto a «Colonne»: scarica le righe filtrate, tutte, con le colonne che si vedono e nello stesso ordine.
 * Le celle si leggono come sono scritte nella pagina: per un attimo si disegna, nascosto, tutto l'elenco.
 */
export function TableExport<T, K extends string>({ table, name, only, label }: { table: DataTableState<T, K>; /** Nome dell'elenco: titolo del foglio e del file. */ name: string; /** Solo queste righe (le selezionate), invece di tutte. */ only?: T[]; label?: string }) {
  const toast = useToast();
  const [format, setFormat] = useState<'xlsx' | 'csv' | null>(null);
  const body = useRef<HTMLTableSectionElement>(null);
  const { visible, rowKey } = table;
  const rows = only ?? table.rows;
  const title = label ?? tr('Esporta questa vista');
  useEffect(() => {
    if (!format || !body.current) return;
    const cells = [...body.current.rows].map((tr, r) => [...tr.cells].map((td, c) => valueOf(textOf(td), visible[c].sortValue?.(rows[r]))));
    setFormat(null);
    apiDownloadBlob('/api/io/export/table', { method: 'POST', body: JSON.stringify({ name, format, columns: visible.map((c) => c.label), rows: cells }) }, `${name}.${format}`)
      .catch((e: Error) => toast.error(e.message));
    // Parte una volta sola, quando si sceglie il formato
  }, [format]); // eslint-disable-line react-hooks/exhaustive-deps
  if (rows.length === 0) return null;
  return (
    <>
      <Menu label={title} variant="secondary" size="md" trigger={<><Download className="w-3.5 h-3.5" aria-hidden="true" /> {title}</>}>
        <MenuItem onClick={() => setFormat('xlsx')}>{tr('Excel, righe e colonne che vedi')}</MenuItem>
        <MenuItem onClick={() => setFormat('csv')}>{tr('CSV, righe e colonne che vedi')}</MenuItem>
      </Menu>
      {format && <table hidden aria-hidden="true"><tbody ref={body}>{rows.map((r) => <tr key={rowKey(r)}>{visible.map((c) => <td key={c.key}>{c.render(r)}</td>)}</tr>)}</tbody></table>}
    </>
  );
}
