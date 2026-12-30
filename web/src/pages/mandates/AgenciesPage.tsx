import { useMemo, useState } from 'react';
import { ExternalLink, Plus } from 'lucide-react';
import { isWebAddress } from '@shared/validators';
import { HubHeader } from '../../components/layout/TabHub';
import { Button, CardHeader, cardClass, DataTable, TableExport, EmptyState, LoadError, PageSkeleton, useDataTable, type DataColumn } from '../../components/ui';
import { ColumnPicker } from '../../components/ui/ColumnPicker';
import { usePortal } from '../../context/PortalContext';
import { countMandates } from '../../lib/format';
import { agencyOf, agencyRow, useAffiliations, type AffiliationRow } from '../affiliations/data';
import { AFFILIATION_NAME, FIGURE_COLUMNS, FiguresRow } from '../affiliations/shared';
import { useMandateData, type Agency } from './data';
import { AgencyPanel } from './forms';
import { tr } from '../../i18n';

type Row = AffiliationRow & { agency?: Agency };
const COLUMNS: DataColumn<Row, 'name' | 'mandates' | (typeof FIGURE_COLUMNS)[number]['key']>[] = [
  {
    ...AFFILIATION_NAME,
    render: (a) => (
      <>
        {AFFILIATION_NAME.render(a)}
        {a.agency && (
          <div className="space-y-1 text-xs wrap-anywhere">
            {!a.agency.active && <span className="inline-block px-1.5 py-0.5 rounded bg-slate-200 text-slate-600 font-semibold">{tr('non attiva')}</span>}
            <div className="text-slate-600">{tr('Fornitori:')} {a.agency.suppliers.map((s) => s.name).join(', ') || (a.agency.anySupplier ? tr('non indicati') : '—')}</div>
            {isWebAddress(a.agency.website) && <a href={a.agency.website!} target="_blank" rel="noreferrer" className="inline-flex max-w-full items-center gap-1 text-brand tap-link hover:underline"><ExternalLink className="w-3.5 h-3.5 shrink-0" aria-hidden="true" /> {a.agency.website}</a>}
          </div>
        )}
      </>
    )
  },
  {
    key: 'mandates', label: tr('Mandati'), sortValue: (a) => a.agency?.activeMandates ?? 0,
    render: (a) => (a.agency ? <>{countMandates(a.agency.activeMandates)}{a.agency.myMandates ? tr(' (anche tuo)') : ''}</> : '—')
  },
  ...FIGURE_COLUMNS
];

/**
 * Fornitori e agenzie → Agenzie: tutte le agenzie con le loro cifre, i «Fornitori diretti» e ciò che non è ancora di nessuna agenzia. Ognuna ha la
 * sua pagina. Mostra sempre tutto, qualunque sia la scelta in alto.
 */
export function AgenciesPage() {
  const { agencies, loading } = useMandateData();
  const { data, error, load } = useAffiliations();
  const { hasPortals } = usePortal();
  const [adding, setAdding] = useState(false);
  const rows = useMemo<Row[]>(() => {
    const seen = data?.affiliations || [];
    // Un'agenzia con cui l'utente non ha niente non ha cifre da mostrare, ma l'elenco è di tutti
    const others = agencies.filter((x) => !seen.some((a) => agencyOf(a.key, [x]))).map(agencyRow);
    return [...seen, ...others].map((a) => ({ ...a, agency: agencyOf(a.key, agencies) }));
  }, [data, agencies]);
  const table = useDataTable({ rows, columns: COLUMNS, rowKey: (a) => a.key, persistKey: 'affiliations', defaultSort: { key: 'paid', dir: 'desc' } });
  if (error && !data) return <LoadError message={error} onRetry={load} />;
  if (loading || !data) return <PageSkeleton />;
  const add = <Button onClick={() => setAdding(true)} variant="primary"><Plus className="w-4 h-4" /> {tr('Nuova agenzia')}</Button>;
  return (
    <div className="space-y-4">
      <HubHeader info={hasPortals ? tr('I canali con cui vendi: un\'agenzia, con il suo portale se ce l\'ha, oppure «Fornitori diretti», che riunisce tutti i mandati diretti. I clienti sono in comune.') : tr('I canali con cui vendi: un\'agenzia oppure «Fornitori diretti», che riunisce tutti i mandati diretti. I clienti sono in comune.')} />
      <div className={`${cardClass} overflow-hidden text-xs`}>
        <CardHeader title={tr('Agenzie e terzisti')} count={rows.length}
          info={<>{tr('Elenco condiviso: un\'agenzia inserita da un agente è disponibile per tutti.')} {hasPortals ? tr('Gli importi sono quelli di Provvigioni → Importi: le righe lette dal portale e, dove non c\'è un portale che legge i dati, quelli delle pratiche.') : tr('Gli importi sono quelli di Provvigioni → Importi.')}</>}
          actions={rows.length > 0 && <><ColumnPicker cols={table.cols} /><TableExport table={table} name={tr('Agenzie')} />{add}</>} />
        <DataTable table={table} scroll={false} caption={tr('Agenzie con le loro cifre')} rowClassName={(a) => (a.agency?.active === false ? 'opacity-60' : '')}
          empty={<EmptyState title={tr('Nessuna agenzia inserita.')} description={tr('Serve solo se lavori tramite un\'agenzia o un terzista.')} action={add} />} />
      </div>
      {rows.length > 0 && (
        <section aria-label={tr('Totale di tutte le agenzie')} className="space-y-2">
          <h2 className="text-sm font-semibold text-slate-900">{tr('Totale di tutte le agenzie')}</h2>
          <FiguresRow figures={data.total} />
        </section>
      )}
      {adding && <AgencyPanel a={null} onClose={() => setAdding(false)} onSaved={load} />}
    </div>
  );
}
