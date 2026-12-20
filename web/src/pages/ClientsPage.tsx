import React, { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { FileSpreadsheet, FileUp, Plus, RotateCcw, Search, UserPlus, Users } from 'lucide-react';
import { api, ApiError, can } from '../api/client';
import { useConfirm } from '../components/ConfirmDialog';
import { useRememberedFilter } from '../context/PreferencesContext';
import { ClientTypeBadge } from '../components/StatusBadge';
import { ColumnPicker } from '../components/ColumnPicker';
import { useAuth } from '../context/AuthContext';
import { DataTable, DateText, EmptyState, useAllowLeave, useDataTable, useFormSnapshot, useToast, type DataColumn } from '../components/ui';
import { tr } from '../i18n';

interface ClientListRow {
  id: number;
  clientType: 'PRIVATE' | 'BUSINESS' | 'CONDOMINIUM';
  displayName: string;
  codiceFiscale: string | null;
  partitaIva: string | null;
  cellulare: string | null;
  email: string | null;
  docScadenza: string | null;
  agentName: string | null;
  supplyPointsCount: number;
  contractsCount: number;
  nextExpiryDate: string | null;
  podPdrList: string | null;
  supplies: Array<{ commodity: string; code: string | null; address: string }>;
  supplyAddresses: string[];
}

type ClientCol = 'displayName' | 'clientType' | 'cfPiva' | 'supplyAddress' | 'podPdrList' | 'contacts' | 'nextExpiryDate' | 'docScadenza' | 'agentName';

/** Utenze con indirizzo di fornitura: distingue più forniture dello stesso cliente. */
function SupplyAddressCell({ c }: { c: ClientListRow }) {
  if (!c.supplies?.length) return <span className="text-slate-400">—</span>;
  const shown = c.supplies.slice(0, 3);
  return (
    <div className="space-y-0.5 max-w-[280px]">
      {shown.map((s, i) => (
        <div key={i} className="flex items-start gap-1.5" title={s.code || ''}>
          <span className={`shrink-0 mt-px px-1 rounded text-xs font-bold ${s.commodity === 'GAS' ? 'bg-orange-100 text-orange-800' : 'bg-amber-100 text-amber-800'}`}>{s.commodity === 'GAS' ? tr('GAS') : tr('LUCE')}</span>
          <span className={`truncate ${s.address ? 'text-slate-700' : 'text-slate-400 italic'}`}>{s.address || tr('indirizzo non indicato')}</span>
        </div>
      ))}
      {c.supplies.length > shown.length && <div className="text-xs text-slate-400">{tr('+{{n}} altre utenze', { n: c.supplies.length - shown.length })}</div>}
    </div>
  );
}

const EMPTY_CLIENT = { clientType: 'PRIVATE', cognome: '', nome: '', ragioneSociale: '', codiceFiscale: '', partitaIva: '', cellulare: '', email: '' };

export function ClientsPage() {
  const nav = useNavigate();
  const confirm = useConfirm();
  const toast = useToast();
  const { user } = useAuth();
  const [clients, setClients] = useState<ClientListRow[]>([]);
  const [q, setQ] = useState('');
  const [type, setType] = useRememberedFilter('clients.type');
  const [agentFilter, setAgentFilter] = useRememberedFilter('clients.agent');
  const [expiryFilter, setExpiryFilter] = useRememberedFilter('clients.expiry');
  const [loading, setLoading] = useState(true);
  const [searchParams, setSearchParams] = useSearchParams();
  const [showNew, setShowNew] = useState(searchParams.get('nuovo') === '1');
  /** Fase 22: errore del server mostrato sotto il campo che l'ha causato. */
  const [fieldErr, setFieldErr] = useState<{ field: string; text: string } | null>(null);

  useEffect(() => {
    if (searchParams.get('nuovo') === '1') {
      setShowNew(true);
      const next = new URLSearchParams(searchParams);
      next.delete('nuovo');
      setSearchParams(next, { replace: true });
    }
  }, [searchParams]);

  const [newForm, setNewForm] = useState(EMPTY_CLIENT);
  // D14: nuovo cliente rapido aperto con dati scritti e non salvati.
  useFormSnapshot('new-client-quick', newForm, { enabled: showNew });
  const allowLeave = useAllowLeave();
  /** Annulla: chiude e svuota il modulo, così riaprendolo non restano i dati di prima (5S.3). */
  const cancelNew = () => { setShowNew(false); setNewForm(EMPTY_CLIENT); setFieldErr(null); };

  const load = async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams();
      if (q.trim()) qs.set('q', q.trim());
      if (type) qs.set('type', type);
      const data = await api<{ clients: ClientListRow[] }>(`/api/clients?${qs.toString()}`);
      setClients(data.clients);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    const t = setTimeout(load, 200);
    return () => clearTimeout(t);
  }, [q, type]);

  const agentsList = useMemo(() => {
    const s = new Set<string>();
    for (const c of clients) if (c.agentName) s.add(c.agentName);
    return Array.from(s).sort((a, b) => a.localeCompare(b, 'it'));
  }, [clients]);

  const filteredClients = useMemo(() => {
    const in60 = new Date(Date.now() + 60 * 86400000).toISOString().slice(0, 10);
    const in30 = new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10);
    return clients.filter((c) => {
      if (agentFilter && (c.agentName || '') !== agentFilter) return false;
      if (expiryFilter === 'ce_soon' && (!c.nextExpiryDate || c.nextExpiryDate > in60)) return false;
      if (expiryFilter === 'doc_soon' && (!c.docScadenza || c.docScadenza > in30)) return false;
      if (expiryFilter === 'no_sp' && c.supplyPointsCount > 0) return false;
      return true;
    });
  }, [clients, agentFilter, expiryFilter]);

  // Tabella unica (lotto v13): chiave 'clients' mantenuta per colonne e ordinamento già salvati
  const columns = useMemo<DataColumn<ClientListRow, ClientCol>[]>(() => [
    {
      key: 'displayName', label: tr('Cliente'), required: true, primary: true, sortValue: (c) => c.displayName,
      render: (c) => (
        <>
          <Link to={`/clienti/${c.id}`} className="font-bold text-sky-900 hover:underline">{c.displayName}</Link>
          <div className="text-xs text-slate-400">{tr('{{supplyPointsCount}} utenze · {{contractsCount}} pratiche', { supplyPointsCount: c.supplyPointsCount, contractsCount: c.contractsCount })}</div>
        </>
      )
    },
    { key: 'clientType', label: tr('Profilo'), sortValue: (c) => c.clientType, render: (c) => <ClientTypeBadge type={c.clientType} /> },
    {
      key: 'cfPiva', label: tr('CF / P.IVA'), className: 'font-mono', sortValue: (c) => c.codiceFiscale || c.partitaIva || '',
      render: (c) => (
        <>
          {c.codiceFiscale && <div>{c.codiceFiscale}</div>}
          {c.partitaIva && <div className="text-orange-700">{tr('P.IVA {{partitaIva}}', { partitaIva: c.partitaIva })}</div>}
        </>
      )
    },
    { key: 'supplyAddress', label: tr('Indirizzo fornitura'), sortValue: (c) => c.supplyAddresses?.[0] || '', render: (c) => <SupplyAddressCell c={c} /> },
    {
      key: 'podPdrList', label: tr('POD / PDR'), className: 'font-mono max-w-[200px] truncate', sortValue: (c) => c.podPdrList || '',
      render: (c) => <span title={c.podPdrList || ''}>{c.podPdrList || <span className="text-slate-400">—</span>}</span>
    },
    {
      key: 'contacts', label: tr('Contatti'), sortValue: (c) => c.cellulare || c.email || '',
      render: (c) => (
        <>
          <div>{c.cellulare || '—'}</div>
          <div className="text-xs text-slate-500">{c.email || ''}</div>
        </>
      )
    },
    { key: 'nextExpiryDate', label: tr('Pross. scadenza'), className: 'font-semibold whitespace-nowrap', sortValue: (c) => c.nextExpiryDate || '', render: (c) => <DateText value={c.nextExpiryDate} relative /> },
    { key: 'docScadenza', label: tr('Scad. documento'), defaultVisible: false, className: 'whitespace-nowrap', sortValue: (c) => c.docScadenza || '', render: (c) => <DateText value={c.docScadenza} relative warnDays={30} /> },
    { key: 'agentName', label: tr('Agente'), defaultVisible: can(user, 'clients.all'), className: 'text-slate-600', sortValue: (c) => c.agentName || '', render: (c) => c.agentName || '—' }
  ], [user]);
  const table = useDataTable({ rows: filteredClients, columns, rowKey: (c) => c.id, persistKey: 'clients', defaultSort: { key: 'displayName' } });

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setFieldErr(null);
    try {
      const res = await api<{ client: { id: number } }>('/api/clients', {
        method: 'POST',
        body: JSON.stringify(newForm)
      });
      setShowNew(false);
      allowLeave();
      nav(`/clienti/${res.client.id}`);
    } catch (ex) {
      const dupId = ex instanceof ApiError ? Number(ex.data.duplicateClientId) || 0 : 0;
      if (dupId && (await confirm({ title: tr('Cliente già presente'), message: (ex as Error).message, confirmLabel: tr('Apri la scheda esistente') }))) {
        setShowNew(false);
        allowLeave();
        nav(`/clienti/${dupId}`);
        return;
      }
      if (dupId) return;
      const field = ex instanceof ApiError && typeof ex.data.field === 'string' ? ex.data.field : '';
      const fieldMap: Record<string, string> = { codiceFiscale: 'codiceFiscale', partitaIva: 'partitaIva', email: 'email' };
      if (fieldMap[field]) setFieldErr({ field: fieldMap[field], text: (ex as Error).message });
      else if (ex instanceof ApiError && ex.data.code === 'CLIENTE_ALTRO_AGENTE') {
        setFieldErr({ field: newForm.clientType === 'PRIVATE' ? 'codiceFiscale' : 'partitaIva', text: ex.message });
      } else toast.error((ex as Error).message);
    }
  };

  const setNew = (k: keyof typeof newForm, v: string) => {
    setNewForm((f) => ({ ...f, [k]: v }));
    if (fieldErr?.field === k) setFieldErr(null);
  };
  const errorFor = (k: string) =>
    fieldErr?.field === k ? <p role="alert" className="mt-1 text-xs font-semibold text-rose-700">{fieldErr.text}</p> : null;
  const inputCls = (k: string, extra = '') =>
    `w-full border rounded-lg px-2.5 py-2 ${extra} ${fieldErr?.field === k ? 'border-rose-500 bg-rose-50' : 'border-slate-300'}`;

  const filtersActive = Boolean(q.trim() || type || agentFilter || expiryFilter);
  const resetFilters = () => { setQ(''); setType(''); setAgentFilter(''); setExpiryFilter(''); };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-extrabold text-slate-900">{tr('Anagrafica Clienti')}</h2>
          <p className="text-xs text-slate-500">{tr('Privati, Aziende P.IVA e Condomini ({{n}} visibili)', { n: table.rows.length })}</p>
        </div>
        <div className="flex flex-wrap gap-2">
        <Link
          to="/clienti/nuovo-da-documento"
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-white border border-sky-300 hover:bg-sky-50 text-sky-900 text-xs font-bold"
        >
          <FileUp className="w-4 h-4" />
          {tr('Nuovo cliente da bolletta')}
        </Link>
        <button
          onClick={() => setShowNew(!showNew)}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-sky-800 hover:bg-sky-900 text-white text-xs font-bold cursor-pointer"
        >
          <UserPlus className="w-4 h-4" />
          {tr('Nuovo Cliente')}
        </button>
        </div>
      </div>

      {showNew && (
        <form onSubmit={handleCreate} className="bg-white rounded-xl border border-sky-200 p-4 space-y-3 shadow-sm">
          <div className="font-bold text-sm text-sky-900">{tr('Creazione Rapida Cliente')}</div>
          <div className="grid grid-cols-1 md:grid-cols-4 gap-3 text-xs">
            <div>
              <label className="block font-bold text-slate-600 mb-1">{tr('Tipologia')}</label>
              <select
                value={newForm.clientType}
                onChange={(e) => setNewForm({ ...newForm, clientType: e.target.value })}
                className="w-full border border-slate-300 rounded-lg px-2.5 py-2"
              >
                <option value="PRIVATE">{tr('Privato (Domestico / Altri Usi)')}</option>
                <option value="BUSINESS">{tr('Azienda / Partita IVA')}</option>
                <option value="CONDOMINIUM">{tr('Condominio')}</option>
              </select>
            </div>
            {newForm.clientType === 'PRIVATE' ? (
              <>
                <div>
                  <label className="block font-bold text-slate-600 mb-1">{tr('Cognome *')}</label>
                  <input required value={newForm.cognome} onChange={(e) => setNewForm({ ...newForm, cognome: e.target.value.toUpperCase() })} className="w-full border border-slate-300 rounded-lg px-2.5 py-2" />
                </div>
                <div>
                  <label className="block font-bold text-slate-600 mb-1">{tr('Nome *')}</label>
                  <input required value={newForm.nome} onChange={(e) => setNewForm({ ...newForm, nome: e.target.value.toUpperCase() })} className="w-full border border-slate-300 rounded-lg px-2.5 py-2" />
                </div>
                <div>
                  <label className="block font-bold text-slate-600 mb-1">{tr('Codice Fiscale')}</label>
                  <input value={newForm.codiceFiscale} onChange={(e) => setNew('codiceFiscale', e.target.value.toUpperCase())} aria-invalid={fieldErr?.field === 'codiceFiscale' || undefined} className={inputCls('codiceFiscale', 'font-mono')} />
                  {errorFor('codiceFiscale')}
                </div>
              </>
            ) : (
              <>
                <div className="md:col-span-2">
                  <label className="block font-bold text-slate-600 mb-1">{tr('Ragione Sociale / Denominazione *')}</label>
                  <input required value={newForm.ragioneSociale} onChange={(e) => setNewForm({ ...newForm, ragioneSociale: e.target.value.toUpperCase() })} className="w-full border border-slate-300 rounded-lg px-2.5 py-2" />
                </div>
                <div>
                  <label className="block font-bold text-slate-600 mb-1">{tr('Partita IVA')}</label>
                  <input value={newForm.partitaIva} onChange={(e) => setNew('partitaIva', e.target.value)} aria-invalid={fieldErr?.field === 'partitaIva' || undefined} className={inputCls('partitaIva', 'font-mono')} />
                  {errorFor('partitaIva')}
                </div>
              </>
            )}
            <div>
              <label className="block font-bold text-slate-600 mb-1">{tr('Cellulare')}</label>
              <input value={newForm.cellulare} onChange={(e) => setNewForm({ ...newForm, cellulare: e.target.value })} className="w-full border border-slate-300 rounded-lg px-2.5 py-2" />
            </div>
            <div>
              <label className="block font-bold text-slate-600 mb-1">{tr('Email')}</label>
              <input type="email" value={newForm.email} onChange={(e) => setNew('email', e.target.value)} className={inputCls('email')} />
              {errorFor('email')}
            </div>
            <div className="md:col-span-2 flex items-end justify-end gap-2">
              <button type="button" onClick={cancelNew} className="px-3 py-2 rounded-lg border border-slate-300 text-slate-600 font-semibold cursor-pointer">{tr('Annulla')}</button>
              <button type="submit" className="px-4 py-2 rounded-lg bg-sky-800 text-white font-bold cursor-pointer inline-flex items-center gap-1">
                <Plus className="w-4 h-4" /> {tr('Crea e Apri Scheda')}
              </button>
            </div>
          </div>
        </form>
      )}

      <div className="bg-white rounded-xl border border-slate-200 p-3 grid grid-cols-1 md:grid-cols-7 gap-2.5 items-center text-xs">
        <div className="relative md:col-span-2">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder={tr('Cerca per nome, CF, P.IVA, POD/PDR, indirizzo fornitura, cellulare...')}
            className="w-full pl-9 pr-3 py-2 border border-slate-300 rounded-lg focus:ring-2 focus:ring-sky-600 focus:outline-none"
          />
        </div>
        <select value={type} onChange={(e) => setType(e.target.value)} className="border border-slate-300 rounded-lg px-2.5 py-2">
          <option value="">{tr('Tutti i profili')}</option>
          <option value="PRIVATE">{tr('Solo Privati')}</option>
          <option value="BUSINESS">{tr('Solo Aziende / P.IVA')}</option>
          <option value="CONDOMINIUM">{tr('Solo Condomini')}</option>
        </select>
        <select value={expiryFilter} onChange={(e) => setExpiryFilter(e.target.value)} className="border border-slate-300 rounded-lg px-2.5 py-2">
          <option value="">{tr('Tutte le situazioni')}</option>
          <option value="ce_soon">{tr('Con scadenze CE (≤ 60gg / scadute)')}</option>
          <option value="doc_soon">{tr('Doc. identità in scadenza (≤ 30gg)')}</option>
          <option value="no_sp">{tr('Senza utenze POD/PDR')}</option>
        </select>
        {can(user, 'clients.all') ? (
          <select value={agentFilter} onChange={(e) => setAgentFilter(e.target.value)} className="border border-slate-300 rounded-lg px-2.5 py-2">
            <option value="">{tr('Tutti gli agenti')}</option>
            {agentsList.map((a) => <option key={a} value={a}>{a}</option>)}
          </select>
        ) : <div className="hidden md:block" />}
        <button
          type="button"
          onClick={resetFilters}
          className="inline-flex items-center justify-center gap-1 px-3 py-2 rounded-lg border border-slate-300 hover:bg-slate-50 text-slate-700 font-semibold cursor-pointer"
        >
          <RotateCcw className="w-3.5 h-3.5" /> {tr('Reset')}
        </button>
        <div className="flex justify-end"><ColumnPicker cols={table.cols} /></div>
      </div>

      <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
        <DataTable
          table={table}
          loading={loading}
          caption={tr('Clienti')}
          empty={filtersActive ? (
            <EmptyState
              title={tr('Nessun cliente con questa ricerca o questi filtri')}
              action={<button type="button" onClick={resetFilters} className="inline-flex items-center gap-1 px-3 py-2 rounded-lg border border-slate-300 hover:bg-slate-50 text-slate-700 font-semibold cursor-pointer"><RotateCcw className="w-3.5 h-3.5" /> {tr('Togli i filtri')}</button>}
            />
          ) : (
            <EmptyState
              icon={<Users className="w-8 h-8" />}
              title={tr('Ancora nessun cliente')}
              description={tr('Crea la prima scheda a mano, leggila da una bolletta oppure importa l\'elenco che usavi finora (Excel o CSV).')}
              action={
                <div className="flex flex-wrap justify-center gap-2">
                  <button type="button" onClick={() => setShowNew(true)} className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-sky-800 hover:bg-sky-900 text-white font-bold cursor-pointer"><UserPlus className="w-4 h-4" /> {tr('Nuovo cliente')}</button>
                  <Link to="/clienti/nuovo-da-documento" className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-white border border-sky-300 hover:bg-sky-50 text-sky-900 font-bold"><FileUp className="w-4 h-4" /> {tr('Da bolletta')}</Link>
                  <Link to="/strumenti/import-export" className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-white border border-slate-300 hover:bg-slate-50 text-slate-700 font-bold"><FileSpreadsheet className="w-4 h-4" /> {tr('Importa da Excel/CSV')}</Link>
                </div>
              }
            />
          )}
        />
      </div>
    </div>
  );
}
