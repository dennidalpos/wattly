import { useMemo } from 'react';
import { Link } from 'react-router-dom';
import { ColumnPicker } from '../../components/ui/ColumnPicker';
import { buttonClass, CardHeader, cardClass, DataTable, EmptyState, LoadError, PageHeader, PageSkeleton, useDataTable } from '../../components/ui';
import { useAffiliations } from './data';
import { AFFILIATION_COLUMNS, FiguresRow } from './shared';
import { usePortal } from '../../context/PortalContext';
import { tr } from '../../i18n';

/** Affiliazioni: i canali con cui si vende, ognuno con le sue cifre e il suo spazio. Mostra sempre tutto, qualunque sia la scelta in alto. */
export function AffiliationsPage() {
  const { data, error, load } = useAffiliations();
  const { hasPortals } = usePortal();
  const rows = useMemo(() => data?.affiliations || [], [data]);
  const table = useDataTable({ rows, columns: AFFILIATION_COLUMNS, rowKey: (a) => a.key, persistKey: 'affiliations', defaultSort: { key: 'paid', dir: 'desc' } });
  if (error) return <LoadError message={error} onRetry={load} />;
  if (!data) return <PageSkeleton />;
  return (
    <div className="space-y-4">
      <PageHeader title={tr('Affiliazioni')} info={hasPortals ? tr('Un\'affiliazione è il canale con cui vendi: un\'agenzia, con il suo portale se ce l\'ha, oppure «Fornitori diretti», che riunisce tutti i mandati diretti. I clienti sono in comune.') : tr('Un\'affiliazione è il canale con cui vendi: un\'agenzia oppure «Fornitori diretti», che riunisce tutti i mandati diretti. I clienti sono in comune.')} />
      {rows.length === 0 ? (
        <div className={cardClass}>
          <EmptyState
            title={tr('Ancora nessuna affiliazione')}
            description={tr('Compaiono qui registrando un mandato con un\'agenzia o diretto con un fornitore.')}
            action={<Link to="/mandati/mandati" className={buttonClass('primary')}>{tr('Vai ai mandati')}</Link>}
          />
        </div>
      ) : (
        <>
          <section aria-label={tr('Totale di tutte le affiliazioni')} className="space-y-2">
            <h2 className="text-sm font-semibold text-slate-900">{tr('Totale di tutte le affiliazioni')}</h2>
            <FiguresRow figures={data.total} />
          </section>
          <div className={`${cardClass} overflow-hidden`}>
            <CardHeader title={tr('Una per una')} count={rows.length}
              info={hasPortals ? tr('Gli importi sono quelli di Guadagni → Provvigioni: le righe lette dal portale e, dove non c\'è un portale che legge i dati, quelli delle pratiche.') : tr('Gli importi sono quelli di Guadagni → Provvigioni.')}
              actions={<ColumnPicker cols={table.cols} />} />
            <DataTable table={table} scroll={false} caption={tr('Affiliazioni')} />
          </div>
        </>
      )}
    </div>
  );
}
