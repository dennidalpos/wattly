import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api/client';
import { ColumnPicker } from '../components/ui/ColumnPicker';
import { DataTable, LoadError, PageSkeleton, Stat, StatRow, useDataTable, type DataColumn, buttonClass, CardHeader, cardClass } from '../components/ui';
import { useScope } from '../context/ScopeContext';
import { countSupplies, fmtEuro, fmtDate } from '../lib/format';
import { useAffiliations } from './affiliations/data';
import { AFFILIATION_COLUMNS } from './affiliations/shared';
import { tr } from '../i18n';

interface DashboardData {
  cte?: { expired: number; expiring: number; valid: number; total: number };
  kpis: {
    clientsCount: number;
    supplyPointsCount: number;
    expiredActiveCount: number;
    expiring30: number;
    expiringDue: number;
    warnDays: number;
    expiring90: number;
    pendingActivationCount: number;
    koCount: number;
    inLavorazioneCount: number;
    commissionPaid: number;
    commissionExpected: number;
    commissionReversed: number;
    lastReversal: string | null;
  };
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
    key: 'supplier_name', label: tr('Fornitore'), required: true, primary: true, sortValue: (s) => s.supplier_name,
    render: (s) => <><div className="font-semibold text-slate-800">{s.supplier_name}</div><div className="text-xs text-muted">{tr('{{attivi}} attivi · {{pagati}} pagati', { attivi: s.attivi, pagati: s.pagati })}</div></>
  },
  { key: 'total', label: tr('Pratiche'), align: 'right', className: 'tabular-nums', sortValue: (s) => s.total, render: (s) => s.total },
  { key: 'ko', label: 'KO', align: 'right', className: 'tabular-nums text-rose-700', sortValue: (s) => s.ko, render: (s) => s.ko || <span className="text-muted">0</span> },
  { key: 'provvigioni', label: tr('Provv.'), align: 'right', className: 'tabular-nums whitespace-nowrap', sortValue: (s) => s.provvigioni, render: (s) => (s.provvigioni > 0 ? fmtEuro(s.provvigioni) : '—') }
];

/** Provvigioni divise per affiliazione. Con una scelta nella barra in alto resta solo la sua riga, come le altre cifre della pagina. */
function AffiliationTotals() {
  const { scope } = useScope();
  const { data, error, load } = useAffiliations();
  const rows = useMemo(() => (data?.affiliations || []).filter((a) => !scope || a.key === scope), [data, scope]);
  const table = useDataTable({ rows, columns: AFFILIATION_COLUMNS, rowKey: (a) => a.key, defaultSort: { key: 'paid', dir: 'desc' } });
  if (error) return <LoadError message={error} onRetry={load} />;
  if (data && rows.length === 0) return null;
  return (
    <section className={`${cardClass} overflow-hidden`}>
      <CardHeader title={tr('Totali per affiliazione')} actions={<Link to="/affiliazioni" className={buttonClass('secondary', 'sm')}>{tr('Apri Affiliazioni')}</Link>} />
      <DataTable table={table} loading={!data} scroll={false} caption={tr('Totali per affiliazione')} />
    </section>
  );
}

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
  const supTable = useDataTable({ rows: supRows, columns: SUP_COLUMNS, rowKey: (s) => s.supplier_name, persistKey: 'dashboard-suppliers', defaultSort: { key: 'total', dir: 'desc' } });

  if (loading) return <PageSkeleton />;
  if (!data) return <LoadError message={error} onRetry={load} />;

  const { kpis } = data;

  return (
    <div className="space-y-6">
      <StatRow>
        <Stat to="/clienti" label={tr('Clienti')} value={kpis.clientsCount} detail={countSupplies(kpis.supplyPointsCount)} />
        <Stat to="/pratiche/scadenze?filter=due" label={tr('Scadute o entro {{n}} giorni', { n: kpis.warnDays })} value={kpis.expiredActiveCount + kpis.expiringDue} alert={kpis.expiredActiveCount + kpis.expiringDue > 0 && 'amber'}
          detail={tr('{{expired}} scadute, {{soon}} entro 30 giorni', { expired: kpis.expiredActiveCount, soon: kpis.expiring30 })} />
        <Stat to="/pratiche/contratti?filter=pending" label={tr('Da attivare')} value={kpis.pendingActivationCount} detail={tr('{{n}} firmate o in lavorazione', { n: kpis.inLavorazioneCount })} />
        <Stat to="/pratiche/contratti?status=KO" label={tr('Pratiche KO')} value={kpis.koCount} alert={kpis.koCount > 0 && 'red'} />
        <Stat to="/provvigioni/importi" label={tr('Provvigioni')} value={fmtEuro(kpis.commissionPaid)} detail={tr('{{v}} in maturazione', { v: fmtEuro(kpis.commissionExpected) })} />
        <Stat to="/provvigioni/importi" label={tr('Storni')} value={fmtEuro(kpis.commissionReversed)} alert={kpis.commissionReversed > 0 && 'red'}
          detail={kpis.lastReversal && tr('ultimo il {{date}}', { date: fmtDate(kpis.lastReversal) })} />
      </StatRow>

      <AffiliationTotals />

      {data.cte && data.cte.total > 0 && (
        <section className="space-y-2">
          <h2 className="text-sm font-semibold text-slate-900">{tr('CTE dei fornitori')}</h2>
          <StatRow>
            <Stat to="/offerte/modulistica" label={tr('Scadute')} value={data.cte.expired} alert={data.cte.expired > 0 && 'red'} />
            <Stat to="/offerte/modulistica" label={tr('In scadenza entro 30 giorni')} value={data.cte.expiring} alert={data.cte.expiring > 0 && 'amber'} />
            <Stat to="/offerte/modulistica" label={tr('Valide')} value={data.cte.valid} />
          </StatRow>
        </section>
      )}

      <div className={`${cardClass} overflow-hidden`}>
        <CardHeader title={tr('Volumi per fornitore')} actions={supRows.length > 0 && <ColumnPicker cols={supTable.cols} />} />
        <DataTable table={supTable} scroll={false} cards={false} caption={tr('Volumi per fornitore')} empty={<div className="px-4 py-4 text-center text-muted">{tr('Nessuna pratica presente.')}</div>} />
      </div>
    </div>
  );
}
