import React, { useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Search } from 'lucide-react';
import { api, can } from '../api/client';
import { ColumnPicker } from '../components/ColumnPicker';
import { DataTable, LoadError, useDataTable, type DataColumn } from '../components/ui';
import { useRememberedFilter } from '../context/PreferencesContext';
import { PortalEmptyHint } from '../components/PortalEmptyHint';

type PortalCol = 'cliente' | 'gestore' | 'offerta' | 'podPdr' | 'dataContratto' | 'stato' | 'esito' | 'provvigione' | 'agente';
import { useAuth } from '../context/AuthContext';
import { fmtDate, fmtDateTime, fmtEuro, usePortal } from '../context/PortalContext';
import { tr } from '../i18n';

interface Row {
  id: number;
  contractCode: string | null;
  dataContratto: string | null;
  cliente: string | null;
  cfPiva: string | null;
  gestore: string | null;
  profilo: string | null;
  tipologia: string | null;
  offerta: string | null;
  podPdr: string | null;
  stato: string | null;
  statoPrecedente: string | null;
  statoCambiatoIl: string | null;
  esitoPartner: string | null;
  note: string | null;
  provvigione: number | null;
  dataPagamento: string | null;
  clientId: number | null;
  agente: string;
  portale: string;
}

const GROUPS = [
  { key: '', label: tr('Tutte') },
  { key: 'lavorazione', label: tr('In lavorazione') },
  { key: 'ko', label: 'KO' },
  { key: 'fatturare', label: tr('Da fatturare') },
  { key: 'pagato', label: tr('Pagate') }
];

export function statoTone(stato: string | null): string {
  const s = (stato || '').toLowerCase();
  if (s.startsWith('ko')) return 'bg-red-100 text-red-800';
  if (s.includes('pagat')) return 'bg-emerald-100 text-emerald-800';
  if (s.includes('fattur')) return 'bg-violet-100 text-violet-800';
  return 'bg-sky-100 text-sky-800';
}

