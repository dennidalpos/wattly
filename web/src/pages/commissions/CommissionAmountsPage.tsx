import { useMemo } from 'react';
import { Link } from 'react-router-dom';
import { ColumnPicker } from '../../components/ui/ColumnPicker';
import { PortalEmptyHint } from '../../components/suppliers/PortalEmptyHint';
import { can } from '../../api/client';
import { useAuth } from '../../context/AuthContext';
import { useAgentStatus } from '../../components/records/AgentWarningsBanner';
import { usePortal } from '../../context/PortalContext';
import { CardHeader, cardClass, DataTable, TableExport, EmptyState, LoadError, Notice, PageSkeleton, Stat, StatRow, useDataTable } from '../../components/ui';
import { fmtDate, fmtEuro } from '../../lib/format';
import { locale, tr } from '../../i18n';
import { REVERSAL_COLUMNS, SUPPLIER_COLUMNS } from './columns';
import { AgencyBreakdown } from './AgencyBreakdown';
import { useCommissions } from './data';
import { SourceSplit } from './SourceSplit';

/** "2026-11" → "nov 2026", nella lingua scelta. */
const fmtMese = (m: string) => {
  const [y, mm] = m.split('-').map(Number);
  return y && mm ? new Date(y, mm - 1, 1).toLocaleDateString(locale, { month: 'short', year: 'numeric' }) : m;
};

