import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { ChevronDown } from 'lucide-react';
import { ISSUE_KINDS, issueKind, type IssueKind, type IssueLevel } from '@shared/issues';
import { api, can, DATA_CHANGED_EVENT } from '../../api/client';
import { MapButton } from '../../components/address/AddressMap';
import { IssueKindTag, issueKindLabel } from '../../components/records/IssueKindTag';
import { useAuth } from '../../context/AuthContext';
import { useAgentView } from '../../context/AgentViewContext';
import { useRememberedFilter } from '../../context/PreferencesContext';
import { useFromHere } from '../../context/NavigationTrailContext';
import { Button, cardClass, Checkbox, DataTable, EmptyState, FilterBar, LoadError, PageSkeleton, useDataTable, useToast, type DataColumn, type FilterDef } from '../../components/ui';
import { countClients } from '../../lib/format';
import { runEach } from '../../lib/bulk';
import { acceptIssue, byKind, issueDetail, issueLabel, issueTo, type IssueGroup } from '../../lib/issues';
import { HubHeader } from '../../components/layout/TabHub';
import { tr } from '../../i18n';

const LEVELS: Array<{ key: IssueLevel; title: string; hint: string; tone: string }> = [
  { key: 'correggere', title: tr('Da correggere'), hint: tr('Codici sbagliati, possibili doppioni, contratti scaduti da rinnovare o chiudere.'), tone: 'bg-rose-100 text-rose-800' },
  { key: 'completare', title: tr('Da completare'), hint: tr('Ciò che serve per seguire il cliente: contatti, indirizzi, POD/PDR, mandato, privacy firmata.'), tone: 'bg-amber-100 text-amber-900' },
  { key: 'facoltativi', title: tr('Facoltativi'), hint: tr('Utili ma non indispensabili: numero e copia del documento, contratto firmato, IBAN, consumo, data firma.'), tone: 'bg-slate-100 text-slate-700' }
];

/** Altra scheda con lo stesso codice. */
export function OtherClient({ g }: { g: IssueGroup }) {
  const fromHere = useFromHere();
  if (!g.other) return null;
  return <div className="text-muted">{g.other.id ? <Link to={`/clienti/${g.other.id}`} state={fromHere()} className="tap-link text-brand underline">{g.other.name}</Link> : tr('Scheda di un altro agente')}</div>;
}

/** Cliente con tutto ciò che c'è da sistemare in un livello. */
interface ClientIssueRow { clientId: number; clientName: string; agentName: string | null; issues: IssueGroup[] }

function byClient(issues: IssueGroup[]): ClientIssueRow[] {
  const rows = new Map<number, ClientIssueRow>();
  for (const g of issues) {
    const row = rows.get(g.clientId);
    if (row) row.issues.push(g);
    else rows.set(g.clientId, { clientId: g.clientId, clientName: g.clientName, agentName: g.agentName, issues: [g] });
  }
  for (const row of rows.values()) row.issues.sort(byKind);
  return [...rows.values()];
}

/** Un problema: porta alla linguetta dove si sistema, con il dettaglio e il pulsante per accettarlo. */
function IssueLine({ g, repeated, onAccept }: { g: IssueGroup; repeated: boolean; onAccept: (g: IssueGroup) => Promise<void> }) {
  const fromHere = useFromHere();
  const detail = issueDetail(g);
  const action = g.accepted ? tr('Rimetti in elenco') : tr('Ignora avviso');
  return (
    <li className="flex items-start justify-between gap-3">
      <div className="flex min-w-0 flex-1 flex-col gap-x-3 gap-y-0.5 xl:flex-row">
        <IssueKindTag kind={issueKind(g.code)} repeated={repeated} className="xl:w-40" />
        <div className="min-w-0 break-words">
          <Link to={issueTo(g)} state={fromHere()} className="inline-block max-md:py-1 md:tap-link text-slate-900 hover:underline">{issueLabel(g.code)}</Link>
          {g.refs.length > 1 && g.area !== 'cliente' && <span className="text-muted"> × {g.refs.length}</span>}
          {detail && <span className="text-muted"> {detail}</span>}
          {g.addresses?.map((a) => <MapButton key={a} address={a} />)}
          <OtherClient g={g} />
        </div>
      </div>
      <Button variant="link" className="shrink-0 max-md:p-2" aria-label={`${action}: ${issueLabel(g.code)}, ${g.clientName}`} onClick={() => void onAccept(g)}>{action}</Button>
    </li>
  );
}

