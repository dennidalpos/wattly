import React, { useEffect, useMemo, useState } from 'react';
import { FileText, Search } from 'lucide-react';
import { api } from '../api/client';
import { fmtDateTime, fmtEuro, usePortal } from '../context/PortalContext';
import { useRememberedFilter } from '../context/PreferencesContext';
import { ColumnPicker } from '../components/ColumnPicker';
import { DataTable, LoadError, PageSkeleton, useDataTable, type DataColumn } from '../components/ui';
import { PortalEmptyHint } from '../components/PortalEmptyHint';
import { MandatePlansSection, type ManualPlansData } from '../components/MandatePlansSection';
import { locale, tr } from '../i18n';

interface CommissionsData {
  year: string;
  totals: { pagate: number; daFatturare: number; inLavorazione: number; perseKo: number; pagateAnno: number };
  byMonth: Array<{ mese: string; righe: number; importo: number }>;
  bySupplier: Array<{ gestore: string; righe: number; pagate: number; daFatturare: number; inLavorazione: number }>;
  plans: Array<{ id: number; gestore: string; profilo: string | null; tipologia: string | null; offerta: string | null; livello: string | null; importo: number | null; importoText: string | null; hasPdf: number; syncedAt: string }>;
}

type Plan = CommissionsData['plans'][number];
type Supplier = CommissionsData['bySupplier'][number];
type PlanCol = 'profilo' | 'tipologia' | 'offerta' | 'livello' | 'importo';

const PLAN_COLUMNS: DataColumn<Plan, PlanCol>[] = [
  { key: 'profilo', label: tr('Profilo'), sortValue: (p) => p.profilo || '', render: (p) => p.profilo },
  { key: 'tipologia', label: tr('Tipologia'), sortValue: (p) => p.tipologia || '', render: (p) => p.tipologia },
  { key: 'offerta', label: tr('Offerta'), required: true, primary: true, className: 'font-semibold', sortValue: (p) => p.offerta || '', render: (p) => p.offerta },
  { key: 'livello', label: tr('Livello'), className: 'text-slate-500', sortValue: (p) => p.livello || '', render: (p) => p.livello },
  { key: 'importo', label: tr('Importo'), align: 'right', className: 'font-bold', sortValue: (p) => p.importo ?? -1, render: (p) => (p.importo != null ? fmtEuro(p.importo) : p.importoText) }
];
const SUPPLIER_COLUMNS: DataColumn<Supplier, 'gestore' | 'pagate' | 'daFatturare' | 'inLavorazione'>[] = [
  { key: 'gestore', label: tr('Mandante'), primary: true, className: 'font-bold', sortValue: (s) => s.gestore, render: (s) => s.gestore },
  { key: 'pagate', label: tr('Pagate'), align: 'right', sortValue: (s) => s.pagate || 0, render: (s) => fmtEuro(s.pagate) },
  { key: 'daFatturare', label: tr('Da fatturare'), align: 'right', sortValue: (s) => s.daFatturare || 0, render: (s) => fmtEuro(s.daFatturare) },
  { key: 'inLavorazione', label: tr('In lavorazione'), align: 'right', sortValue: (s) => s.inLavorazione || 0, render: (s) => fmtEuro(s.inLavorazione) }
];

/** "2026-11" → "nov 2026", nella lingua scelta. */
const fmtMese = (m: string) => {
  const [y, mm] = m.split('-').map(Number);
  return y && mm ? new Date(y, mm - 1, 1).toLocaleDateString(locale, { month: 'short', year: 'numeric' }) : m;
};

