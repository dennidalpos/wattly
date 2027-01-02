import { useEffect, useMemo, useState } from 'react';
import { ChevronDown, Download, FileSpreadsheet } from 'lucide-react';
import { api } from '../../api/client';
import { ColumnPicker } from '../../components/ui/ColumnPicker';
import { useDownload } from '../../components/files/useDownload';
import { useRememberedFilter } from '../../context/PreferencesContext';
import { LoadError, Checkbox, Button, DataTable, Field, Input, useDataTable, type DataColumn, CardHeader, cardClass, Menu, MenuItem } from '../../components/ui';
import { usePortal } from '../../context/PortalContext';
import { locale, tr } from '../../i18n';
import { countEvents, fmtDate } from '../../lib/format';
import { useLatest } from '../../lib/useLatest';
import { AuditPeriodDialog } from './AuditPeriodDialog';
import { AuditRetention, type Retention } from './AuditRetention';
import { MODULE_COUNTS } from './module-groups';

interface AuditRow { id: number; at: string; userId: number | null; userName: string | null; method: string; path: string; status: number; ip: string | null }

const METHOD_LABEL: Record<string, string> = { GET: tr('Esporta'), POST: tr('Crea / esegue'), PUT: tr('Modifica'), PATCH: tr('Modifica'), DELETE: tr('Elimina') };

/** Che cosa è andato nel file di un modulo, o ne è entrato, o è stato eliminato con lui: la rotta lo scrive dopo il «?» dell'indirizzo. */
const EXPORTED: Record<string, string> = { programma: tr('programma'), regole: tr('regole'), documenti: tr('documenti'), impostazioni: tr('impostazioni'), pratiche: tr('pratiche lette'), accesso: tr('accesso salvato') };
function choice(query: string): string {
  const q = new URLSearchParams(query);
  const removed = q.get('eliminati');
  if (removed !== null) return `(${[q.get('versione'), ...removed.split(',').map((x) => x.split(':')).filter(([k, n]) => MODULE_COUNTS[k] && n !== '0').map(([k, n]) => `${MODULE_COUNTS[k]}: ${n}`)].filter(Boolean).join(', ')})`;
  const list = (q.get('contenuto') ?? '').split(',').filter(Boolean).map((k) => EXPORTED[k] ?? k);
  const chosen = q.get('scelta');
  if (chosen) return `(${[`${q.get('modulo')} ${q.get('versione')}`, ...list, chosen === 'file' ? tr('differenze dal file') : tr('differenze lasciate com\'erano')].join(', ')})`;
  return `(${[...list, q.get('password') === 'si' ? tr('con password') : tr('senza password')].join(', ')})`;
}

/** Che cosa è stato fatto sul registro stesso: durata, cancellazione di un periodo, esportazione. */
function onLog(sub: string, query: string): string {
  const q = new URLSearchParams(query);
  const n = Number(q.get('cancellati'));
  const deleted = n ? tr('cancellati: {{count}}', { count: countEvents(n) }) : '';
  const what: Record<string, string> = { retention: tr('Durata del registro'), period: tr('Cancella un periodo'), export: tr('Esporta') };
  const days = sub === 'period' && q.has('dal') ? tr('dal {{from}} al {{to}}', { from: fmtDate(q.get('dal')), to: fmtDate(q.get('al')) }) : '';
  const months = q.has('mesi') ? tr('{{n}} mesi', { n: q.get('mesi')! }) : '';
  const exported = q.has('righe') ? countEvents(Number(q.get('righe'))) : '';
  const details = [months, days, deleted, exported].filter(Boolean).join(', ');
  return [tr('Registro attività'), what[sub] ?? sub].filter(Boolean).join(' · ') + (details ? ` (${details})` : '');
}