export function PortalContractsPage() {
  const { user } = useAuth();
  const { primary, lastFinishedAt } = usePortal();
  const [params, setParams] = useSearchParams();
  // Gruppo ricordato (lotto v10): un link con ?gruppo=… (es. da Oggi) vale solo per la visita
  const [group, setGroupSaved] = useRememberedFilter('portal.group', params.get('gruppo'));
  const setGroup = (g: string) => { setGroupSaved(g); if (params.get('gruppo')) setParams({}); };
  const [q, setQ] = useState('');
  const [rows, setRows] = useState<Row[]>([]);
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  const showAgent = can(user, 'clients.all');

  useEffect(() => {
    setLoading(true);
    const t = setTimeout(() => {
      const qs = new URLSearchParams();
      if (group) qs.set('group', group);
      if (q.trim()) qs.set('q', q.trim());
      api<{ rows: Row[]; counts: Record<string, number> }>(`/api/portal/contracts?${qs}`)
        .then((r) => { setRows(r.rows); setCounts(r.counts || {}); setError(''); })
        .catch((e) => setError((e as Error).message))
        .finally(() => setLoading(false));
    }, 250);
    return () => clearTimeout(t);
  }, [group, q, lastFinishedAt, retry]);

  const countFor = (k: string) => (k === '' ? counts.totale : counts[k]) ?? 0;

  // Tabella unica (lotto v13): chiave 'portal-contracts' mantenuta per colonne e ordinamento salvati
  const columns = useMemo<DataColumn<Row, PortalCol>[]>(() => [
    {
      key: 'cliente', label: tr('Cliente'), required: true, primary: true, sortValue: (r) => r.cliente || '',
      render: (r) => (
        <>
          {r.clientId ? <Link to={`/clienti/${r.clientId}`} className="font-bold text-sky-800 hover:underline">{r.cliente}</Link> : <span className="font-bold">{r.cliente}</span>}
          <div className="text-xs text-slate-500">{r.contractCode || ''}{r.cfPiva ? ` · ${r.cfPiva}` : ''}</div>
        </>
      )
    },
    { key: 'gestore', label: tr('Mandante / tipo'), sortValue: (r) => r.gestore || '', render: (r) => <>{r.gestore}<div className="text-xs text-slate-500">{[r.profilo, r.tipologia].filter(Boolean).join(' · ')}</div></> },
    { key: 'offerta', label: tr('Offerta'), defaultVisible: false, className: 'max-w-[220px] truncate', sortValue: (r) => r.offerta || '', render: (r) => <span title={r.offerta || ''}>{r.offerta || '—'}</span> },
    { key: 'podPdr', label: tr('POD/PDR'), className: 'font-mono', sortValue: (r) => r.podPdr || '', render: (r) => r.podPdr || '—' },
    { key: 'dataContratto', label: tr('Data contratto'), className: 'whitespace-nowrap', sortValue: (r) => r.dataContratto || '', render: (r) => fmtDate(r.dataContratto) },
    {
      key: 'stato', label: tr('Stato'), sortValue: (r) => r.stato || '',
      render: (r) => (
        <>
          <span className={`inline-block px-2 py-0.5 rounded-full text-xs font-bold ${statoTone(r.stato)}`}>{r.stato || '—'}</span>
          {r.statoPrecedente && <div className="text-xs text-slate-500 mt-0.5">{tr('prima: {{statoPrecedente}} · {{v}}', { statoPrecedente: r.statoPrecedente, v: fmtDate(r.statoCambiatoIl?.slice(0, 10)) })}</div>}
        </>
      )
    },
    { key: 'esito', label: tr('Esito / note'), className: 'max-w-[260px] text-slate-600', sortValue: (r) => [r.esitoPartner, r.note].filter(Boolean).join(' '), render: (r) => [r.esitoPartner, r.note].filter(Boolean).join(' · ') || '—' },
    {
      key: 'provvigione', label: tr('Provvigione'), align: 'right', className: 'whitespace-nowrap', sortValue: (r) => r.provvigione ?? -1,
      render: (r) => <>{fmtEuro(r.provvigione)}{r.dataPagamento && <div className="text-xs text-slate-500">{tr('pagata {{dataPagamento}}', { dataPagamento: fmtDate(r.dataPagamento) })}</div>}</>
    },
    { key: 'agente', label: tr('Agente'), defaultVisible: showAgent, className: 'text-slate-600', sortValue: (r) => r.agente || '', render: (r) => r.agente }
  ], [showAgent]);
  const table = useDataTable({ rows, columns, rowKey: (r) => r.id, persistKey: 'portal-contracts', defaultSort: { key: 'dataContratto', dir: 'desc' } });

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        {GROUPS.map((g) => (
          <button
            key={g.key}
            onClick={() => setGroup(g.key)}
            className={`px-3 py-1.5 rounded-full text-xs font-bold cursor-pointer border ${group === g.key ? 'bg-sky-800 border-sky-800 text-white' : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-50'}`}
          >
            {g.label} <span className="opacity-70">{countFor(g.key)}</span>
          </button>
        ))}
        <div className="relative ml-auto">
          <Search className="w-3.5 h-3.5 text-slate-500 absolute left-2.5 top-1/2 -translate-y-1/2" />
          <input aria-label={tr('Cerca pratiche')} value={q} onChange={(e) => setQ(e.target.value)} placeholder={tr('Cliente, POD/PDR, codice, CF…')} className="pl-8 pr-3 py-1.5 border border-slate-300 rounded-lg text-xs w-64" />
        </div>
        <ColumnPicker cols={table.cols} />
      </div>
      {primary?.account && (
        <p className="text-xs text-slate-500">
          {tr('Stato delle pratiche come risulta sul portale {{name}} (ultimo aggiornamento: {{lastSyncAt}}). Le righe di sola domiciliazione (Pay) sono nascoste.', { name: primary.name, lastSyncAt: fmtDateTime(primary.account.lastSyncAt) })}
        </p>
      )}

      {error ? <LoadError message={error} onRetry={() => setRetry(retry + 1)} /> : <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <DataTable
          table={table}
          loading={loading && rows.length === 0}
          uppercaseHeaders={false}
          caption={tr('Stato delle pratiche sul portale')}
          empty={group || q.trim() || (counts.totale ?? 0) > 0 ? (
            <p className="px-3 py-6 text-center text-slate-500">{tr('Nessuna pratica con questa ricerca o in questo gruppo.')}</p>
          ) : (
            <PortalEmptyHint what={tr('le pratiche')} manual={<>{tr('Le pratiche inserite a mano sono in')} <Link to="/pratiche/scadenze" className="font-bold text-sky-800 underline">{tr('Scadenzario e contratti')}</Link>.</>} />
          )}
        />
      </div>}
    </div>
  );
}
