import { Link } from 'react-router-dom';
import { CardHeader, cardClass, DataTable, Notice, useDataTable, type DataColumn } from '../../components/ui';
import { sourceName } from '../../lib/contract-source';
import { countContracts, fmtEuro } from '../../lib/format';
import { tr } from '../../i18n';
import type { CommissionsData } from './data';

type Source = CommissionsData['bySource'][number];
const money = (key: 'paid' | 'toInvoice' | 'inProgress' | 'reversed', label: string): DataColumn<Source, 'source' | 'rows' | typeof key> => ({
  key, label, align: 'right', className: 'tabular-nums whitespace-nowrap', sortValue: (r) => r[key], render: (r) => fmtEuro(r[key])
});
const COLUMNS = [
  { key: 'source' as const, label: tr('Origine'), required: true, primary: true, className: 'font-medium', sortValue: (r: Source) => sourceName(r.fromPortal, r.portal), render: (r: Source) => sourceName(r.fromPortal, r.portal) },
  { key: 'rows' as const, label: tr('Righe'), align: 'right' as const, className: 'tabular-nums', sortValue: (r: Source) => r.rows, render: (r: Source) => r.rows },
  money('paid', tr('Pagate')), money('toInvoice', tr('Da fatturare')), money('inProgress', tr('In lavorazione')), money('reversed', tr('Storni'))
];

/** Con un portale: quanto dei totali arriva da lì e quanto dalle pratiche inserite a mano, e quali pratiche restano fuori. */
export function SourceSplit({ data }: { data: CommissionsData }) {
  const table = useDataTable({ rows: data.bySource, columns: COLUMNS, rowKey: (r) => `${r.fromPortal}-${r.portal}`, sortPersistKey: 'commissions-source', defaultSort: { key: 'source' } });
  const out = data.uncounted;
  if (data.bySource.length === 0 && out.length === 0) return null;
  return (
    <section className={`${cardClass} overflow-hidden`}>
      <CardHeader title={tr('Da dove arrivano gli importi')} info={tr('I totali qui sopra divisi per origine: le pratiche lette dal portale e quelle inserite in Wattly.')} />
      {data.bySource.length > 0 && <DataTable table={table} selectable={false} caption={tr('Da dove arrivano gli importi')} />}
      {out.length > 0 && (
        <div className="p-4 border-t border-line">
          <Notice tone="warning" role="status" title={tr('Fuori dai totali: {{count}}, {{amount}}', { count: countContracts(out.length), amount: fmtEuro(out.reduce((sum, c) => sum + c.amount, 0)) })}>
            <p className="mt-1">{tr('Sono inserite in Wattly su un mandato con portale, e il portale non le ha ancora: contano quando arrivano da lì, così lo stesso importo non si somma due volte.')}</p>
            <details className="mt-1">
              <summary className="cursor-pointer font-semibold">{tr('Mostra le pratiche')}</summary>
              <ul className="mt-1 max-h-60 overflow-y-auto">
                {out.map((c) => (
                  <li key={c.id} className="flex flex-wrap justify-between gap-x-3 py-0.5">
                    <span className="min-w-0 wrap-anywhere"><Link to={`/clienti/${c.clientId}/pratiche`} className="font-semibold underline">{c.clientName}</Link> · {c.supplierName} · {c.portal}</span>
                    <span className="tabular-nums">{fmtEuro(c.amount)}</span>
                  </li>
                ))}
              </ul>
            </details>
          </Notice>
        </div>
      )}
    </section>
  );
}