/** Descrizione leggibile dell'indirizzo chiamato (es. /api/clients/12 → Clienti #12). */
function describe(path: string, hasPortals: boolean): string {
  const [p, query] = path.replace(/^\/api\//, '').split('?');
  const [area, id, sub] = p.split('/');
  if (area === 'audit') return onLog(id ?? '', query ?? '');
  const AREA: Record<string, string> = {
    clients: tr('Clienti'), contracts: tr('Pratiche'), 'supply-points': tr('Forniture'), media: tr('Allegati'), auth: tr('Accesso'),
    users: tr('Utenti'), mandates: tr('Mandati'), settings: tr('Impostazioni'), system: tr('Sistema'), io: tr('Import / Export'), portal: hasPortals ? tr('Portale') : tr('Accessi salvati'),
    extraction: tr('Dati dai documenti'), pda: 'PDA', modulistica: tr('Modulistica'), suppliers: tr('Fornitori'), modules: tr('Moduli'), commissions: tr('Provvigioni'), 'commission-plans': tr('Piani provvigionali')
  };
  const name = AREA[area] || area;
  return [name, id && /^\d+$/.test(id) ? `#${id}` : id, sub].filter(Boolean).join(' · ') + (query ? ` ${choice(query)}` : '');
}

const esito = (s: number) => (s < 400 ? 'OK' : s === 401 || s === 403 ? tr('Negato') : s === 404 ? tr('Non trovato') : tr('Errore {{s}}', { s }));

// Tabella unica (lotto v13): ordinabile per colonna, schede su telefono
const auditColumns = (hasPortals: boolean): DataColumn<AuditRow, 'at' | 'user' | 'method' | 'path' | 'status'>[] => [
  { key: 'at', label: tr('Quando'), primary: true, required: true, className: 'whitespace-nowrap font-mono', sortValue: (r) => r.at, render: (r) => new Date(r.at).toLocaleString(locale) },
  { key: 'user', label: tr('Utente'), sortValue: (r) => r.userName || '', render: (r) => r.userName || '—' },
  { key: 'method', label: tr('Azione'), sortValue: (r) => METHOD_LABEL[r.method] || r.method, render: (r) => METHOD_LABEL[r.method] || r.method },
  { key: 'path', label: tr('Dove'), sortValue: (r) => describe(r.path, hasPortals), render: (r) => <span title={r.path}>{describe(r.path, hasPortals)}</span> },
  { key: 'status', label: tr('Esito'), sortValue: (r) => r.status, render: (r) => <span className={`font-semibold ${r.status >= 400 ? 'text-rose-700' : 'text-emerald-700'}`}>{esito(r.status)}</span> }
];

/** Impostazioni → Dati → Registro attività (chi ha il permesso): ogni modifica fatta nel gestionale, con utente ed esito. */
export function AuditLogPage() {
  const [rows, setRows] = useState<AuditRow[]>([]);
  const [q, setQ] = useState('');
  const [errorsPref, setErrorsPref] = useRememberedFilter('audit.errors');
  const errorsOnly = errorsPref === '1';
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [err, setErr] = useState('');
  const [retention, setRetention] = useState<Retention | null>(null);
  // I filtri dell'elenco in pagina, non ciò che si sta ancora scrivendo: l'esportazione contiene gli stessi eventi
  const [applied, setApplied] = useState('');
  const [deleting, setDeleting] = useState(false);
  const download = useDownload();
  const [loading, setLoading] = useState(false);

  const start = useLatest();
  const load = async () => {
    const isLast = start();
    setLoading(true); setErr('');
    const p = new URLSearchParams();
    if (q.trim()) p.set('q', q.trim());
    if (errorsOnly) p.set('errors', '1');
    if (from) p.set('from', from);
    if (to) p.set('to', to);
    const filters = String(p);
    p.set('limit', '500');
    try {
      const r = await api<{ rows: AuditRow[]; retention: Retention }>(`/api/audit?${p}`);
      if (!isLast()) return;
      setRows(r.rows); setRetention(r.retention); setApplied(filters);
    }
    catch (e) { if (isLast()) setErr((e as Error).message); }
    finally { if (isLast()) setLoading(false); }
  };
  useEffect(() => { void load(); }, [errorsOnly, from, to]); // eslint-disable-line react-hooks/exhaustive-deps
  const { hasPortals } = usePortal();
  const columns = useMemo(() => auditColumns(hasPortals), [hasPortals]);
  const table = useDataTable({ rows, columns, rowKey: (r) => r.id, persistKey: 'audit', defaultSort: { key: 'at', dir: 'desc' } });

  const exportAs = async (format: 'xlsx' | 'csv') => { await download(`/api/audit/export/${format}?${applied}`, `wattly_registro.${format}`); void load(); };

  return (
    <div className="space-y-3 text-xs">
      {retention && <AuditRetention key={retention.months} retention={retention} onChanged={() => void load()} onDeletePeriod={() => setDeleting(true)} />}
      {deleting && <AuditPeriodDialog initialFrom={from} initialTo={to} onClose={() => setDeleting(false)} onDeleted={() => { setDeleting(false); void load(); }} />}
      <form onSubmit={(e) => { e.preventDefault(); void load(); }} className={`${cardClass} p-3 flex flex-wrap items-end gap-2`}>
        <Field label={tr('Cerca utente o area')}><Input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={tr('Es. clients, mario')} className="w-auto" /></Field>
        <Field label={tr('Dal')}><Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="w-auto" /></Field>
        <Field label={tr('Al')}><Input type="date" value={to} onChange={(e) => setTo(e.target.value)} className="w-auto" /></Field>
        <Checkbox checked={errorsOnly} onChange={(e) => setErrorsPref(e.target.checked ? '1' : '')} className="gap-1.5 font-semibold text-slate-600 pb-2">{tr('Solo errori e accessi negati')}</Checkbox>
        <Button type="submit" variant="primary">{tr('Cerca')}</Button>
      </form>
      {err && <LoadError message={err} onRetry={() => void load()} />}
      <div className={`${cardClass} overflow-clip`}>
        <CardHeader level={3} title={tr('Eventi registrati')} info={tr('Salvataggi, eliminazioni, accessi e importazioni. Le password non vengono mai registrate.')} actions={
          <>
            <ColumnPicker cols={table.cols} />
            <Menu label={tr('Esporta')} variant="secondary" trigger={<><Download className="w-3.5 h-3.5" aria-hidden="true" /> {tr('Esporta')} <ChevronDown className="w-3.5 h-3.5" aria-hidden="true" /></>}>
              <MenuItem onClick={() => void exportAs('xlsx')} icon={<FileSpreadsheet className="w-4 h-4" aria-hidden="true" />}>{tr('Esporta in Excel')}</MenuItem>
              <MenuItem onClick={() => void exportAs('csv')} icon={<Download className="w-4 h-4" aria-hidden="true" />}>{tr('Esporta in CSV')}</MenuItem>
            </Menu>
          </>
        } />
        <DataTable
          table={table}
          loading={loading && rows.length === 0}
          caption={tr('Registro attività')}
          rowClassName={(r) => (r.status >= 400 ? 'bg-rose-50/50' : '')}
          empty={<div className="px-3 py-6 text-center text-muted">{tr('Nessuna attività trovata.')}</div>}
        />
      </div>
      {rows.length >= 500 && <p className="text-muted">{tr('Mostrate le 500 più recenti: restringere le date per vedere le precedenti. L\'esportazione le contiene tutte.')}</p>}
    </div>
  );
}
