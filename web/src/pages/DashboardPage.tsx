import React, { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, BookOpen, CalendarClock, Euro, FileWarning, Search, Users, XCircle } from 'lucide-react';
import { api, can } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { ClientTypeBadge, StatusBadge } from '../components/StatusBadge';
import { DataTable, DateText, LoadError, PageSkeleton, useDataTable, type DataColumn } from '../components/ui';
import { ColumnPicker } from '../components/ColumnPicker';
import { fmtDate } from '../lib/format';
import { locale, tr } from '../i18n';

interface DashboardData {
  cte?: { expired: number; expiring: number; valid: number; total: number };
  kpis: {
    clientsCount: number;
    supplyPointsCount: number;
    expiredActiveCount: number;
    expiring30: number;
    expiring60: number;
    expiring90: number;
    pendingActivationCount: number;
    koCount: number;
    inLavorazioneCount: number;
    commissionPaid: number;
    commissionExpected: number;
  };
  expiringList: Array<{
    id: number;
    client_id: number;
    client_name: string;
    client_type: string;
    supplier_name: string;
    offer_name: string;
    commodity: string;
    price_type: string;
    status: string;
    expiry_date: string;
    pod_pdr: string | null;
  }>;
  docAlerts: Array<{
    id: number;
    display_name: string;
    client_type: string;
    doc_scadenza: string | null;
    visura_date: string | null;
  }>;
  bySupplier: Array<{
    supplier_name: string;
    total: number;
    attivi: number;
    pagati: number;
    ko: number;
    provvigioni: number;
  }>;
}

type ExpRow = DashboardData['expiringList'][number];
type SupRow = DashboardData['bySupplier'][number];

const EXP_COLUMNS: DataColumn<ExpRow, 'expiry_date' | 'client_name' | 'commodity' | 'supplier_name' | 'status'>[] = [
  { key: 'expiry_date', label: tr('Scadenza'), className: 'font-bold whitespace-nowrap text-slate-800', sortValue: (r) => r.expiry_date, render: (r) => <DateText value={r.expiry_date} relative /> },
  { key: 'client_name', label: tr('Cliente'), primary: true, required: true, sortValue: (r) => r.client_name, render: (r) => <Link to={`/clienti/${r.client_id}`} className="font-semibold text-sky-800 hover:underline">{r.client_name}</Link> },
  {
    key: 'commodity', label: tr('Utenza / POD-PDR'), sortValue: (r) => `${r.commodity} ${r.pod_pdr || ''}`,
    render: (r) => <><span className="font-bold">{tr(r.commodity)}</span>{r.pod_pdr && <div className="text-xs text-slate-500 font-mono">{r.pod_pdr}</div>}</>
  },
  {
    key: 'supplier_name', label: tr('Fornitore'), sortValue: (r) => r.supplier_name,
    render: (r) => <><div className="font-medium">{r.supplier_name}</div>{r.offer_name && <div className="text-xs text-slate-500 truncate max-w-[180px]">{r.offer_name}</div>}</>
  },
  { key: 'status', label: tr('Stato'), sortValue: (r) => r.status, render: (r) => <StatusBadge status={r.status} /> }
];

const SUP_COLUMNS: DataColumn<SupRow, 'supplier_name' | 'total' | 'ko' | 'provvigioni'>[] = [
  {
    key: 'supplier_name', label: tr('Fornitore'), primary: true, sortValue: (s) => s.supplier_name,
    render: (s) => <><div className="font-bold text-slate-800">{s.supplier_name}</div><div className="text-xs text-slate-500">{tr('{{attivi}} attivi · {{pagati}} pagati', { attivi: s.attivi, pagati: s.pagati })}</div></>
  },
  { key: 'total', label: tr('Prat.'), align: 'right', className: 'font-extrabold text-slate-900', sortValue: (s) => s.total, render: (s) => s.total },
  { key: 'ko', label: 'KO', align: 'right', className: 'font-semibold text-rose-600', sortValue: (s) => s.ko, render: (s) => s.ko || '—' },
  { key: 'provvigioni', label: tr('Provv.'), align: 'right', className: 'font-semibold text-emerald-700 whitespace-nowrap', sortValue: (s) => s.provvigioni, render: (s) => (s.provvigioni > 0 ? `€ ${s.provvigioni}` : '—') }
];

