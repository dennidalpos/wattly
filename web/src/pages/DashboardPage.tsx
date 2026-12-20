import React, { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, BookOpen, CalendarClock, Euro, FileWarning, Users, XCircle } from 'lucide-react';
import { api, can } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { ClientTypeBadge, StatusBadge } from '../components/StatusBadge';
import { buttonClass, DataTable, DateText, LoadError, PageSkeleton, SearchInput, Select, StatCard, useDataTable, type DataColumn } from '../components/ui';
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
  { key: 'client_name', label: tr('Cliente'), primary: true, required: true, sortValue: (r) => r.client_name, render: (r) => <Link to={`/clienti/${r.client_id}`} className="font-semibold text-brand hover:underline">{r.client_name}</Link> },
  {
    key: 'commodity', label: tr('Utenza / POD-PDR'), sortValue: (r) => `${r.commodity} ${r.pod_pdr || ''}`,
    render: (r) => <><span className="font-bold">{tr(r.commodity)}</span>{r.pod_pdr && <div className="text-xs text-muted font-mono">{r.pod_pdr}</div>}</>
  },
  {
    key: 'supplier_name', label: tr('Fornitore'), sortValue: (r) => r.supplier_name,
    render: (r) => <><div className="font-medium">{r.supplier_name}</div>{r.offer_name && <div className="text-xs text-muted truncate max-w-[180px]">{r.offer_name}</div>}</>
  },
  { key: 'status', label: tr('Stato'), sortValue: (r) => r.status, render: (r) => <StatusBadge status={r.status} /> }
];

