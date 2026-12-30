import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { RefreshCw } from 'lucide-react';
import { api, can } from '../api/client';
import { HubHeader } from '../components/layout/TabHub';
import { ColumnPicker } from '../components/ui/ColumnPicker';
import { Button, buttonClass, choiceClass, DataTable, TableExport, FilterBar, LoadError, Notice, useDataTable, useToast, type DataColumn, type FilterDef, InfoTip, cardClass } from '../components/ui';
import { useRememberedFilter } from '../context/PreferencesContext';
import { PortalEmptyHint } from '../components/suppliers/PortalEmptyHint';
import { statusLabel } from '../components/records/StatusBadge';

type PortalCol = 'cliente' | 'agenzia' | 'gestore' | 'offerta' | 'podPdr' | 'dataContratto' | 'stato' | 'esito' | 'provvigione' | 'agente';
import { useAuth } from '../context/AuthContext';
import { useAgentView } from '../context/AgentViewContext';
import { fmtDate, fmtDateTime, fmtEuro, usePortal } from '../context/PortalContext';
import { fmtDayOf } from '../lib/format';
import { ReversalNotice } from '../components/records/ReversalNotice';
import { tr } from '../i18n';
import { portalGroup } from '../../../shared/src/portal-rows';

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
  /** Quella da cui viene lo stato */
  agenzia: string | null;
  portale: string;
  /** Riga da controllare: la pratica che può essere la stessa sotto un altro codice. null se non c'è niente da decidere. */
  checkContractId: number | null;
  checkClientId: number | null;
  checkCode: string | null;
  checkDate: string | null;
  checkStatus: string | null;
  checkClient: string | null;
  checkAgent: string | null;
  /** Perché la riga non conta nei totali, per chi vede tutto: è dell'agente di prima, o ha un codice sostituito. null se conta. */
  notCounted: 'agente' | 'codice' | null;
  countedAgent: string | null;
}

/** Righe di un portale senza agenzia o senza nessun account collegato: non sono in elenco. */
interface NotSetUp { portal: string; agency: number; account: number; rows: number }
interface Listed { rows: Row[]; counts: Record<string, number>; agencies: Array<{ id: number; name: string }>; states: string[]; notSetUp: NotSetUp[] }
const NOTHING: Listed = { rows: [], counts: {}, agencies: [], states: [], notSetUp: [] };

const ALL_GROUP = { key: '', label: tr('Tutte') };
/** Gruppi degli stati, nell'ordine in cui si mostrano: solo quelli che hanno righe. */
const GROUPS = [
  { key: 'lavorazione', label: tr('In lavorazione') },
  { key: 'ko', label: 'KO' },
  { key: 'storno', label: tr('Storni') },
  { key: 'fatturare', label: tr('Da fatturare') },
  { key: 'pagato', label: tr('Pagate') }
];
/** Le KO contate in Oggi e nel menu, che aprono qui. */
const TO_HANDLE_GROUP = { key: 'gestire', label: tr('KO da gestire') };
const CHECK_GROUP = { key: 'controllo', label: tr('Da controllare') };
const LEFT_OUT_GROUP = { key: 'escluse', label: tr('Non contate') };

function statoTone(stato: string | null): string {
  const group = portalGroup(stato);
  if (group === 'ko') return 'bg-rose-100 text-rose-800';
  if (group === 'storno') return 'bg-amber-100 text-amber-800';
  if (group === 'pagato') return 'bg-emerald-100 text-emerald-800';
  if (group === 'fatturare') return 'bg-sky-100 text-brand';
  return 'bg-sky-100 text-brand';
}

