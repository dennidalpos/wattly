import { useEffect, useMemo, useRef, useState } from 'react';
import { FileText } from 'lucide-react';
import { useLocation } from 'react-router-dom';
import { api } from '../../api/client';
import { fmtDateTime, usePortal } from '../../context/PortalContext';
import { useRememberedFilter } from '../../context/PreferencesContext';
import { ColumnPicker } from '../../components/ui/ColumnPicker';
import { MandatePlansSection, type ManualPlansData } from '../../components/suppliers/MandatePlansSection';
import { PortalEmptyHint } from '../../components/suppliers/PortalEmptyHint';
import { FilePreview } from '../../components/files/FilePreview';
import { Button, CardHeader, cardClass, DataTable, LoadError, PageSkeleton, SearchInput, Select, useDataTable } from '../../components/ui';
import { tr } from '../../i18n';
import { PLAN_COLUMNS } from './columns';
import { useCommissions } from './data';

/** Provvigioni → Piani, divisi per origine: quelli scritti a mano per i mandati e, con un portale, quelli scaricati da lì (`#portale`). */
export function PlansPage() {
  const { hasPortals } = usePortal();
  const { hash } = useLocation();
  const [manual, setManual] = useState<ManualPlansData | null>(null);
  const [error, setError] = useState('');
  const load = async () => {
    try {
      setManual(await api<ManualPlansData>('/api/commission-plans'));
      setError('');
    } catch (e) { setError((e as Error).message); }
  };
  useEffect(() => { void load(); }, []);
  return (
    <div className="space-y-5">
      {error ? <FailedSection title={tr('Piani scritti a mano')} message={error} onRetry={() => void load()} />
        : manual ? <MandatePlansSection data={manual} onChanged={load} /> : <PageSkeleton />}
      {hasPortals && <PortalPlans show={hash === '#portale' && Boolean(manual || error)} />}
    </div>
  );
}

/** Una parte che non si carica dice quale: l'altra resta in uso. */
function FailedSection({ title, message, onRetry }: { title: string; message: string; onRetry: () => void }) {
  return (
    <section className={cardClass}>
      <CardHeader title={title} />
      <div className="p-4"><LoadError message={message} onRetry={onRetry} /></div>
    </section>
  );
}

/** Sola consultazione di quanto scaricato dal portale dell'agenzia. `show` la porta in vista, quando la parte sopra non si sposta più. */
function PortalPlans({ show }: { show: boolean }) {
  const { data, error, load } = useCommissions();
  const [savedGestore, setGestore] = useRememberedFilter('commissions.gestore');
  const [savedProfilo, setProfiloFilter] = useRememberedFilter('commissions.profilo');
  const [q, setQ] = useState('');
  const [pdfPreview, setPdfPreview] = useState<{ id: number; name: string } | null>(null);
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
  const box = useRef<HTMLDivElement>(null);
  const settled = Boolean(data || error);
  useEffect(() => { if (show && settled) box.current?.scrollIntoView(); }, [show, settled]);

  const title = tr('Piani dal portale');
  return (
    <div ref={box} className="scroll-mt-16">
      {error ? <FailedSection title={title} message={error} onRetry={load} /> : !data ? <PageSkeleton /> : (
        <section className={cardClass}>
          <CardHeader
            title={title}
            info={tr('Arrivano con l\'aggiornamento del portale: qui si leggono soltanto.')}
            actions={gestori.length > 0 && (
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
                  <Button
                    size="sm"
                    onClick={() => setPdfPreview({ id: pdfPlan.id, name: `Provvigioni_${pdfPlan.gestore}.pdf` })}
                    icon={<FileText className="w-3.5 h-3.5" aria-hidden="true" />}
                  >
                    {tr('PDF')}
                  </Button>
                )}
              </>
            )}
          />
          {gestori.length === 0 ? <PortalEmptyHint what={tr('i piani provvigionali')} /> : (
            <div className="p-4 space-y-3">
              <DataTable table={planTable} caption={title} empty={<div className="px-2 py-4 text-center text-muted">{tr('Nessuna offerta con i filtri scelti.')}</div>} />
              <p className="text-xs text-muted">{tr('{{n}} offerte · aggiornato: {{syncedAt}}', { n: planTable.rows.length, syncedAt: fmtDateTime(ofGestore[0]?.syncedAt || pdfPlan?.syncedAt) })}</p>
            </div>
          )}
        </section>
      )}
      {pdfPreview && (
        <FilePreview
          name={pdfPreview.name}
          viewUrl={`/api/portal/plans/${pdfPreview.id}/pdf`}
          downloadUrl={`/api/portal/plans/${pdfPreview.id}/pdf?download=1`}
          pdf
          onClose={() => setPdfPreview(null)}
        />
      )}
    </div>
  );
}
