import React, { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, BookOpen, CalendarClock, Euro, FileWarning, Users, XCircle } from 'lucide-react';
import { api } from '../api/client';
import { ClientTypeBadge } from '../components/StatusBadge';
import { DataTable, LoadError, PageSkeleton, StatCard, useDataTable, type DataColumn, CardHeader, cardClass, ScrollBox } from '../components/ui';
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

type SupRow = DashboardData['bySupplier'][number];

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
  const [data, setData] = useState<DashboardData | null>(null);
  const [loading, setLoading] = useState(true);

  const [error, setError] = useState('');
  const load = () => {
    setLoading(true);
    api<DashboardData>('/api/dashboard')
      .then(setData)
      .catch((e) => setError((e as Error).message))
      .finally(() => setLoading(false));
  };
  useEffect(load, []);

  const supRows = useMemo(() => data?.bySupplier || [], [data]);
  const supTable = useDataTable({ rows: supRows, columns: SUP_COLUMNS, rowKey: (s) => s.supplier_name, sortPersistKey: 'dashboard-suppliers', defaultSort: { key: 'total', dir: 'desc' } });

  if (loading) return <PageSkeleton />;
  if (!data) return <LoadError message={error} onRetry={load} />;

  const { kpis } = data;

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
        <StatCard to="/clienti" label={tr('Clienti / Utenze')} value={kpis.clientsCount} icon={<Users className="w-4 h-4" />}
          detail={tr('{{supplyPointsCount}} POD/PDR censiti', { supplyPointsCount: kpis.supplyPointsCount })} />
        <StatCard to="/pratiche/scadenze?filter=due" label={tr('Scaduti / 60gg')} value={kpis.expiredActiveCount + kpis.expiring60} tone="text-amber-700" icon={<CalendarClock className="w-4 h-4" />}
          detail={tr('{{expiredActiveCount}} scaduti · {{expiring30}} entro 30gg · {{expiring90}} entro 90gg', { expiredActiveCount: kpis.expiredActiveCount, expiring30: kpis.expiring30, expiring90: kpis.expiring90 })} />
        <StatCard to="/pratiche/contratti?filter=pending" label={tr('Da Attivazione')} value={kpis.pendingActivationCount} tone="text-brand" icon={<AlertTriangle className="w-4 h-4" />}
          detail={tr('{{inLavorazioneCount}} in lavorazione / firmate', { inLavorazioneCount: kpis.inLavorazioneCount })} />
        <StatCard to="/pratiche/contratti?status=KO" label={tr('Pratiche KO')} value={kpis.koCount} tone="text-rose-700" icon={<XCircle className="w-4 h-4" />} />
        <StatCard to="/provvigioni/importi" label={tr('Provvigioni')} value={`€ ${kpis.commissionPaid.toLocaleString(locale)}`} tone="text-emerald-800" icon={<Euro className="w-4 h-4" />}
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
          <div className="text-xs text-muted mt-1">{tr('Su {{total}} CTE con data di scadenza', { total: data.cte?.total ?? 0 })}</div>
        </Link>
      </div>

      <div className="grid lg:grid-cols-2 items-start gap-6">
          <div className={`${cardClass} overflow-hidden`}>
            <CardHeader icon={<FileWarning className="w-4 h-4 text-amber-700" aria-hidden="true" />} title={tr('Documenti d\'identità in scadenza')} />
            <ScrollBox height="sm" className="divide-y divide-slate-200">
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
            </ScrollBox>
          </div>

          <div className={`${cardClass} overflow-hidden`}>
            <CardHeader title={tr('Volumi per fornitore')} />
            <DataTable table={supTable} scroll={false} cards={false} uppercaseHeaders={false} caption={tr('Volumi per fornitore')} empty={<div className="px-4 py-4 text-center text-muted">{tr('Nessuna pratica presente.')}</div>} />
          </div>
      </div>
    </div>
  );
}