function LevelSection({ level, issues, wide, onAccept }: { level: (typeof LEVELS)[number]; issues: IssueGroup[]; wide: boolean; onAccept: (g: IssueGroup) => Promise<void> }) {
  const fromHere = useFromHere();
  const [open, setOpen] = useState(level.key !== 'facoltativi');
  const rows = useMemo(() => byClient(issues), [issues]);
  const columns = useMemo<DataColumn<ClientIssueRow, 'client' | 'issue' | 'agent'>[]>(() => [
    { key: 'client', label: tr('Cliente'), required: true, primary: true, className: 'md:w-64', sortValue: (r) => r.clientName, render: (r) => <Link to={`/clienti/${r.clientId}`} state={fromHere()} className="inline-block max-md:py-1 md:tap-link font-semibold text-brand-strong hover:underline">{r.clientName}</Link> },
    { key: 'issue', card: 'line', label: tr('Cosa sistemare'), sortValue: (r) => issueLabel(r.issues[0].code), render: (r) => <ul className="max-w-2xl space-y-1.5">{r.issues.map((g, i) => <IssueLine key={`${g.code}-${g.accepted}`} g={g} repeated={i > 0 && issueKind(r.issues[i - 1].code) === issueKind(g.code)} onAccept={onAccept} />)}</ul> },
    ...(wide ? [{ key: 'agent' as const, card: 'inline' as const, label: tr('Agente'), className: 'md:w-48 text-slate-600', sortValue: (r: ClientIssueRow) => r.agentName || '', render: (r: ClientIssueRow) => r.agentName || '—' }] : [])
  ], [wide, onAccept, fromHere]);
  const table = useDataTable({ rows, columns, rowKey: (r) => r.clientId, sortPersistKey: `issues.${level.key}`, defaultSort: { key: 'client' } });
  const toast = useToast();
  /** «Va bene così» (o «Rimetti in elenco») per tutti i problemi dei clienti scelti. */
  const acceptMany = async (chosen: ClientIssueRow[], clear: () => void) => {
    const groups = chosen.flatMap((r) => r.issues);
    const r = await runEach(groups, (g) => acceptIssue(g, !g.accepted), (g) => `${g.clientName}: ${issueLabel(g.code)}`);
    if (r.ok) toast.success(r.ok === 1 ? tr('1 voce aggiornata.') : tr('{{n}} voci aggiornate.', { n: r.ok }));
    if (r.failed.length) toast.error(tr('Non aggiornate: {{list}}', { list: r.failed.map((f) => `${f.name} (${f.message})`).join('; ') }));
    clear();
  };
  const id = `sanare-${level.key}`;
  return (
    <section className={`${cardClass} overflow-clip`}>
      <h2>
        <button type="button" aria-expanded={open} aria-controls={open ? id : undefined} onClick={() => setOpen(!open)} className="w-full flex items-center gap-3 px-4 py-3 text-left cursor-pointer hover:bg-slate-50 focus-ring-inset">
          <ChevronDown className={`w-4 h-4 shrink-0 text-muted transition-transform ${open ? '' : '-rotate-90'}`} aria-hidden="true" />
          <span className="flex-1 min-w-0">
            <span className="block text-sm font-semibold text-slate-900">{level.title}</span>
            <span className="block text-xs text-muted">{level.hint}</span>
          </span>
          {rows.length > 0 && <span className="shrink-0 text-xs text-muted tabular-nums">{countClients(rows.length)}</span>}
          <span className={`rounded px-2 py-0.5 text-xs font-semibold tabular-nums ${issues.length ? level.tone : 'bg-emerald-100 text-emerald-800'}`}>{issues.length}</span>
        </button>
      </h2>
      {open && (
        <div id={id} className="border-t border-line">
          <DataTable
            table={table}
            caption={level.title}
            bulkActions={(chosen, clear) => (
              <Button size="sm" onClick={() => void acceptMany(chosen, clear)}>{chosen.every((r) => r.issues.every((g) => g.accepted)) ? tr('Rimetti in elenco') : tr('Ignora avviso')}</Button>
            )}
            empty={<EmptyState title={tr('Niente da sistemare qui')} />}
          />
        </div>
      )}
    </section>
  );
}

