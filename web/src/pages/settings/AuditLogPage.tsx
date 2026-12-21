import React, { useEffect, useState } from 'react';
import { api } from '../../api/client';
import { ColumnPicker } from '../../components/ColumnPicker';
import { useRememberedFilter } from '../../context/PreferencesContext';
import { Button, DataTable, Field, Input, useDataTable, type DataColumn, CardHeader, cardClass } from '../../components/ui';
import { locale, tr } from '../../i18n';

interface AuditRow { id: number; at: string; userId: number | null; userName: string | null; method: string; path: string; status: number; ip: string | null }

const METHOD_LABEL: Record<string, string> = { POST: tr('Crea / esegue'), PUT: tr('Modifica'), PATCH: tr('Modifica'), DELETE: tr('Elimina') };

/** Descrizione leggibile dell'indirizzo chiamato (es. /api/clients/12 → Clienti #12). */
function describe(path: string): string {
  const p = path.replace(/^\/api\//, '').split('?')[0];
  const [area, id, sub] = p.split('/');
  const AREA: Record<string, string> = {
    clients: tr('Clienti'), contracts: tr('Pratiche'), 'supply-points': tr('Utenze'), media: tr('Allegati'), auth: tr('Accesso'),
    users: tr('Utenti'), mandates: tr('Mandati'), settings: tr('Impostazioni'), io: tr('Import / Export'), portal: tr('Portale'),
    extraction: tr('Dati dai documenti'), pda: 'PDA', modulistica: tr('Modulistica'), suppliers: tr('Fornitori'), commissions: tr('Provvigioni'), 'commission-plans': tr('Piani provvigionali')
  };
  const name = AREA[area] || area;
  return [name, id && /^\d+$/.test(id) ? `#${id}` : id, sub].filter(Boolean).join(' · ');
}

const esito = (s: number) => (s < 400 ? 'OK' : s === 401 || s === 403 ? tr('Negato') : s === 404 ? tr('Non trovato') : tr('Errore {{s}}', { s }));

// Tabella unica (lotto v13): ordinabile per colonna, schede su telefono
const AUDIT_COLUMNS: DataColumn<AuditRow, 'at' | 'user' | 'method' | 'path' | 'status'>[] = [
  { key: 'at', label: tr('Quando'), primary: true, required: true, className: 'whitespace-nowrap font-mono', sortValue: (r) => r.at, render: (r) => new Date(r.at).toLocaleString(locale) },
  { key: 'user', label: tr('Utente'), sortValue: (r) => r.userName || '', render: (r) => r.userName || '—' },
  { key: 'method', label: tr('Azione'), sortValue: (r) => METHOD_LABEL[r.method] || r.method, render: (r) => METHOD_LABEL[r.method] || r.method },
  { key: 'path', label: tr('Dove'), sortValue: (r) => describe(r.path), render: (r) => <span title={r.path}>{describe(r.path)}</span> },
  { key: 'status', label: tr('Esito'), sortValue: (r) => r.status, render: (r) => <span className={`font-bold ${r.status >= 400 ? 'text-rose-700' : 'text-emerald-700'}`}>{esito(r.status)}</span> }
];

/** Impostazioni → Registro attività (solo amministratore): ogni modifica fatta nel gestionale, con utente ed esito. */
export function AuditLogPage() {
  const [rows, setRows] = useState<AuditRow[]>([]);
  const [q, setQ] = useState('');
  const [errorsPref, setErrorsPref] = useRememberedFilter('audit.errors');
  const errorsOnly = errorsPref === '1';
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [err, setErr] = useState('');
  const [loading, setLoading] = useState(false);

  const load = async () => {
    setLoading(true); setErr('');
    const p = new URLSearchParams({ limit: '500' });
    if (q.trim()) p.set('q', q.trim());
    if (errorsOnly) p.set('errors', '1');
    if (from) p.set('from', from);
    if (to) p.set('to', to);
    try { setRows((await api<{ rows: AuditRow[] }>(`/api/audit?${p}`)).rows); }
    catch (e) { setErr((e as Error).message); }
    finally { setLoading(false); }
  };
  useEffect(() => { void load(); }, [errorsOnly, from, to]); // eslint-disable-line react-hooks/exhaustive-deps
  const table = useDataTable({ rows, columns: AUDIT_COLUMNS, rowKey: (r) => r.id, persistKey: 'audit', defaultSort: { key: 'at', dir: 'desc' } });

  return (
    <div className="space-y-3 text-xs">
      <form onSubmit={(e) => { e.preventDefault(); void load(); }} className={`${cardClass} p-3 flex flex-wrap items-end gap-2`}>
        <Field label={tr('Cerca utente o area')}><Input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={tr('Es. clients, mario')} className="w-auto" /></Field>
        <Field label={tr('Dal')}><Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="w-auto" /></Field>
        <Field label={tr('Al')}><Input type="date" value={to} onChange={(e) => setTo(e.target.value)} className="w-auto" /></Field>
        <label className="flex items-center gap-1.5 font-bold text-slate-600 pb-2"><input type="checkbox" checked={errorsOnly} onChange={(e) => setErrorsPref(e.target.checked ? '1' : '')} /> {tr('Solo errori e accessi negati')}</label>
        <Button type="submit" variant="primary">{tr('Cerca')}</Button>
      </form>
      {err && <div role="alert" className="p-2 rounded bg-rose-50 border border-rose-200 text-rose-800">{err}</div>}
      <div className={`${cardClass} overflow-hidden`}>
        <CardHeader title={tr('Registro attività')} info={tr('Salvataggi, eliminazioni, accessi e importazioni degli ultimi due anni. Le password non vengono mai registrate.')} actions={<ColumnPicker cols={table.cols} />} />
        <DataTable
          table={table}
          loading={loading && rows.length === 0}
          caption={tr('Registro attività')}
          rowClassName={(r) => (r.status >= 400 ? 'bg-rose-50/50' : '')}
          empty={<div className="px-3 py-6 text-center text-muted">{tr('Nessuna attività trovata.')}</div>}
        />
      </div>
      {rows.length >= 500 && <p className="text-muted">{tr('Mostrate le 500 più recenti: restringere le date per vedere le precedenti.')}</p>}
    </div>
  );
}
