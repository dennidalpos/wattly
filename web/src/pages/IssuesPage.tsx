import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { ChevronDown } from 'lucide-react';
import type { IssueLevel } from '@shared/issues';
import { api, can, DATA_CHANGED_EVENT } from '../api/client';
import { MapButton } from '../components/AddressMap';
import { useAuth } from '../context/AuthContext';
import { useRememberedFilter } from '../context/PreferencesContext';
import { Button, cardClass, Checkbox, DataTable, EmptyState, FilterBar, LoadError, PageHeader, PageSkeleton, useDataTable, useToast, type DataColumn, type FilterDef } from '../components/ui';
import { acceptIssue, issueDetail, issueLabel, issueTo, type IssueGroup } from '../lib/issues';
import { tr } from '../i18n';

const LEVELS: Array<{ key: IssueLevel; title: string; hint: string; tone: string }> = [
  { key: 'correggere', title: tr('Da correggere'), hint: tr('Codici sbagliati, possibili doppioni, contratti scaduti da rinnovare o chiudere.'), tone: 'bg-rose-100 text-rose-800' },
  { key: 'completare', title: tr('Da completare'), hint: tr('Dati che servono per seguire il cliente: contatti, indirizzi, POD/PDR, mandato.'), tone: 'bg-amber-100 text-amber-900' },
  { key: 'facoltativi', title: tr('Facoltativi'), hint: tr('Utili ma non indispensabili: documento, IBAN, consumo, data firma.'), tone: 'bg-slate-100 text-slate-700' }
];

const columns: DataColumn<IssueGroup, 'client' | 'issue' | 'detail' | 'agent'>[] = [
  { key: 'client', label: tr('Cliente'), required: true, primary: true, sortValue: (g) => g.clientName, render: (g) => <Link to={issueTo(g)} className="inline-block max-md:py-1 font-semibold text-brand-strong hover:underline">{g.clientName}</Link> },
  { key: 'issue', label: tr('Cosa sistemare'), sortValue: (g) => issueLabel(g.code), render: (g) => <>{issueLabel(g.code)}{g.refs.length > 1 && g.area !== 'cliente' && <span className="text-muted"> × {g.refs.length}</span>}</> },
  { key: 'detail', label: tr('Dettaglio'), className: 'break-words md:max-w-80', render: (g) => <>{issueDetail(g) || '—'}{g.addresses?.map((a) => <MapButton key={a} address={a} />)}<OtherClient g={g} /></> },
  { key: 'agent', label: tr('Agente'), sortValue: (g) => g.agentName || '', render: (g) => g.agentName || '—' }
];
const ownColumns = columns.filter((c) => c.key !== 'agent');

/** Altra scheda con lo stesso codice. */
export function OtherClient({ g }: { g: IssueGroup }) {
  if (!g.other) return null;
  return <div className="text-muted">{g.other.id ? <Link to={`/clienti/${g.other.id}`} className="text-brand underline">{g.other.name}</Link> : tr('Scheda di un altro agente')}</div>;
}

function LevelSection({ level, rows, wide, onAccept }: { level: (typeof LEVELS)[number]; rows: IssueGroup[]; wide: boolean; onAccept: (g: IssueGroup) => Promise<void> }) {
  const [open, setOpen] = useState(level.key !== 'facoltativi');
  const table = useDataTable({ rows, columns: wide ? columns : ownColumns, rowKey: (g) => `${g.clientId}-${g.code}-${g.accepted}`, sortPersistKey: `issues.${level.key}`, defaultSort: { key: 'client' } });
  const id = `sanare-${level.key}`;
  return (
    <section className={`${cardClass} overflow-hidden`}>
      <h2>
        <button type="button" aria-expanded={open} aria-controls={open ? id : undefined} onClick={() => setOpen(!open)} className="w-full flex items-center gap-3 px-4 py-3 text-left cursor-pointer hover:bg-slate-50 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-sky-600">
          <ChevronDown className={`w-4 h-4 shrink-0 text-muted transition-transform ${open ? '' : '-rotate-90'}`} aria-hidden="true" />
          <span className="flex-1 min-w-0">
            <span className="block text-sm font-semibold text-slate-900">{level.title}</span>
            <span className="block text-xs text-muted">{level.hint}</span>
          </span>
          <span className={`rounded px-2 py-0.5 text-xs font-semibold tabular-nums ${rows.length ? level.tone : 'bg-emerald-100 text-emerald-800'}`}>{rows.length}</span>
        </button>
      </h2>
      {open && (
        <div id={id} className="border-t border-line">
          <DataTable
            table={table}
            caption={level.title}
            rowActions={(g) => <Button variant="link" className="max-md:p-2" onClick={() => void onAccept(g)}>{g.accepted ? tr('Rimetti in elenco') : tr('Va bene così')}</Button>}
            empty={<EmptyState title={tr('Niente da sistemare qui')} />}
          />
        </div>
      )}
    </section>
  );
}