/** Sotto il nome del cliente, così si vede con qualsiasi scelta di colonne: la pratica indicata e le due risposte. */
function CheckRow({ row, busy, onAnswer }: { row: Row; busy: boolean; onAnswer: (row: Row, same: boolean) => void }) {
  const about = [row.checkCode && tr('codice {{code}}', { code: row.checkCode }), row.checkDate && fmtDate(row.checkDate), row.checkStatus && statusLabel(row.checkStatus), row.checkAgent].filter(Boolean).join(' · ');
  return (
    <div className="mt-1.5 max-w-sm space-y-1.5 text-xs font-normal">
      <span className="inline-block px-2 py-0.5 rounded font-semibold bg-amber-100 text-amber-800">{tr('Da controllare')}</span>
      <div className="wrap-anywhere">
        {tr('Pratica già in archivio:')} <Link to={`/clienti/${row.checkClientId}/pratiche?pratica=${row.checkContractId}`} className="font-semibold text-brand tap-link hover:underline">{row.checkClient}</Link>
        {about && <span className="text-muted"> · {about}</span>}
      </div>
      <div className="flex flex-wrap gap-2">
        <Button size="xs" disabled={busy} onClick={() => onAnswer(row, true)}>{tr('È la stessa pratica')}</Button>
        <Button size="xs" disabled={busy} onClick={() => onAnswer(row, false)}>{tr('È un\'altra pratica')}</Button>
      </div>
    </div>
  );
}

/** Sotto il nome del cliente, come la riga da controllare: l'etichetta e il perché. */
function LeftOutRow({ row }: { row: Row }) {
  return (
    <div className="mt-1.5 max-w-sm text-xs font-normal wrap-anywhere">
      <span className="inline-block px-2 py-0.5 rounded font-semibold bg-slate-100 text-slate-700">{tr('Non contata')}</span>{' '}
      <span className="text-muted">
        {row.notCounted === 'codice' ? tr('Codice sostituito: conta la riga con quello nuovo.') : tr('Riga di un altro agente per la stessa pratica: conta quella di {{agent}}.', { agent: row.countedAgent ?? '—' })}
      </span>
    </div>
  );
}

/** Le righe che l'elenco lascia fuori: quante sono, che cosa manca al loro portale e dove si sistema. */
function NotSetUpNotice({ portals }: { portals: NotSetUp[] }) {
  const { user } = useAuth();
  const n = portals.reduce((sum, p) => sum + p.rows, 0);
  if (!n) return null;
  const names = (list: NotSetUp[]) => list.map((p) => p.portal).join(' · ');
  const [noAgency, noAccount] = [portals.filter((p) => !p.agency), portals.filter((p) => !p.account)];
  const link = 'font-semibold underline';
  return (
    <Notice tone="warning" role="status" title={n === 1 ? tr('1 riga non è in elenco: il suo portale è da completare') : tr('{{n}} righe non sono in elenco: il loro portale è da completare', { n })}>
      {noAgency.length > 0 && (
        <p className="mt-1">
          {tr('Senza agenzia: {{names}}.', { names: names(noAgency) })}{' '}
          {can(user, 'mandates.manage')
            ? <>{tr('Scegli il portale nei dati della sua agenzia.')} <Link to="/fornitori/agenzie" className={link}>{tr('Vai alle agenzie')}</Link></>
            : tr('Chiedi all\'amministrazione di abbinarlo a un\'agenzia.')}
        </p>
      )}
      {noAccount.length > 0 && <p className="mt-1">{tr('Senza un account collegato: {{names}}.', { names: names(noAccount) })} <Link to="/portali/accessi" className={link}>{tr('Vai agli accessi ai portali')}</Link></p>}
      <p className="mt-1">{tr('Le righe restano salvate e contano nelle provvigioni, ma non in Oggi e nei numeri del menu.')}</p>
    </Notice>
  );
}

