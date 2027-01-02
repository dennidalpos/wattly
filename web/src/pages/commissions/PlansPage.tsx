import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { FileText } from 'lucide-react';
import { useLocation, useSearchParams } from 'react-router-dom';
import { api } from '../../api/client';
import { fmtDateTime, usePortal } from '../../context/PortalContext';
import { useRememberedFilter } from '../../context/PreferencesContext';
import { ColumnPicker } from '../../components/ui/ColumnPicker';
import { agencyText, mandateName, MandatePlansSection, SuspendedPlans, type ManualPlansData, type PlansFilter } from '../../components/suppliers/MandatePlansSection';
import { PortalEmptyHint } from '../../components/suppliers/PortalEmptyHint';
import { FilePreview } from '../../components/files/FilePreview';
import { Button, CardHeader, cardClass, DataTable, TableExport, LoadError, PageSkeleton, SearchInput, Select, useDataTable } from '../../components/ui';
import { Breadcrumbs } from '../../components/layout/Breadcrumbs';
import { tr } from '../../i18n';
import { useLatest } from '../../lib/useLatest';
import { PLAN_COLUMNS } from './columns';
import { useCommissions, type CommissionsData } from './data';

/** Provvigioni → Piani, divisi per origine: quelli scritti a mano per i mandati e, con un portale, quelli scaricati da lì (`#portale`). */
export function PlansPage() {
  const { hasPortals } = usePortal();
  const { hash } = useLocation();
  const [manual, setManual] = useState<ManualPlansData | null>(null);
  const [error, setError] = useState('');
  const start = useLatest();
  const load = useCallback(async () => {
    const isLast = start();
    try {
      const r = await api<ManualPlansData>('/api/commission-plans');
      if (isLast()) { setManual(r); setError(''); }
    } catch (e) { if (isLast()) setError((e as Error).message); }
  }, [start]);
  useEffect(() => { void load(); }, [load]);
  const portal = useCommissions();
  const [params] = useSearchParams();
  const [savedAgency, setAgency] = useRememberedFilter('commissions.plansAgency', params.get('mandato') ? '' : null);
  const [savedMandate, setMandate] = useRememberedFilter('commissions.manualMandate', params.get('mandato'));
  const { agencies, mandates } = useMemo(() => plansOwners(manual, hasPortals ? portal.data : null), [manual, hasPortals, portal.data]);
  // Una scelta ricordata che non esiste più vale «tutte»; un mandato di un'altra agenzia non svuota la pagina
  const agency = agencies.some((a) => a.value === savedAgency) ? savedAgency : '';
  const ofAgency = mandates.filter((m) => !agency || m.agency === agency);
  const mandate = ofAgency.some((m) => m.value === savedMandate) ? savedMandate : '';
  const filter = useMemo<PlansFilter>(() => ({ agency, mandate }), [agency, mandate]);
  return (
    <div className="space-y-5">
      <Breadcrumbs onlyExplicit currentLabel={tr('Piani')} />
      {mandates.length + agencies.length > 2 && (
        <div className="flex flex-wrap gap-2.5 text-xs">
          <Select value={agency} onChange={(e) => { setAgency(e.target.value); setMandate(''); }} aria-label={tr('Agenzia')} className="w-full sm:w-56">
            <option value="">{tr('Tutte le agenzie')}</option>
            {agencies.map((a) => <option key={a.value} value={a.value}>{a.label}</option>)}
          </Select>
          <Select value={mandate} onChange={(e) => setMandate(e.target.value)} aria-label={tr('Mandato')} className="w-full sm:w-64">
            <option value="">{tr('Tutti i mandati')}</option>
            {ofAgency.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}
          </Select>
        </div>
      )}
      {error ? <FailedSection title={tr('Piani scritti a mano')} message={error} onRetry={() => void load()} />
        : manual ? <MandatePlansSection data={manual} filter={filter} onChanged={load} /> : <PageSkeleton />}
      {hasPortals && manual && <SuspendedPlans plans={manual.suspended} filter={filter} />}
      {hasPortals && <PortalPlans {...portal} filter={filter} show={hash === '#portale' && Boolean(manual || error)} />}
    </div>
  );
}