const SUP_COLUMNS: DataColumn<SupRow, 'supplier_name' | 'total' | 'ko' | 'provvigioni'>[] = [
  {
    key: 'supplier_name', label: tr('Fornitore'), primary: true, sortValue: (s) => s.supplier_name,
    render: (s) => <><div className="font-bold text-slate-800">{s.supplier_name}</div><div className="text-xs text-muted">{tr('{{attivi}} attivi · {{pagati}} pagati', { attivi: s.attivi, pagati: s.pagati })}</div></>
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
          <p className="text-xs text-muted">
            {!can(user, 'clients.all')
              ? tr('Portafoglio personale agente: {{fullName}}', { fullName: user?.fullName ?? '' })
              : tr('Portafoglio complessivo · Monitoraggio scadenze CE, pratiche, documenti e provvigioni')}
          </p>
        </div>
        <div className="flex gap-2">
          <Link to="/offerte/modulo" className={buttonClass('primary')}>
            {tr('Compila Modulo Universale PDF')}
          </Link>
          <Link to="/pratiche/scadenze" className={buttonClass('secondary')}>
            {tr('Vedi Tutte le Pratiche')}
          </Link>
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
        <StatCard to="/clienti" label={tr('Clienti / Utenze')} value={kpis.clientsCount} icon={<Users className="w-4 h-4" />}
          detail={tr('{{supplyPointsCount}} POD/PDR censiti', { supplyPointsCount: kpis.supplyPointsCount })} />
        <StatCard to="/pratiche/scadenze?filter=due" label={tr('Scaduti / 60gg')} value={kpis.expiredActiveCount + kpis.expiring60} tone="text-amber-700" icon={<CalendarClock className="w-4 h-4" />}
          detail={tr('{{expiredActiveCount}} scaduti · {{expiring30}} entro 30gg · {{expiring90}} entro 90gg', { expiredActiveCount: kpis.expiredActiveCount, expiring30: kpis.expiring30, expiring90: kpis.expiring90 })} />
        <StatCard to="/pratiche/scadenze?filter=pending" label={tr('Da Attivazione')} value={kpis.pendingActivationCount} tone="text-brand" icon={<AlertTriangle className="w-4 h-4" />}
          detail={tr('{{inLavorazioneCount}} in lavorazione / firmate', { inLavorazioneCount: kpis.inLavorazioneCount })} />
        <StatCard to="/pratiche/scadenze?status=KO" label={tr('Pratiche KO')} value={kpis.koCount} tone="text-rose-700" icon={<XCircle className="w-4 h-4" />}
          detail={tr('Verifica regole fornitore anti-KO')} />
        <StatCard label={tr('Provvigioni')} value={`€ ${kpis.commissionPaid.toLocaleString(locale)}`} tone="text-emerald-800" icon={<Euro className="w-4 h-4" />}
          detail={tr('€ {{v}} in maturazione', { v: kpis.commissionExpected.toLocaleString(locale) })} />
      </div>

      {/* 5B.4 — CTE Modulistica e dati letti dai documenti */}
      <div className="grid grid-cols-1 gap-4">
        <Link to="/offerte/modulistica" className={`bg-white rounded-xl border p-4 transition ${data.cte && data.cte.expired > 0 ? 'border-rose-200 hover:border-rose-400' : 'border-line hover:border-sky-400'}`}>
          <div className="flex items-center justify-between text-muted text-xs font-bold uppercase">
            <span>{tr('CTE fornitori (Modulistica)')}</span>
            <BookOpen className="w-4 h-4 text-sky-700" />
          </div>
          <div className="mt-2 flex items-baseline gap-4">
            <div><span className="text-2xl font-black text-rose-700">{data.cte?.expired ?? 0}</span> <span className="text-xs text-muted">{tr('scadute')}</span></div>
            <div><span className="text-2xl font-black text-amber-700">{data.cte?.expiring ?? 0}</span> <span className="text-xs text-muted">{tr('in scadenza 30gg')}</span></div>
            <div><span className="text-2xl font-black text-emerald-700">{data.cte?.valid ?? 0}</span> <span className="text-xs text-muted">{tr('valide')}</span></div>
          </div>
          <div className="text-xs text-muted mt-1">{tr('Su {{total}} CTE con data di scadenza · non proporre offerte con CTE scaduta', { total: data.cte?.total ?? 0 })}</div>
        </Link>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 bg-white rounded-xl border border-line overflow-hidden">
          <div className="px-4 py-3 border-b border-line flex flex-wrap items-center justify-between gap-2 bg-slate-50">
            <h2 className="font-bold text-sm text-slate-800">{tr('Prossime Scadenze & Scaduti Attivi ({{n}})', { n: expTable.rows.length })}</h2>
            <div className="flex items-center gap-2"><ColumnPicker cols={expTable.cols} /><Link to="/pratiche/scadenze?filter=expiring" className="text-xs font-bold text-sky-700 hover:underline">{tr('Apri scadenzario →')}</Link></div>
          </div>
          <div className="p-3 border-b border-slate-100 grid grid-cols-1 sm:grid-cols-4 gap-2 text-xs">
            <SearchInput className="sm:col-span-2"
                label={tr('Cerca pratiche')}
                value={expSearch}
                onChange={(e) => setExpSearch(e.target.value)}
                placeholder={tr('Filtra cliente, POD/PDR, fornitore...')}
              />
            <Select aria-label={tr('Utenza')} value={expCommodity} onChange={(e) => setExpCommodity(e.target.value)} className="w-auto">
              <option value="">{tr('Tutte le utenze')}</option>
              <option value="LUCE">{tr('Solo LUCE')}</option>
              <option value="GAS">{tr('Solo GAS')}</option>
              <option value="DUAL">{tr('Solo DUAL')}</option>
            </Select>
            <Select aria-label={tr('Stato')} value={expStatus} onChange={(e) => setExpStatus(e.target.value)} className="w-auto">
              <option value="">{tr('Tutti gli stati')}</option>
              <option value="ATTIVO">{tr('Attivo')}</option>
              <option value="SCADUTO">{tr('Scaduto')}</option>
            </Select>
          </div>
          <DataTable table={expTable} caption={tr('Prossime scadenze')} empty={<div className="px-4 py-6 text-center text-muted">{tr('Nessuna scadenza attiva trovata.')}</div>} />
        </div>

        <div className="space-y-6">
          <div className="bg-white rounded-xl border border-line overflow-hidden">
            <div className="px-4 py-3 border-b border-line flex items-center gap-2 bg-slate-50">
              <FileWarning className="w-4 h-4 text-amber-600" />
              <h2 className="font-bold text-sm text-slate-800">{tr('Alert Documenti d\'Identità')}</h2>
            </div>
            <div className="divide-y divide-slate-100 max-h-64 overflow-y-auto">
              {data.docAlerts.length === 0 ? (
                <div className="p-4 text-xs text-muted">{tr('Nessun documento scaduto o in scadenza entro 30gg.')}</div>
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

          <div className="bg-white rounded-xl border border-line overflow-hidden">
            <div className="px-4 py-3 border-b border-line bg-slate-50">
              <h2 className="font-bold text-sm text-slate-800">{tr('Volumi per Fornitore')}</h2>
            </div>
            <DataTable table={supTable} cards={false} uppercaseHeaders={false} caption={tr('Volumi per fornitore')} empty={<div className="px-4 py-4 text-center text-muted">{tr('Nessuna pratica presente.')}</div>} />
          </div>
        </div>
      </div>
    </div>
  );
}
