import { useMemo, useState } from 'react';
import { FileText } from 'lucide-react';
import { fmtDateTime } from '../../context/PortalContext';
import { useRememberedFilter } from '../../context/PreferencesContext';
import { ColumnPicker } from '../../components/ui/ColumnPicker';
import { PortalEmptyHint } from '../../components/suppliers/PortalEmptyHint';
import { buttonClass, CardHeader, cardClass, DataTable, LoadError, PageSkeleton, SearchInput, Select, useDataTable, type DataColumn } from '../../components/ui';
import { fmtEuro } from '../../lib/format';
import { tr } from '../../i18n';
import { useCommissions, type CommissionsData } from './data';

type Plan = CommissionsData['plans'][number];
type PlanCol = 'profilo' | 'tipologia' | 'offerta' | 'livello' | 'importo';

const PLAN_COLUMNS: DataColumn<Plan, PlanCol>[] = [
  { key: 'profilo', label: tr('Profilo'), sortValue: (p) => p.profilo || '', render: (p) => p.profilo },
  { key: 'tipologia', label: tr('Tipologia'), sortValue: (p) => p.tipologia || '', render: (p) => p.tipologia },
  { key: 'offerta', label: tr('Offerta'), required: true, primary: true, className: 'font-medium', sortValue: (p) => p.offerta || '', render: (p) => p.offerta },
  { key: 'livello', label: tr('Livello'), className: 'text-muted', sortValue: (p) => p.livello || '', render: (p) => p.livello },
  { key: 'importo', label: tr('Importo'), align: 'right', className: 'font-semibold', sortValue: (p) => p.importo ?? -1, render: (p) => (p.importo != null ? fmtEuro(p.importo) : p.importoText) }
];

/** Provvigioni → Piani dal portale: sola consultazione di quanto scaricato dal portale dell'agenzia. */
export function PortalPlansPage() {
  const { data, error, load } = useCommissions();
  const [savedGestore, setGestore] = useRememberedFilter('commissions.gestore');
  const [savedProfilo, setProfiloFilter] = useRememberedFilter('commissions.profilo');
  const [q, setQ] = useState('');
  const gestori = useMemo(() => [...new Set((data?.plans || []).map((p) => p.gestore))], [data]);
  // Mandante salvato non più presente (es. piano tolto dal portale): si mostra il primo disponibile
  const gestore = gestori.includes(savedGestore) ? savedGestore : gestori[0] || '';
  const ofGestore = useMemo(() => (data?.plans || []).filter((p) => p.gestore === gestore && p.offerta), [data, gestore]);
  const profili = useMemo(() => [...new Set(ofGestore.map((p) => p.profilo).filter(Boolean) as string[])].sort(), [ofGestore]);
  // Come per il mandante: un profilo salvato che questo piano non ha non deve svuotare la tabella
  const profiloFilter = profili.includes(savedProfilo) ? savedProfilo : '';
  const plans = useMemo(() => {
    const n = q.trim().toLowerCase();
    return ofGestore.filter(
      (p) => (!profiloFilter || p.profilo === profiloFilter) &&
        (!n || [p.offerta, p.tipologia, p.profilo, p.livello].some((v) => (v || '').toLowerCase().includes(n)))
    );
  }, [ofGestore, profiloFilter, q]);
  const pdfPlan = (data?.plans || []).find((p) => p.gestore === gestore && p.hasPdf);
  const planTable = useDataTable({ rows: plans, columns: PLAN_COLUMNS, rowKey: (p) => p.id, persistKey: 'commissions-plans', defaultSort: { key: 'offerta' } });

  if (error) return <LoadError message={error} onRetry={load} />;
  if (!data) return <PageSkeleton />;
  if (gestori.length === 0) return <section className={cardClass}><PortalEmptyHint what={tr('i piani provvigionali')} /></section>;
  return (
    <section className={cardClass}>
            <CardHeader
              title={tr('Piani provvigionali dal portale')}
              actions={(
                <>
                  <Select value={gestore} onChange={(e) => { setGestore(e.target.value); setProfiloFilter(''); }} aria-label={tr('Fornitore')} className="w-auto">
                    {gestori.map((g) => <option key={g}>{g}</option>)}
                  </Select>
                  {profili.length > 1 && (
                    <Select value={profiloFilter} onChange={(e) => setProfiloFilter(e.target.value)} aria-label={tr('Profilo')} className="w-auto">
                      <option value="">{tr('Tutti i profili')}</option>
                      {profili.map((p) => <option key={p}>{p}</option>)}
                    </Select>
                  )}
                  <SearchInput value={q} onChange={(e) => setQ(e.target.value)} placeholder={tr('Cerca offerta…')} label={tr('Cerca offerta')} />
                  <ColumnPicker cols={planTable.cols} />
                  {pdfPlan && (
                    <a href={`/api/portal/plans/${pdfPlan.id}/pdf`} target="_blank" rel="noreferrer" className={buttonClass('secondary', 'sm')}>
                      <FileText className="w-3.5 h-3.5" /> {tr('PDF')}
                    </a>
                  )}
                </>
              )}
            />
            <div className="p-4 space-y-3">
                  <DataTable table={planTable} caption={tr('Piani provvigionali')} empty={<div className="px-2 py-4 text-center text-muted">{tr('Nessuna offerta con i filtri scelti.')}</div>} />
                  <p className="text-xs text-muted">{tr('{{n}} offerte · aggiornato: {{syncedAt}}', { n: planTable.rows.length, syncedAt: fmtDateTime(ofGestore[0]?.syncedAt || pdfPlan?.syncedAt) })}</p>
            </div>
    </section>
  );
}