/** Agenzie e mandati che si possono scegliere: quelli scritti a mano e quelli dei piani del portale. */
function plansOwners(manual: ManualPlansData | null, portal: CommissionsData | null) {
  const agencies = new Map<string, string>();
  const mandates = new Map<string, { value: string; label: string; agency: string }>();
  for (const m of manual?.mandates || []) {
    agencies.set(m.affiliation, agencyText(m));
    mandates.set(String(m.id), { value: String(m.id), agency: m.affiliation, label: [m.userName, mandateName(m.label, m.code)].filter(Boolean).join(' · ') });
  }
  for (const p of portal ? manual?.suspended || [] : []) {
    agencies.set(p.affiliation, agencyText({ affiliation: p.affiliation, label: p.mandateLabel }));
    mandates.set(String(p.mandateId), { value: String(p.mandateId), agency: p.affiliation, label: [p.userName, mandateName(p.mandateLabel, p.mandateCode)].filter(Boolean).join(' · ') });
  }
  for (const p of portal?.plans || []) {
    agencies.set(p.origin, p.agency);
    if (p.mandateId !== null) mandates.set(String(p.mandateId), { value: String(p.mandateId), agency: p.origin, label: mandateName(p.agency, p.mandateCode) });
  }
  const byLabel = (a: { label: string }, b: { label: string }) => a.label.localeCompare(b.label, 'it');
  return { agencies: [...agencies].map(([value, label]) => ({ value, label })).sort(byLabel), mandates: [...mandates.values()].sort(byLabel) };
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
function PortalPlans({ data: all, error, load, filter, show }: ReturnType<typeof useCommissions> & { filter: PlansFilter; show: boolean }) {
  const data = useMemo(() => all && { ...all, plans: all.plans.filter((p) => (!filter.agency || p.origin === filter.agency) && (!filter.mandate || String(p.mandateId) === filter.mandate)) }, [all, filter]);
  const [savedGestore, setGestore] = useRememberedFilter('commissions.gestore');
  const [savedProfilo, setProfiloFilter] = useRememberedFilter('commissions.profilo');
  const [q, setQ] = useState('');
  const [pdfPreview, setPdfPreview] = useState<{ id: number; name: string } | null>(null);
  const gestori = useMemo(() => [...new Set((data?.plans || []).map((p) => p.gestore))].sort((a, b) => a.localeCompare(b, 'it')), [data]);
  // Mandante salvato non più presente (es. piano tolto dal portale): si mostrano tutti i fornitori
  const gestore = gestori.includes(savedGestore) ? savedGestore : '';
  const ofGestore = useMemo(() => (data?.plans || []).filter((p) => (!gestore || p.gestore === gestore) && p.offerta), [data, gestore]);
  const profili = useMemo(() => [...new Set(ofGestore.map((p) => p.profilo).filter(Boolean) as string[])].sort(), [ofGestore]);
  // Come per il mandante: un profilo salvato che questo piano non ha non deve svuotare la tabella
  const profiloFilter = profili.includes(savedProfilo) ? savedProfilo : '';
  const plans = useMemo(() => {
    const n = q.trim().toLowerCase();
    return ofGestore.filter(
      (p) => (!profiloFilter || p.profilo === profiloFilter) &&
        (!n || [p.gestore, p.offerta, p.tipologia, p.profilo, p.livello].some((v) => (v || '').toLowerCase().includes(n)))
    );
  }, [ofGestore, profiloFilter, q]);
  const pdfPlan = gestore ? (data?.plans || []).find((p) => p.gestore === gestore && p.hasPdf) : undefined;
  const latestSync = ofGestore.reduce((max, p) => (p.syncedAt && p.syncedAt > max ? p.syncedAt : max), '') || pdfPlan?.syncedAt;
  const planTable = useDataTable({ rows: plans, columns: PLAN_COLUMNS, rowKey: (p) => p.id, persistKey: 'commissions-plans', defaultSort: { key: 'offerta' } });
  const box = useRef<HTMLDivElement>(null);
  const settled = Boolean(data || error);
  useEffect(() => { if (show && settled) box.current?.scrollIntoView(); }, [show, settled]);

  const title = tr('Piani dal portale');
  return (
    <div ref={box} className="scroll-mt-bar">
      {error ? <FailedSection title={title} message={error} onRetry={load} /> : !data ? <PageSkeleton /> : (
        <section className={cardClass}>
          <CardHeader
            title={title}
            info={tr('Arrivano con l\'aggiornamento del portale: qui si leggono soltanto.')}
            actions={gestori.length > 0 && (
              <>
                <Select value={gestore} onChange={(e) => { setGestore(e.target.value); setProfiloFilter(''); }} aria-label={tr('Fornitore')} className="w-auto">
                  <option value="">{tr('Tutti i fornitori')}</option>
                  {gestori.map((g) => <option key={g} value={g}>{g}</option>)}
                </Select>
                {profili.length > 1 && (
                  <Select value={profiloFilter} onChange={(e) => setProfiloFilter(e.target.value)} aria-label={tr('Profilo')} className="w-auto">
                    <option value="">{tr('Tutti i profili')}</option>
                    {profili.map((p) => <option key={p}>{p}</option>)}
                  </Select>
                )}
                <SearchInput value={q} onChange={(e) => setQ(e.target.value)} placeholder={tr('Cerca offerta…')} label={tr('Cerca offerta')} />
                <ColumnPicker cols={planTable.cols} /><TableExport table={planTable} name={tr('Piani')} />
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
          {gestori.length === 0 && all!.plans.length > 0 ? <p className="p-4 text-xs text-muted">{tr('Nessun piano dal portale per l\'agenzia o il mandato scelti.')}</p>
            : gestori.length === 0 ? <PortalEmptyHint what={tr('i piani provvigionali')} /> : (
            <div className="p-4 space-y-3">
              <DataTable table={planTable} caption={title} empty={<div className="px-2 py-4 text-center text-muted">{tr('Nessuna offerta con i filtri scelti.')}</div>} />
              <p className="text-xs text-muted">{tr('{{n}} offerte · aggiornato: {{syncedAt}}', { n: planTable.rows.length, syncedAt: fmtDateTime(latestSync) })}</p>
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