export function PortalContractsPage() {
  const { user } = useAuth();
  const { portals, lastFinishedAt } = usePortal();
  const linked = portals.filter((p) => p.account);
  const [params, setParams] = useSearchParams();
  // Gruppo ricordato (lotto v10): un link con ?gruppo=… (es. da Oggi) vale solo per la visita
  const [group, setGroupSaved] = useRememberedFilter('portal.group', params.get('gruppo'));
  // Lo stato scelto può non esserci nel gruppo o nell'agenzia nuovi: si riparte da tutti
  const setGroup = (g: string) => { setGroupSaved(g); setState(''); if (params.get('gruppo')) setParams({}); };
  const [agency, setAgency] = useState('');
  const [state, setState] = useState('');
  const [q, setQ] = useState('');
  const [{ rows, counts, agencies, states, notSetUp }, setListed] = useState(NOTHING);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  const [answering, setAnswering] = useState(false);
  const toast = useToast();
  const { narrowed } = useAgentView();
  const showAgent = can(user, 'clients.all') && !narrowed;

  useEffect(() => {
    let stale = false;
    setLoading(true);
    const t = setTimeout(() => {
      const qs = new URLSearchParams();
      if (group) qs.set('group', group);
      if (agency) qs.set('agency', agency);
      if (state) qs.set('state', state);
      if (q.trim()) qs.set('q', q.trim());
      api<Listed>(`/api/portal/contracts?${qs}`)
        .then((r) => { if (!stale) { setListed(r); setError(''); } })
        .catch((e) => { if (!stale) setError((e as Error).message); })
        .finally(() => { if (!stale) { setLoading(false); setAnswering(false); } });
    }, 250);
    return () => { stale = true; clearTimeout(t); };
  }, [group, agency, state, q, lastFinishedAt, retry]);

  const answer = useCallback(async (row: Row, same: boolean) => {
    setAnswering(true);
    try {
      await api(`/api/portal/contracts/${row.id}/check`, { method: 'POST', body: JSON.stringify({ same, checkContractId: row.checkContractId }) });
      toast.success(same ? tr('Riga collegata: i prossimi aggiornamenti dal portale seguono questa pratica') : tr('La pratica nuova si crea al prossimo aggiornamento dal portale'));
    } catch (e) {
      toast.error((e as Error).message);
    }
    // Anche con un errore: la riga può essere già stata decisa altrove. I pulsanti tornano con l'elenco nuovo
    setRetry((n) => n + 1);
  }, [toast, setRetry]);

  const toCheck = counts.controllo ?? 0;
  // Finita l'ultima riga, il gruppo resta visibile finché è quello scelto
  const groups = [ALL_GROUP, ...[...GROUPS, TO_HANDLE_GROUP, CHECK_GROUP, LEFT_OUT_GROUP].filter((g) => (counts[g.key] ?? 0) > 0 || group === g.key)];
  const filters: FilterDef[] = [
    ...(agencies.length > 0 || agency ? [{ key: 'agency', label: tr('Agenzia'), value: agency, onChange: (v: string) => { setAgency(v); setState(''); }, allLabel: tr('Tutte le agenzie'), options: agencies.map((a) => ({ value: String(a.id), label: a.name })) }] : []),
    ...(states.length > 0 || state ? [{ key: 'state', label: tr('Stato'), value: state, onChange: setState, allLabel: tr('Tutti gli stati'), options: states.map((s) => ({ value: s, label: s })) }] : [])
  ];
  const countFor = (k: string) => (k === '' ? counts.totale : counts[k]) ?? 0;

  // Tabella unica (lotto v13): chiave 'portal-contracts' mantenuta per colonne e ordinamento salvati
  const columns = useMemo<DataColumn<Row, PortalCol>[]>(() => [
    {
      key: 'cliente', label: tr('Cliente'), required: true, primary: true, sortValue: (r) => r.cliente || '',
      render: (r) => (
        <>
          {r.clientId ? <Link to={`/clienti/${r.clientId}`} className="font-semibold text-brand tap-link hover:underline">{r.cliente}</Link> : <span className="font-semibold">{r.cliente}</span>}
          <div className="text-xs text-muted">{[r.contractCode, r.cfPiva].filter(Boolean).join(' · ')}</div>
          {r.checkContractId != null && <CheckRow row={r} busy={answering} onAnswer={answer} />}
          {r.notCounted && <LeftOutRow row={r} />}
        </>
      )
    },
    { key: 'gestore', label: tr('Fornitore / tipo'), sortValue: (r) => r.gestore || '', render: (r) => <>{r.gestore}<div className="text-xs text-muted">{[r.profilo, r.tipologia].filter(Boolean).join(' · ')}</div></> },
    { key: 'agenzia', label: tr('Agenzia'), required: true, className: 'text-slate-600', sortValue: (r) => r.agenzia || '', render: (r) => r.agenzia || '—' },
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
  ], [showAgent, answering, answer]);
  const table = useDataTable({ rows, columns, rowKey: (r) => r.id, persistKey: 'portal-contracts', defaultSort: { key: 'dataContratto', dir: 'desc' } });

  return (
    <div className="space-y-3">
      <HubHeader
        actions={<Link to="/pratiche/aggiorna-da-file?da=portale" className={buttonClass('secondary')}><RefreshCw className="w-3.5 h-3.5" aria-hidden="true" /> {tr('Aggiorna da file')}</Link>}
      />
      <div className="flex flex-wrap items-center gap-2">
        {groups.map((g) => (
          <button
            key={g.key}
            onClick={() => setGroup(g.key)}
            className={choiceClass(group === g.key)}
            aria-pressed={group === g.key}
          >
            {g.label} <span className="ml-1 font-normal tabular-nums">{countFor(g.key)}</span>
          </button>
        ))}
      </div>
      <FilterBar
        search={{ value: q, onChange: setQ, placeholder: tr('Cliente, POD/PDR, codice, CF…'), label: tr('Cerca pratiche') }}
        filters={filters}
        resultCount={rows.length}
        onReset={() => { setQ(''); setAgency(''); setState(''); }}
      >
        <ColumnPicker cols={table.cols} /><TableExport table={table} name={tr('Pratiche dal portale')} />
      </FilterBar>
      {linked.length > 0 && (
        <div className="text-xs text-muted flex items-center gap-1">
          {tr('Ultimo aggiornamento:')} {linked.map((p) => (linked.length > 1 ? `${p.name} ${fmtDateTime(p.account!.lastSyncAt)}` : fmtDateTime(p.account!.lastSyncAt))).join(' · ')}
          <InfoTip about={tr('Pratiche dal portale')}>{tr('Lo stato è quello del portale. Le righe di sola domiciliazione (Pay) sono nascoste.')}{(counts.escluse ?? 0) > 0 && ` ${tr('Una pratica conta una volta: le righe «Non contate» sono in elenco, ma non nei numeri dei gruppi.')}`}</InfoTip>
        </div>
      )}

      {group === 'gestire' && <p className="text-xs text-muted">{tr('Le stesse di Oggi: KO e storni senza pratica, con contratto degli ultimi 120 giorni o cambiati negli ultimi 7. Gli altri sono in «KO» e «Storni».')}</p>}
      {!['storno', 'gestire'].includes(group) && <ReversalNotice onOpen={() => setGroup('storno')} />}

      {!error && <NotSetUpNotice portals={notSetUp} />}

      {toCheck > 0 && !error && (
        <Notice tone="warning" role="status" title={toCheck === 1 ? tr('1 riga da controllare') : tr('{{n}} righe da controllare', { n: toCheck })}>
          <p className="mt-1">{tr('Sulla stessa fornitura c\'è già una pratica con il codice di un altro agente: può essere la stessa dopo un cambio di agente. Finché non rispondi non nasce una pratica nuova e il suo importo non si conta due volte.')}</p>
        </Notice>
      )}

      {error ? <LoadError message={error} onRetry={() => setRetry(retry + 1)} /> : <div className={`${cardClass} overflow-hidden`}>
        <DataTable
          table={table}
          loading={loading && rows.length === 0}
          caption={tr('Stato delle pratiche sul portale')}
          empty={group || agency || state || q.trim() || (counts.totale ?? 0) > 0 ? (
            <p className="px-3 py-6 text-center text-muted">{tr('Nessuna pratica con questa ricerca o in questo gruppo.')}</p>
          ) : notSetUp.length > 0 ? (
            <p className="px-3 py-6 text-center text-muted">{tr('Nessuna pratica da mostrare finché il portale non è completo.')}</p>
          ) : (
            <PortalEmptyHint what={tr('le pratiche')} manual={<>{tr('Le pratiche inserite a mano sono in')} <Link to="/pratiche" className="font-semibold text-brand underline">{tr('Pratiche → Elenco')}</Link>.</>} />
          )}
        />
      </div>}
    </div>
  );
}
