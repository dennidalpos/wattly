import { useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api, can } from '../api/client';
import { OriginTag } from '../context/ScopeContext';
import { ColumnPicker } from '../components/ui/ColumnPicker';
import { choiceClass, DataTable, LoadError, SearchInput, useDataTable, type DataColumn, InfoTip, cardClass } from '../components/ui';
import { useRememberedFilter } from '../context/PreferencesContext';
import { PortalEmptyHint } from '../components/suppliers/PortalEmptyHint';

type PortalCol = 'cliente' | 'gestore' | 'offerta' | 'podPdr' | 'dataContratto' | 'stato' | 'esito' | 'provvigione' | 'agente';
import { useAuth } from '../context/AuthContext';
import { fmtDate, fmtDateTime, fmtEuro, usePortal } from '../context/PortalContext';
import { fmtDayOf } from '../lib/format';
import { tr } from '../i18n';
import { portalGroup } from '../../../shared/src/portal-rows';

interface Row {
  origin: string;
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
  { key: 'storno', label: tr('Storni') },
  { key: 'fatturare', label: tr('Da fatturare') },
  { key: 'pagato', label: tr('Pagate') }
];

export function statoTone(stato: string | null): string {
  const group = portalGroup(stato);
  if (group === 'ko') return 'bg-rose-100 text-rose-800';
  if (group === 'storno') return 'bg-amber-100 text-amber-800';
  if (group === 'pagato') return 'bg-emerald-100 text-emerald-800';
  if (group === 'fatturare') return 'bg-sky-100 text-brand';
  return 'bg-sky-100 text-brand';
}

export function PortalContractsPage() {
  const { user } = useAuth();
  const { readable, lastFinishedAt } = usePortal();
  const linked = readable.filter((p) => p.account);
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
    let stale = false;
    setLoading(true);
    const t = setTimeout(() => {
      const qs = new URLSearchParams();
      if (group) qs.set('group', group);
      if (q.trim()) qs.set('q', q.trim());
      api<{ rows: Row[]; counts: Record<string, number> }>(`/api/portal/contracts?${qs}`)
        .then((r) => { if (!stale) { setRows(r.rows); setCounts(r.counts || {}); setError(''); } })
        .catch((e) => { if (!stale) setError((e as Error).message); })
        .finally(() => { if (!stale) setLoading(false); });
    }, 250);
    return () => { stale = true; clearTimeout(t); };
  }, [group, q, lastFinishedAt, retry]);

  const countFor = (k: string) => (k === '' ? counts.totale : counts[k]) ?? 0;

  // Tabella unica (lotto v13): chiave 'portal-contracts' mantenuta per colonne e ordinamento salvati
  const columns = useMemo<DataColumn<Row, PortalCol>[]>(() => [
    {
      key: 'cliente', label: tr('Cliente'), required: true, primary: true, sortValue: (r) => r.cliente || '',
      render: (r) => (
        <>
          {r.clientId ? <Link to={`/clienti/${r.clientId}`} className="font-semibold text-brand tap-link hover:underline">{r.cliente}</Link> : <span className="font-semibold">{r.cliente}</span>}
          <div className="text-xs text-muted">{[r.contractCode, r.cfPiva].filter(Boolean).join(' · ')}</div>
        </>
      )
    },
    { key: 'gestore', label: tr('Fornitore / tipo'), sortValue: (r) => r.gestore || '', render: (r) => <>{r.gestore}<div className="text-xs text-muted">{[r.profilo, r.tipologia].filter(Boolean).join(' · ')}</div><OriginTag origin={r.origin} /></> },
    { key: 'offerta', label: tr('Offerta'), defaultVisible: false, className: 'max-w-[220px] truncate', sortValue: (r) => r.offerta || '', render: (r) => <span title={r.offerta || ''}>{r.offerta || '—'}</span> },
    { key: 'podPdr', label: tr('POD/PDR'), className: 'font-mono', sortValue: (r) => r.podPdr || '', render: (r) => r.podPdr || '—' },
    { key: 'dataContratto', label: tr('Data contratto'), className: 'whitespace-nowrap', sortValue: (r) => r.dataContratto || '', render: (r) => fmtDate(r.dataContratto) },
    {
      key: 'stato', label: tr('Stato'), sortValue: (r) => r.stato || '',
      render: (r) => (
        <>
          <span className={`inline-block px-2 py-0.5 rounded text-xs font-semibold ${statoTone(r.stato)}`}>{r.stato || '—'}</span>
          {r.statoPrecedente && <div className="text-xs text-muted mt-0.5">{tr('prima: {{statoPrecedente}} · {{v}}', { statoPrecedente: r.statoPrecedente, v: fmtDayOf(r.statoCambiatoIl) })}</div>}
        </>
      )
    },
    { key: 'esito', label: tr('Esito / note'), className: 'max-w-[260px] text-slate-600', sortValue: (r) => [r.esitoPartner, r.note].filter(Boolean).join(' '), render: (r) => [r.esitoPartner, r.note].filter(Boolean).join(' · ') || '—' },
    {
      key: 'provvigione', label: tr('Provvigione'), align: 'right', className: 'whitespace-nowrap', sortValue: (r) => r.provvigione ?? -1,
      render: (r) => <>{fmtEuro(r.provvigione)}{r.dataPagamento && <div className="text-xs text-muted">{tr('pagata {{dataPagamento}}', { dataPagamento: fmtDate(r.dataPagamento) })}</div>}</>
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
            className={choiceClass(group === g.key)}
            aria-pressed={group === g.key}
          >
            {g.label} <span className="ml-1 font-normal tabular-nums">{countFor(g.key)}</span>
          </button>
        ))}
        <SearchInput className="ml-auto" label={tr('Cerca pratiche')} value={q} onChange={(e) => setQ(e.target.value)} placeholder={tr('Cliente, POD/PDR, codice, CF…')} />
        <ColumnPicker cols={table.cols} />
      </div>
      {linked.length > 0 && (
        <div className="text-xs text-muted flex items-center gap-1">
          {tr('Ultimo aggiornamento:')} {linked.map((p) => (linked.length > 1 ? `${p.name} ${fmtDateTime(p.account!.lastSyncAt)}` : fmtDateTime(p.account!.lastSyncAt))).join(' · ')}
          <InfoTip about={tr('Stato sul portale')}>{tr('Lo stato è quello del portale. Le righe di sola domiciliazione (Pay) sono nascoste.')}</InfoTip>
        </div>
      )}

      {error ? <LoadError message={error} onRetry={() => setRetry(retry + 1)} /> : <div className={`${cardClass} overflow-hidden`}>
        <DataTable
          table={table}
          loading={loading && rows.length === 0}
          caption={tr('Stato delle pratiche sul portale')}
          empty={group || q.trim() || (counts.totale ?? 0) > 0 ? (
            <p className="px-3 py-6 text-center text-muted">{tr('Nessuna pratica con questa ricerca o in questo gruppo.')}</p>
          ) : (
            <PortalEmptyHint what={tr('le pratiche')} manual={<>{tr('Le pratiche inserite a mano sono in')} <Link to="/pratiche/contratti" className="font-semibold text-brand underline">{tr('Contratti')}</Link>.</>} />
          )}
        />
      </div>}
    </div>
  );
}