export function DashboardPage() {
  const { user } = useAuth();
  const [data, setData] = useState<DashboardData | null>(null);
  const [loading, setLoading] = useState(true);

  const [expSearch, setExpSearch] = useState('');
  const [expCommodity, setExpCommodity] = useState('');
  const [expStatus, setExpStatus] = useState('');

  const [error, setError] = useState('');
  const load = () => {
    setLoading(true);
    api<DashboardData>('/api/dashboard')
      .then(setData)
      .catch((e) => setError((e as Error).message))
      .finally(() => setLoading(false));
  };
  useEffect(load, []);

  const filteredExpiring = useMemo(() => {
    const list = data?.expiringList || [];
    return list.filter((row) => {
      if (expCommodity && row.commodity !== expCommodity) return false;
      if (expStatus && row.status !== expStatus) return false;
      if (expSearch.trim()) {
        const needle = expSearch.trim().toLowerCase();
        const hay = `${row.client_name} ${row.supplier_name} ${row.offer_name || ''} ${row.pod_pdr || ''}`.toLowerCase();
        if (!hay.includes(needle)) return false;
      }
      return true;
    });
  }, [data?.expiringList, expCommodity, expStatus, expSearch]);

  // Tabelle uniche (lotto v13): chiavi di ordinamento già salvate mantenute
  const expTable = useDataTable({ rows: filteredExpiring, columns: EXP_COLUMNS, rowKey: (r) => r.id, persistKey: 'dashboard-expiring', defaultSort: { key: 'expiry_date' } });
  const supRows = useMemo(() => data?.bySupplier || [], [data]);
  const supTable = useDataTable({ rows: supRows, columns: SUP_COLUMNS, rowKey: (s) => s.supplier_name, sortPersistKey: 'dashboard-suppliers', defaultSort: { key: 'total', dir: 'desc' } });

  if (loading) return <PageSkeleton />;
  if (!data) return <LoadError message={error} onRetry={load} />;

  const { kpis } = data;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-xs text-slate-500">
            {!can(user, 'clients.all')
              ? tr('Portafoglio personale agente: {{fullName}}', { fullName: user?.fullName ?? '' })
              : tr('Portafoglio complessivo · Monitoraggio scadenze CE, pratiche, documenti e provvigioni')}
          </p>
        </div>
        <div className="flex gap-2">
          <Link to="/offerte/modulo" className="px-3.5 py-2 rounded-lg bg-sky-800 hover:bg-sky-900 text-white text-xs font-bold">
            {tr('Compila Modulo Universale PDF')}
          </Link>
          <Link to="/pratiche/scadenze" className="px-3.5 py-2 rounded-lg bg-white border border-slate-300 hover:bg-slate-50 text-slate-700 text-xs font-bold">
            {tr('Vedi Tutte le Pratiche')}
          </Link>
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
        <Link to="/clienti" className="bg-white rounded-xl border border-slate-200 p-4 hover:border-sky-400 transition">
          <div className="flex items-center justify-between text-slate-500 text-xs font-bold uppercase">
            <span>{tr('Clienti / Utenze')}</span>
            <Users className="w-4 h-4 text-sky-700" />
          </div>
          <div className="mt-2 text-2xl font-black text-slate-900">{kpis.clientsCount}</div>
          <div className="text-xs text-slate-500 mt-1">{tr('{{supplyPointsCount}} POD/PDR censiti', { supplyPointsCount: kpis.supplyPointsCount })}</div>
        </Link>

        <Link to="/pratiche/scadenze?filter=due" className="bg-white rounded-xl border border-amber-200 p-4 hover:border-amber-400 transition">
          <div className="flex items-center justify-between text-amber-700 text-xs font-bold uppercase">
            <span>{tr('Scaduti / 60gg')}</span>
            <CalendarClock className="w-4 h-4 text-amber-600" />
          </div>
          <div className="mt-2 text-2xl font-black text-amber-700">{kpis.expiredActiveCount + kpis.expiring60}</div>
          <div className="text-xs text-slate-500 mt-1">{tr('{{expiredActiveCount}} scaduti · {{expiring30}} entro 30gg · {{expiring90}} entro 90gg', { expiredActiveCount: kpis.expiredActiveCount, expiring30: kpis.expiring30, expiring90: kpis.expiring90 })}</div>
        </Link>

        <Link to="/pratiche/scadenze?filter=pending" className="bg-white rounded-xl border border-blue-200 p-4 hover:border-blue-400 transition">
          <div className="flex items-center justify-between text-blue-700 text-xs font-bold uppercase">
            <span>{tr('Da Attivazione')}</span>
            <AlertTriangle className="w-4 h-4 text-blue-600" />
          </div>
          <div className="mt-2 text-2xl font-black text-blue-800">{kpis.pendingActivationCount}</div>
          <div className="text-xs text-slate-500 mt-1">{tr('{{inLavorazioneCount}} in lavorazione / firmate', { inLavorazioneCount: kpis.inLavorazioneCount })}</div>
        </Link>

        <Link to="/pratiche/scadenze?status=KO" className="bg-white rounded-xl border border-rose-200 p-4 hover:border-rose-400 transition">
          <div className="flex items-center justify-between text-rose-700 text-xs font-bold uppercase">
            <span>{tr('Pratiche KO')}</span>
            <XCircle className="w-4 h-4 text-rose-600" />
          </div>
          <div className="mt-2 text-2xl font-black text-rose-700">{kpis.koCount}</div>
          <div className="text-xs text-slate-500 mt-1">{tr('Verifica regole fornitore anti-KO')}</div>
        </Link>

        <div className="bg-white rounded-xl border border-emerald-200 p-4">
          <div className="flex items-center justify-between text-emerald-700 text-xs font-bold uppercase">
            <span>{tr('Provvigioni')}</span>
            <Euro className="w-4 h-4 text-emerald-600" />
          </div>
          <div className="mt-2 text-2xl font-black text-emerald-800">€ {kpis.commissionPaid.toLocaleString(locale)}</div>
          <div className="text-xs text-slate-500 mt-1">{tr('€ {{v}} in maturazione', { v: kpis.commissionExpected.toLocaleString(locale) })}</div>
        </div>
      </div>

      {/* 5B.4 — CTE Modulistica e dati letti dai documenti */}
      <div className="grid grid-cols-1 gap-4">
        <Link to="/offerte/modulistica" className={`bg-white rounded-xl border p-4 transition ${data.cte && data.cte.expired > 0 ? 'border-rose-200 hover:border-rose-400' : 'border-slate-200 hover:border-sky-400'}`}>
          <div className="flex items-center justify-between text-slate-500 text-xs font-bold uppercase">
            <span>{tr('CTE fornitori (Modulistica)')}</span>
            <BookOpen className="w-4 h-4 text-sky-700" />
          </div>
          <div className="mt-2 flex items-baseline gap-4">
            <div><span className="text-2xl font-black text-rose-700">{data.cte?.expired ?? 0}</span> <span className="text-xs text-slate-500">{tr('scadute')}</span></div>
            <div><span className="text-2xl font-black text-amber-700">{data.cte?.expiring ?? 0}</span> <span className="text-xs text-slate-500">{tr('in scadenza 30gg')}</span></div>
            <div><span className="text-2xl font-black text-emerald-700">{data.cte?.valid ?? 0}</span> <span className="text-xs text-slate-500">{tr('valide')}</span></div>
          </div>
          <div className="text-xs text-slate-500 mt-1">{tr('Su {{total}} CTE con data di scadenza · non proporre offerte con CTE scaduta', { total: data.cte?.total ?? 0 })}</div>
        </Link>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 bg-white rounded-xl border border-slate-200 overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 bg-slate-50">
            <h2 className="font-bold text-sm text-slate-800">{tr('Prossime Scadenze & Scaduti Attivi ({{n}})', { n: expTable.rows.length })}</h2>
            <div className="flex items-center gap-2"><ColumnPicker cols={expTable.cols} /><Link to="/pratiche/scadenze?filter=expiring" className="text-xs font-bold text-sky-700 hover:underline">{tr('Apri scadenzario →')}</Link></div>
          </div>
          <div className="p-3 border-b border-slate-100 grid grid-cols-1 sm:grid-cols-4 gap-2 text-xs">
            <div className="relative sm:col-span-2">
              <Search className="w-3.5 h-3.5 text-slate-500 absolute left-2.5 top-2.5" />
              <input
                aria-label={tr('Cerca pratiche')}
                value={expSearch}
                onChange={(e) => setExpSearch(e.target.value)}
                placeholder={tr('Filtra cliente, POD/PDR, fornitore...')}
                className="w-full pl-8 pr-2.5 py-1.5 border border-slate-300 rounded-lg"
              />
            </div>
            <select aria-label={tr('Utenza')} value={expCommodity} onChange={(e) => setExpCommodity(e.target.value)} className="border border-slate-300 rounded-lg px-2 py-1.5">
              <option value="">{tr('Tutte le utenze')}</option>
              <option value="LUCE">{tr('Solo LUCE')}</option>
              <option value="GAS">{tr('Solo GAS')}</option>
              <option value="DUAL">{tr('Solo DUAL')}</option>
            </select>
            <select aria-label={tr('Stato')} value={expStatus} onChange={(e) => setExpStatus(e.target.value)} className="border border-slate-300 rounded-lg px-2 py-1.5">
              <option value="">{tr('Tutti gli stati')}</option>
              <option value="ATTIVO">{tr('Attivo')}</option>
              <option value="SCADUTO">{tr('Scaduto')}</option>
            </select>
          </div>
          <DataTable table={expTable} caption={tr('Prossime scadenze')} empty={<div className="px-4 py-6 text-center text-slate-500">{tr('Nessuna scadenza attiva trovata.')}</div>} />
        </div>

        <div className="space-y-6">
          <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200 flex items-center gap-2 bg-slate-50">
              <FileWarning className="w-4 h-4 text-amber-600" />
              <h2 className="font-bold text-sm text-slate-800">{tr('Alert Documenti d\'Identità')}</h2>
            </div>
            <div className="divide-y divide-slate-100 max-h-64 overflow-y-auto">
              {data.docAlerts.length === 0 ? (
                <div className="p-4 text-xs text-slate-500">{tr('Nessun documento scaduto o in scadenza entro 30gg.')}</div>
              ) : data.docAlerts.map((d) => (
                <Link key={d.id} to={`/clienti/${d.id}`} className="block px-4 py-2.5 hover:bg-slate-50">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-bold text-slate-800">{d.display_name}</span>
                    <ClientTypeBadge type={d.client_type} />
                  </div>
                  <div className="text-xs text-rose-700 font-semibold mt-0.5">
                    {tr('Scadenza doc: {{v}}', { v: d.doc_scadenza ? fmtDate(d.doc_scadenza) : 'N/D' })}
                  </div>
                </Link>
              ))}
            </div>
          </div>

          <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200 bg-slate-50">
              <h2 className="font-bold text-sm text-slate-800">{tr('Volumi per Fornitore')}</h2>
            </div>
            <DataTable table={supTable} cards={false} uppercaseHeaders={false} caption={tr('Volumi per fornitore')} empty={<div className="px-4 py-4 text-center text-slate-500">{tr('Nessuna pratica presente.')}</div>} />
          </div>
        </div>
      </div>
    </div>
  );
}
