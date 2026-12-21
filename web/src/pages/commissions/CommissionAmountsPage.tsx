import React, { useMemo } from 'react';
import { Link } from 'react-router-dom';
import { ColumnPicker } from '../../components/ColumnPicker';
import { PortalEmptyHint } from '../../components/PortalEmptyHint';
import { CardHeader, cardClass, DataTable, LoadError, PageSkeleton, StatCard, useDataTable, type DataColumn } from '../../components/ui';
import { fmtDate, fmtEuro } from '../../lib/format';
import { locale, tr } from '../../i18n';
import { useCommissions, type CommissionsData } from './data';

type Supplier = CommissionsData['bySupplier'][number];

const SUPPLIER_COLUMNS: DataColumn<Supplier, 'gestore' | 'pagate' | 'daFatturare' | 'inLavorazione'>[] = [
  { key: 'gestore', label: tr('Mandante'), primary: true, required: true, className: 'font-bold', sortValue: (s) => s.gestore, render: (s) => s.gestore },
  { key: 'pagate', label: tr('Pagate'), align: 'right', sortValue: (s) => s.pagate || 0, render: (s) => fmtEuro(s.pagate) },
  { key: 'daFatturare', label: tr('Da fatturare'), align: 'right', sortValue: (s) => s.daFatturare || 0, render: (s) => fmtEuro(s.daFatturare) },
  { key: 'inLavorazione', label: tr('In lavorazione'), align: 'right', sortValue: (s) => s.inLavorazione || 0, render: (s) => fmtEuro(s.inLavorazione) }
];

/** "2026-11" → "nov 2026", nella lingua scelta. */
const fmtMese = (m: string) => {
  const [y, mm] = m.split('-').map(Number);
  return y && mm ? new Date(y, mm - 1, 1).toLocaleDateString(locale, { month: 'short', year: 'numeric' }) : m;
};

/** Provvigioni → Importi: quanto è stato pagato, quanto è da fatturare e quanto è atteso. */
export function CommissionAmountsPage() {
  const { data, error, load } = useCommissions();
  const rows = useMemo(() => data?.bySupplier || [], [data]);
  const supplierTable = useDataTable({ rows, columns: SUPPLIER_COLUMNS, rowKey: (s) => s.gestore, persistKey: 'commissions-suppliers', defaultSort: { key: 'pagate', dir: 'desc' } });
  if (error) return <LoadError message={error} onRetry={load} />;
  if (!data) return <PageSkeleton />;
  const maxMonth = Math.max(1, ...data.byMonth.map((m) => m.importo || 0));

  return (
    <div className="space-y-5">
          {data.bySupplier.length === 0 && (
            <section className={cardClass}>
              <PortalEmptyHint what={tr('gli importi delle provvigioni')} manual={<>{tr('Per i mandati senza portale gli importi si scrivono in')} <Link to="/provvigioni/mandati" className="font-bold text-brand underline">{tr('Piani dei mandati')}</Link>.</>} />
            </section>
          )}
          <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
            {[
              { l: tr('Pagate nel {{year}}', { year: data.year }), v: data.totals.pagateAnno, t: 'text-emerald-700' },
              { l: tr('Pagate (totale)'), v: data.totals.pagate, t: 'text-emerald-800' },
              { l: tr('Da fatturare'), v: data.totals.daFatturare, t: 'text-violet-700' },
              { l: tr('In lavorazione (attese)'), v: data.totals.inLavorazione, t: 'text-brand' },
              { l: tr('Non maturate (KO)'), v: data.totals.perseKo, t: 'text-rose-700' }
            ].map((k) => (
              <StatCard key={k.l} label={k.l} value={fmtEuro(k.v)} tone={k.t} />
            ))}
          </div>

          {data.portals.map((p) => (
            <section key={p.portale} className={cardClass}>
              <CardHeader title={tr('Come sul portale: {{name}}', { name: p.portale })} />
              <div className="p-4 space-y-3">
                <p className="text-xs text-muted">
                  {tr('Contati come nella dashboard del portale: pagato e da fatturare insieme, senza KO. L\'archivio lì è una pagina a parte.')}
                  {p.dal && p.al && <> {tr('Contratti dal {{dal}} al {{al}}.', { dal: fmtDate(p.dal), al: fmtDate(p.al) })}</>}
                </p>
                <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                  <StatCard label={tr('Totale')} value={fmtEuro(p.importo)} detail={tr('{{n}} contratti', { n: p.contratti })} />
                  <StatCard label={tr('Energia')} value={fmtEuro(p.energiaImporto)} detail={tr('{{n}} contratti: {{luce}} luce, {{gas}} gas', { n: p.energia, luce: p.luce, gas: p.gas })} />
                  <StatCard label="RID" value={fmtEuro(p.ridImporto)} detail={tr('{{n}} contratti', { n: p.rid })} />
                  {p.altro > 0 && <StatCard label={tr('Altro')} value={fmtEuro(p.altroImporto)} detail={tr('{{n}} contratti', { n: p.altro })} />}
                  <StatCard label={tr('Archivio (fuori dal totale)')} value={fmtEuro(p.archivioImporto)} detail={tr('{{n}} contratti', { n: p.archivio })} />
                </div>
              </div>
            </section>
          ))}

          <div className="grid lg:grid-cols-2 gap-4 *:min-w-0">
            <section className={cardClass}>
              <CardHeader title={tr('Pagamenti per mese')} />
              <div className="p-4">
                {data.byMonth.length === 0 ? <p className="text-xs text-muted">{tr('Nessun pagamento registrato.')}</p> : (
                  <div className="space-y-1.5">
                    {data.byMonth.map((m) => (
                      <div key={m.mese} className="flex items-center gap-2 text-xs">
                        <span className="w-16 text-slate-600 font-semibold">{fmtMese(m.mese)}</span>
                        <div className="flex-1 bg-slate-100 rounded h-4 overflow-hidden"><div className="bg-emerald-500 h-4" style={{ width: `${(m.importo / maxMonth) * 100}%` }} /></div>
                        <span className="w-24 text-right font-bold text-slate-800">{fmtEuro(m.importo)}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </section>

            <section className={cardClass}>
              <CardHeader title={tr('Per mandante')} actions={rows.length > 0 && <ColumnPicker cols={supplierTable.cols} />} />
              <div className="overflow-x-auto">
                <DataTable table={supplierTable} scroll={false} cards={false} uppercaseHeaders={false} caption={tr('Provvigioni per mandante')} empty={<div className="p-4 text-muted">{tr('Nessuna pratica con provvigione.')}</div>} />
              </div>
            </section>
          </div>
    </div>
  );
}