/** Provvigioni → Riepilogo: quanto è stato pagato, quanto è da fatturare e quanto è atteso, sempre di tutte le agenzie e di tutti i mandati. */
export function CommissionAmountsPage() {
  const { data, error, load } = useCommissions('all');
  const { user } = useAuth();
  const agentStatus = useAgentStatus();
  const { hasPortals } = usePortal();
  const rows = useMemo(() => data?.bySupplier || [], [data]);
  const supplierTable = useDataTable({ rows, columns: SUPPLIER_COLUMNS, rowKey: (s) => s.gestore, persistKey: 'commissions-suppliers', defaultSort: { key: 'pagate', dir: 'desc' } });
  // Le righe non hanno un identificativo: basta la loro posizione
  const reversals = useMemo(() => (data?.reversals || []).map((r, i) => ({ ...r, id: i })), [data]);
  const reversalTable = useDataTable({ rows: reversals, columns: REVERSAL_COLUMNS, rowKey: (r) => (r as (typeof reversals)[number]).id, persistKey: 'commissions-reversals', defaultSort: { key: 'data', dir: 'desc' } });
  if (error) return <LoadError message={error} onRetry={load} />;
  if (!data) return <PageSkeleton />;
  const toPlans = <Link to="/provvigioni/piani" className="font-semibold text-brand underline">{tr('Piani')}</Link>;
  const maxMonth = Math.max(1, ...data.byMonth.map((m) => m.importo || 0));

  return (
    <div className="space-y-5">
          {agentStatus?.isEmployee && !can(user, 'clients.all') && (
            <Notice tone="info">
              {tr('Profilo dipendente o interno: le soglie fiscali e gli avvisi da lavoratore autonomo non si applicano al tuo account.')}
            </Notice>
          )}
          {data.bySupplier.length === 0 && (
            <section className={cardClass}>
              {hasPortals ? <PortalEmptyHint what={tr('gli importi delle provvigioni')} manual={<>{tr('Per i mandati senza portale gli importi si scrivono in')} {toPlans}.</>} />
                : <EmptyState title={tr('Ancora nessuna provvigione')} description={<>{tr('Arrivano dalle pratiche. Gli importi concordati si scrivono in')} {toPlans}.</>} />}
            </section>
          )}
          <StatRow>
            <Stat label={tr('Pagate nel {{year}}', { year: data.year })} value={fmtEuro(data.totals.pagateAnno)} />
            <Stat label={tr('Pagate (totale)')} value={fmtEuro(data.totals.pagate)} />
            <Stat label={tr('Da fatturare')} value={fmtEuro(data.totals.daFatturare)} />
            <Stat label={tr('In lavorazione (attese)')} value={fmtEuro(data.totals.inLavorazione)} />
            <Stat label={tr('Perse per KO')} value={fmtEuro(data.totals.perseKo)} alert={data.totals.perseKo > 0 && 'red'} />
            <Stat label={tr('Storni')} value={fmtEuro(data.totals.storni)} alert={data.totals.storni > 0 && 'red'} />
          </StatRow>

          {data.unknownStates.length > 0 && (
            <p role="status" className="text-xs text-amber-800 wrap-anywhere">
              {tr('Stati non riconosciuti, contati come in lavorazione:')}{' '}
              {data.unknownStates.map((s) => `«${s.stato}» (${s.righe === 1 ? tr('1 riga') : tr('{{n}} righe', { n: s.righe })})`).join(', ')}
            </p>
          )}

          {hasPortals && <SourceSplit data={data} />}

          {data.bySupplier.length > 0 && <AgencyBreakdown />}

          {data.portals.map((p) => (
            <section key={p.portale} className={cardClass}>
              <CardHeader title={tr('Come sul portale: {{name}}', { name: p.portale })} />
              <div className="px-4 py-3 space-y-3">
                <p className="text-xs text-muted">
                  {tr('Contati come nella dashboard del portale: pagato e da fatturare insieme, senza KO né storni. L\'archivio lì è una pagina a parte.')}
                  {p.dal && p.al && <> {tr('Contratti dal {{dal}} al {{al}}.', { dal: fmtDate(p.dal), al: fmtDate(p.al) })}</>}
                </p>
                <StatRow>
                  <Stat label={tr('Totale')} value={fmtEuro(p.importo)} detail={tr('{{n}} contratti', { n: p.contratti })} />
                  <Stat label={tr('Energia')} value={fmtEuro(p.energiaImporto)} detail={tr('{{n}} contratti: {{luce}} luce, {{gas}} gas', { n: p.energia, luce: p.luce, gas: p.gas })} />
                  <Stat label="RID" value={fmtEuro(p.ridImporto)} detail={tr('{{n}} contratti', { n: p.rid })} />
                  {p.altro > 0 && <Stat label={tr('Altro')} value={fmtEuro(p.altroImporto)} detail={tr('{{n}} contratti', { n: p.altro })} />}
                  <Stat label={tr('Archivio (fuori dal totale)')} value={fmtEuro(p.archivioImporto)} detail={tr('{{n}} contratti', { n: p.archivio })} />
                </StatRow>
              </div>
            </section>
          ))}

          {reversals.length > 0 && (
            <section className={`${cardClass} overflow-hidden`}>
              <CardHeader title={tr('Storni')} count={reversals.length} />
              <DataTable table={reversalTable} caption={tr('Storni')} />
            </section>
          )}

          <div className="grid lg:grid-cols-2 gap-4 *:min-w-0">
            <section className={cardClass}>
              <CardHeader title={tr('Pagamenti per mese')} />
              <div className="p-4">
                {data.byMonth.length === 0 ? <p className="text-xs text-muted">{tr('Nessun pagamento registrato.')}</p> : (
                  <div className="space-y-1.5">
                    {data.byMonth.map((m) => (
                      <div key={m.mese} className="flex items-center gap-2 text-xs">
                        <span className="w-16 text-slate-700">{fmtMese(m.mese)}</span>
                        <div className="flex-1 bg-slate-100 rounded-sm h-3 overflow-hidden"><div className="bg-brand h-3" style={{ width: `${(m.importo / maxMonth) * 100}%` }} /></div>
                        <span className="w-24 text-right tabular-nums text-slate-800">{fmtEuro(m.importo)}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </section>

            <section className={cardClass}>
              <CardHeader title={tr('Per fornitore')} actions={rows.length > 0 && <><ColumnPicker cols={supplierTable.cols} /><TableExport table={supplierTable} name={tr('Provvigioni per fornitore')} /></>} />
              <div className="overflow-x-auto">
                <DataTable table={supplierTable} scroll={false} cards={false} caption={tr('Provvigioni per fornitore')} empty={<div className="p-4 text-muted">{tr('Nessuna pratica con provvigione.')}</div>} />
              </div>
            </section>
          </div>
    </div>
  );
}