export function CommissionsPage() {
  const { lastFinishedAt } = usePortal();
  const [data, setData] = useState<CommissionsData | null>(null);
  // Filtri ricordati per l'utente (lotto v10, 5H.6)
  const [savedGestore, setGestore] = useRememberedFilter('commissions.gestore');
  const [profiloFilter, setProfiloFilter] = useRememberedFilter('commissions.profilo');
  const [q, setQ] = useState('');

  // Piani dei mandati senza portale (D5): applicarli alle pratiche cambia anche gli importi qui sopra
  const [manual, setManual] = useState<ManualPlansData | null>(null);
  const [error, setError] = useState('');
  const load = async () => {
    await Promise.all([
      api<CommissionsData>('/api/portal/commissions').then((d) => { setData(d); setError(''); }).catch((e) => setError((e as Error).message)),
      api<ManualPlansData>('/api/commission-plans').then(setManual).catch(() => setManual(null))
    ]);
  };
  useEffect(() => { void load(); }, [lastFinishedAt]);
  const hasManual = (manual?.mandates.length || 0) > 0;

  const gestori = useMemo(() => [...new Set((data?.plans || []).map((p) => p.gestore))], [data]);
  // Mandante salvato non più presente (es. piano tolto dal portale): si mostra il primo disponibile
  const gestore = gestori.includes(savedGestore) ? savedGestore : gestori[0] || '';
  const ofGestore = useMemo(() => (data?.plans || []).filter((p) => p.gestore === gestore && p.offerta), [data, gestore]);
  const profili = useMemo(() => [...new Set(ofGestore.map((p) => p.profilo).filter(Boolean) as string[])].sort(), [ofGestore]);
  const plans = useMemo(() => {
    const n = q.trim().toLowerCase();
    return ofGestore.filter(
      (p) => (!profiloFilter || p.profilo === profiloFilter) &&
        (!n || [p.offerta, p.tipologia, p.profilo, p.livello].some((v) => (v || '').toLowerCase().includes(n)))
    );
  }, [ofGestore, profiloFilter, q]);
  const pdfPlan = (data?.plans || []).find((p) => p.gestore === gestore && p.hasPdf);
  const maxMonth = Math.max(1, ...(data?.byMonth || []).map((m) => m.importo || 0));

  // Tabelle uniche (lotto v13): chiavi di colonne e ordinamento già salvate mantenute
  const planTable = useDataTable({ rows: plans, columns: PLAN_COLUMNS, rowKey: (p) => p.id, persistKey: 'commissions-plans', defaultSort: { key: 'offerta' } });
  const supplierRows = useMemo(() => data?.bySupplier || [], [data]);
  const supplierTable = useDataTable({ rows: supplierRows, columns: SUPPLIER_COLUMNS, rowKey: (s) => s.gestore, sortPersistKey: 'commissions-suppliers', defaultSort: { key: 'pagate', dir: 'desc' } });

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-extrabold text-slate-900">{tr('Provvigioni')}</h1>
          <p className="text-xs text-slate-500">{tr('Importi e piani provvigionali: dal portale del mandante e, per i mandati senza portale, dalle pratiche.')}</p>
        </div>
      </div>

      {error ? <LoadError message={error} onRetry={() => void load()} /> : !data ? <PageSkeleton /> : (
        <>
          {data.bySupplier.length === 0 && data.plans.length === 0 && manual && !hasManual && (
            <section className="bg-white border border-slate-200 rounded-xl">
              <PortalEmptyHint what={tr('importi e piani provvigionali')} manual={tr('Per i mandati senza portale gli importi si inseriscono a mano qui sotto.')} />
            </section>
          )}
          <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
            {[
              { l: tr('Pagate nel {{year}}', { year: data.year }), v: data.totals.pagateAnno, t: 'text-emerald-700' },
              { l: tr('Pagate (totale)'), v: data.totals.pagate, t: 'text-emerald-800' },
              { l: tr('Da fatturare'), v: data.totals.daFatturare, t: 'text-violet-700' },
              { l: tr('In lavorazione (attese)'), v: data.totals.inLavorazione, t: 'text-sky-800' },
              { l: tr('Non maturate (KO)'), v: data.totals.perseKo, t: 'text-red-700' }
            ].map((k) => (
              <div key={k.l} className="bg-white border border-slate-200 rounded-xl p-3">
                <div className={`text-lg font-extrabold ${k.t}`}>{fmtEuro(k.v)}</div>
                <div className="text-xs font-semibold text-slate-500">{k.l}</div>
              </div>
            ))}
          </div>

          <div className="grid lg:grid-cols-2 gap-4">
            <section className="bg-white border border-slate-200 rounded-xl p-4">
              <h2 className="text-sm font-extrabold text-slate-900 mb-3">{tr('Pagamenti per mese')}</h2>
              {data.byMonth.length === 0 ? <p className="text-xs text-slate-500">{tr('Nessun pagamento registrato.')}</p> : (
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
            </section>

            <section className="bg-white border border-slate-200 rounded-xl p-4 overflow-x-auto">
              <h2 className="text-sm font-extrabold text-slate-900 mb-3">{tr('Per mandante')}</h2>
              <DataTable table={supplierTable} cards={false} uppercaseHeaders={false} caption={tr('Provvigioni per mandante')} empty={<div className="py-3 text-slate-500">{tr('Nessuna pratica con provvigione.')}</div>} />
            </section>
          </div>

          {manual && <MandatePlansSection data={manual} onChanged={load} />}

          {(gestori.length > 0 || !hasManual) && <section className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-extrabold text-slate-900">{tr('Piani provvigionali dal portale')}</h2>
              {gestori.length > 0 && <div className="flex flex-wrap items-center gap-2">
                <select value={gestore} onChange={(e) => { setGestore(e.target.value); setProfiloFilter(''); }} aria-label={tr('Mandante')} className="px-2 py-1.5 border border-slate-300 rounded-lg text-xs">
                  {gestori.map((g) => <option key={g}>{g}</option>)}
                </select>
                {profili.length > 1 && (
                  <select value={profiloFilter} onChange={(e) => setProfiloFilter(e.target.value)} aria-label={tr('Profilo')} className="px-2 py-1.5 border border-slate-300 rounded-lg text-xs">
                    <option value="">{tr('Tutti i profili')}</option>
                    {profili.map((p) => <option key={p}>{p}</option>)}
                  </select>
                )}
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-slate-500 absolute left-2.5 top-1/2 -translate-y-1/2" />
                  <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={tr('Cerca offerta…')} aria-label={tr('Cerca offerta')} className="pl-8 pr-2 py-1.5 border border-slate-300 rounded-lg text-xs w-44" />
                </div>
                <ColumnPicker cols={planTable.cols} />
                {pdfPlan && (
                  <a href={`/api/portal/plans/${pdfPlan.id}/pdf`} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-slate-300 text-xs font-bold text-slate-700 hover:bg-slate-50">
                    <FileText className="w-3.5 h-3.5" /> {tr('PDF')}
                  </a>
                )}
              </div>}
            </div>
            {gestori.length === 0 ? (
              <p className="text-xs text-slate-500">{tr('Nessun piano provvigionale scaricato dal portale.')}</p>
            ) : (
              <>
                <DataTable table={planTable} caption={tr('Piani provvigionali')} empty={<div className="px-2 py-4 text-center text-slate-500">{tr('Nessuna offerta con i filtri scelti.')}</div>} />
                <p className="text-xs text-slate-500">{tr('{{n}} offerte · aggiornato: {{syncedAt}}', { n: planTable.rows.length, syncedAt: fmtDateTime(ofGestore[0]?.syncedAt || pdfPlan?.syncedAt) })}</p>
              </>
            )}
          </section>}
        </>
      )}
    </div>
  );
}