/** Da sanare: tutto ciò che è sbagliato o manca nelle schede, in tre livelli. */
export function IssuesPage() {
  const { user } = useAuth();
  const toast = useToast();
  const [issues, setIssues] = useState<IssueGroup[] | null>(null);
  const [error, setError] = useState('');
  const [q, setQ] = useState('');
  const [code, setCode] = useRememberedFilter('issues.code');
  const [agent, setAgent] = useRememberedFilter('issues.agent');
  const [showAccepted, setShowAccepted] = useState(false);
  const all = can(user, 'clients.all');

  const load = async () => {
    try { setIssues((await api<{ issues: IssueGroup[] }>('/api/issues')).issues); setError(''); } catch (e) { setError((e as Error).message); }
  };
  useEffect(() => {
    void load();
    // Un punto corretto dalla finestra della mappa toglie subito la sua riga
    const again = () => void load();
    window.addEventListener(DATA_CHANGED_EVENT, again);
    return () => window.removeEventListener(DATA_CHANGED_EVENT, again);
  }, []);

  const rows = useMemo(() => {
    const n = q.trim().toLowerCase();
    return (issues ?? []).filter((g) => g.accepted === showAccepted && (!code || g.code === code) && (!agent || g.agentName === agent)
      && (!n || [g.clientName, issueLabel(g.code), ...g.details].some((v) => v.toLowerCase().includes(n))));
  }, [issues, q, code, agent, showAccepted]);

  const accept = async (g: IssueGroup) => {
    try {
      await acceptIssue(g, !g.accepted);
      toast.success(g.accepted ? tr('Rimesso tra le cose da sanare.') : tr('Segnato come va bene così.'));
    } catch (e) { toast.error((e as Error).message); }
  };

  if (error) return <LoadError message={error} onRetry={() => void load()} />;
  if (!issues) return <PageSkeleton />;
  const acceptedCount = issues.filter((g) => g.accepted).length;
  const options = (values: string[], label: (v: string) => string) => [...new Set(values)].map((value) => ({ value, label: label(value) })).sort((a, b) => a.label.localeCompare(b.label, 'it'));
  const filters: FilterDef[] = [
    { key: 'code', label: tr('Cosa sistemare'), value: code, onChange: setCode, allLabel: tr('Tutto'), primary: true, options: options(issues.map((g) => g.code), (v) => issueLabel(v as IssueGroup['code'])) },
    ...(all || agent ? [{ key: 'agent', label: tr('Agente'), value: agent, onChange: setAgent, allLabel: tr('Tutti gli agenti'), options: options(issues.map((g) => g.agentName || '').filter(Boolean), (v) => v) }] : [])
  ];
  return (
    <div className="space-y-4">
      <PageHeader title={tr('Da sanare')} info={tr('Una riga per cliente e problema. «Va bene così» la toglie dall\'elenco; se il dato cambia ed è ancora sbagliato, torna a vedersi.')} />
      <FilterBar compact search={{ value: q, onChange: setQ, placeholder: tr('Cerca cliente o problema...'), label: tr('Cerca tra le cose da sanare') }} filters={filters} resultCount={rows.length} onReset={() => { setQ(''); setCode(''); setAgent(''); }}>
        {(acceptedCount > 0 || showAccepted) && <Checkbox checked={showAccepted} onChange={(e) => setShowAccepted(e.target.checked)}>{tr('Mostra quelle accettate ({{n}})', { n: acceptedCount })}</Checkbox>}
      </FilterBar>
      {LEVELS.map((l) => <LevelSection key={l.key} level={l} wide={all} rows={rows.filter((g) => g.level === l.key)} onAccept={accept} />)}
    </div>
  );
}