/** Clienti → Da completare: tutto ciò che è sbagliato o manca nelle schede, in tre livelli. */
export function IssuesPage() {
  const { user } = useAuth();
  const toast = useToast();
  const [issues, setIssues] = useState<IssueGroup[] | null>(null);
  const [error, setError] = useState('');
  const [q, setQ] = useState('');
  const [kind, setKind] = useRememberedFilter('issues.kind');
  const [code, setCode] = useRememberedFilter('issues.code');
  const { narrowed } = useAgentView();
  const [savedAgent, setAgent] = useRememberedFilter('issues.agent');
  const agent = narrowed ? '' : savedAgent;
  const [showAccepted, setShowAccepted] = useState(false);
  const all = can(user, 'clients.all') && !narrowed;

  /** Ultima lettura chiesta: le risposte più vecchie si scartano. */
  const seq = useRef(0);
  const shown = useRef(false);
  const dropAnswers = () => { seq.current++; };
  const load = async () => {
    const mine = ++seq.current;
    try {
      const r = await api<{ issues: IssueGroup[] }>('/api/issues');
      if (mine !== seq.current) return;
      shown.current = true;
      setIssues(r.issues);
      setError('');
    } catch (e) {
      if (mine !== seq.current) return;
      // Con l'elenco già in vista un aggiornamento non riuscito non lo toglie
      if (shown.current) toast.error(tr('Elenco non aggiornato: {{message}}', { message: (e as Error).message }));
      else setError((e as Error).message);
    }
  };
  useEffect(() => {
    void load();
    // Un punto corretto dalla finestra della mappa toglie subito la sua riga
    const again = () => void load();
    window.addEventListener(DATA_CHANGED_EVENT, again);
    return () => { dropAnswers(); window.removeEventListener(DATA_CHANGED_EVENT, again); };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps -- load usa solo riferimenti e avvisi

  const rows = useMemo(() => {
    const n = q.trim().toLowerCase();
    return (issues ?? []).filter((g) => g.accepted === showAccepted && (!kind || issueKind(g.code) === kind) && (!code || g.code === code) && (!agent || g.agentName === agent)
      && (!n || [g.clientName, issueLabel(g.code), issueKindLabel(issueKind(g.code)), ...g.details].some((v) => v.toLowerCase().includes(n))));
  }, [issues, q, kind, code, agent, showAccepted]);

  const accept = useCallback(async (g: IssueGroup) => {
    try {
      await acceptIssue(g, !g.accepted);
      toast.success(g.accepted ? tr('Rimesso tra le cose da sistemare.') : tr('Avviso ignorato.'));
    } catch (e) { toast.error((e as Error).message); }
  }, [toast]);

  if (error) return <LoadError message={error} onRetry={() => void load()} />;
  if (!issues) return <PageSkeleton />;
  const acceptedCount = issues.filter((g) => g.accepted).length;
  const options = (values: string[], label: (v: string) => string) => [...new Set(values)].map((value) => ({ value, label: label(value) })).sort((a, b) => a.label.localeCompare(b.label, 'it'));
  const kinds = new Set(issues.map((g) => issueKind(g.code)));
  const filters: FilterDef[] = [
    { key: 'kind', label: tr('Tipo'), value: kind, onChange: setKind, allLabel: tr('Tutti i tipi'), primary: true, options: ISSUE_KINDS.filter((k: IssueKind) => kinds.has(k) || k === kind).map((k) => ({ value: k, label: issueKindLabel(k) })) },
    { key: 'code', label: tr('Cosa sistemare'), value: code, onChange: setCode, allLabel: tr('Tutto'), primary: true, options: options(issues.map((g) => g.code), (v) => issueLabel(v as IssueGroup['code'])) },
    ...(all || agent ? [{ key: 'agent', label: tr('Agente'), value: agent, onChange: setAgent, allLabel: tr('Tutti gli agenti'), options: options(issues.map((g) => g.agentName || '').filter(Boolean), (v) => v) }] : [])
  ];
  return (
    <div className="space-y-4">
      <HubHeader info={tr('Una riga per cliente, con tutto ciò che c\'è da sistemare. «Ignora avviso» nasconde la voce finché il dato non cambia.')} />
      <FilterBar compact search={{ value: q, onChange: setQ, placeholder: tr('Cerca cliente o problema...'), label: tr('Cerca tra le cose da sistemare') }} filters={filters} resultCount={rows.length} onReset={() => { setQ(''); setKind(''); setCode(''); setAgent(''); }}>
        {(acceptedCount > 0 || showAccepted) && <Checkbox checked={showAccepted} onChange={(e) => setShowAccepted(e.target.checked)}>{tr('Mostra avvisi ignorati ({{n}})', { n: acceptedCount })}</Checkbox>}
      </FilterBar>
      {LEVELS.map((l) => <LevelSection key={l.key} level={l} wide={all} issues={rows.filter((g) => g.level === l.key)} onAccept={accept} />)}
    </div>
  );
}
