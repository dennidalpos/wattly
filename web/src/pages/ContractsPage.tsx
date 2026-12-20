import React, { useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Download, FileSpreadsheet, Link2, RotateCcw, Unlink } from 'lucide-react';
import { api, apiDownloadBlob, can } from '../api/client';
import { useRememberedFilter } from '../context/PreferencesContext';
import { CommodityBadge } from '../components/CommodityBadge';
import { channelLabel, CONTRACT_STATUSES, operationLabel, StatusBadge, statusLabel } from '../components/StatusBadge';
import { ColumnPicker } from '../components/ColumnPicker';
import { useConfirm } from '../components/ConfirmDialog';
import { useAuth } from '../context/AuthContext';
import { Button, DataTable, DateText, EmptyState, FilterBar, LoadError, SidePanel, useDataTable, useFormSnapshot, useToast, type DataColumn, type FilterDef } from '../components/ui';
import { fmtDate, fmtEuro } from '../lib/format';
import { tr } from '../i18n';

const editInput = 'w-full border border-slate-300 rounded-lg px-2.5 py-2 font-normal focus:ring-2 focus:ring-sky-500 outline-none';

interface MandateOption { id: number; userId: number; userName: string | null; label: string; status: string }

/** Valore del filtro mandato per le pratiche non ancora collegate a un mandato. */
const NO_MANDATE = '__senza__';

interface ContractRow {
  id: number;
  clientId: number;
  clientName: string;
  clientType: string;
  podPdr: string | null;
  supplierName: string;
  offerName: string | null;
  commodity: string;
  priceType: string;
  operationType: string;
  status: string;
  signDate: string | null;
  activationDate: string | null;
  durationMonths: number | null;
  expiryDate: string | null;
  isIndefinite: boolean;
  crmContractCode: string | null;
  commissionPaid: number | null;
  commissionExpected: number | null;
  paymentDate: string | null;
  agentName: string | null;
  mandateChannel: string | null;
  mandateId: number | null;
  notes: string | null;
  supplyAddress: string;
}

type ContractCol = 'expiryDate' | 'clientName' | 'commodity' | 'supplyAddress' | 'supplierName' | 'operationType' | 'status' | 'commission' | 'mandateChannel' | 'agentName' | 'notes';

export function ContractsPage() {
  const [searchParams] = useSearchParams();
  // Un link con filtri (es. da Oggi) mostra solo ciò che promette: i filtri salvati restano da parte per questa visita
  const fromLink = ['status', 'filter', 'canale'].some((k) => searchParams.has(k));
  const linked = (param?: string) => (param ? searchParams.get(param) : null) ?? (fromLink ? '' : null);
  const [contracts, setContracts] = useState<ContractRow[]>([]);
  const [q, setQ] = useState('');
  const [status, setStatus] = useRememberedFilter('contracts.status', linked('status'));
  const [commodity, setCommodity] = useRememberedFilter('contracts.commodity', linked());
  const [modeFilter, setModeFilter] = useRememberedFilter('contracts.mode', linked('filter'));
  const [supplierFilter, setSupplierFilter] = useRememberedFilter('contracts.supplier', linked());
  const [priceTypeFilter, setPriceTypeFilter] = useRememberedFilter('contracts.priceType', linked());
  const [operationFilter, setOperationFilter] = useRememberedFilter('contracts.operation', linked());
  const [agentFilter, setAgentFilter] = useRememberedFilter('contracts.agent', linked());
  const [channelFilter, setChannelFilter] = useRememberedFilter('contracts.channel', linked('canale'));
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [editing, setEditing] = useState<ContractRow | null>(null);
  const confirm = useConfirm();
  const toast = useToast();
  const { user } = useAuth();
  const canAll = can(user, 'clients.all');
  // Collegamento in blocco al mandato (lotto v10, 5I.3)
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [mandates, setMandates] = useState<MandateOption[]>([]);
  const [bulkMandate, setBulkMandate] = useState('');
  const [bulkBusy, setBulkBusy] = useState(false);

  useEffect(() => {
    api<{ mandates: MandateOption[] }>('/api/mandates').then((r) => setMandates(r.mandates.filter((m) => m.status !== 'CESSATO'))).catch(() => setMandates([]));
  }, []);

  const load = async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams();
      if (q.trim()) qs.set('q', q.trim());
      if (status) qs.set('status', status);
      if (commodity) qs.set('commodity', commodity);
      if (modeFilter === 'expiring') qs.set('onlyExpiring', '1');
      if (modeFilter === 'due') qs.set('onlyDue', '1');
      if (modeFilter === 'pending') qs.set('onlyPending', '1');
      const res = await api<{ contracts: ContractRow[] }>(`/api/contracts?${qs.toString()}`);
      setContracts(res.contracts);
      setLoadError('');
    } catch (e) {
      setLoadError((e as Error).message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    const t = setTimeout(load, 200);
    return () => clearTimeout(t);
  }, [q, status, commodity, modeFilter]);

  const supplierOptions = useMemo(() => {
    const s = new Set<string>();
    for (const c of contracts) if (c.supplierName) s.add(c.supplierName);
    return Array.from(s).sort((a, b) => a.localeCompare(b, 'it'));
  }, [contracts]);

  const channelOptions = useMemo(() => {
    const s = new Set<string>();
    for (const c of contracts) if (c.mandateChannel) s.add(c.mandateChannel);
    return Array.from(s).sort((a, b) => a.localeCompare(b, 'it'));
  }, [contracts]);

  const agentOptions = useMemo(() => {
    const s = new Set<string>();
    for (const c of contracts) if (c.agentName) s.add(c.agentName);
    return Array.from(s).sort((a, b) => a.localeCompare(b, 'it'));
  }, [contracts]);

  const filtersActive = Boolean(q.trim() || status || commodity || modeFilter || supplierFilter || priceTypeFilter || operationFilter || agentFilter || channelFilter);
  const pairs = (list: Array<[string, string]>) => list.map(([value, label]) => ({ value, label }));
  const names = (list: string[]) => list.map((s) => ({ value: s, label: s }));
  const filters: FilterDef[] = [
    {
      key: 'mode', label: tr('Categoria'), value: modeFilter, onChange: setModeFilter, allLabel: tr('Tutte le categorie'), primary: true,
      options: pairs([['due', tr('Scadute o in scadenza')], ['expiring', tr('Solo Scadenze Datate')], ['pending', tr('Solo Da Attivazione')]])
    },
    { key: 'status', label: tr('Stato'), value: status, onChange: setStatus, allLabel: tr('Tutti gli stati'), primary: true, options: CONTRACT_STATUSES.map((s) => ({ value: s, label: statusLabel(s) })) },
    { key: 'supplier', label: tr('Fornitore'), value: supplierFilter, onChange: setSupplierFilter, allLabel: tr('Tutti i fornitori'), primary: true, options: names(supplierOptions) },
    { key: 'commodity', label: tr('Utenza'), value: commodity, onChange: setCommodity, allLabel: tr('Luce + Gas + Dual'), options: pairs([['LUCE', tr('Solo LUCE')], ['GAS', tr('Solo GAS')], ['DUAL', tr('Solo DUAL')]]) },
    {
      key: 'priceType', label: tr('Tipo prezzo'), value: priceTypeFilter, onChange: setPriceTypeFilter, allLabel: tr('Tutti i tipi prezzo'),
      options: pairs([['FIX', tr('Fisso (FIX)')], ['VAR', tr('Variabile (VAR)')], ['MISTA', tr('Mista')], ['TUTELA', tr('Tutela')], ['STG', tr('STG')]])
    },
    {
      key: 'operation', label: tr('Operazione'), value: operationFilter, onChange: setOperationFilter, allLabel: tr('Tutte le operazioni'),
      options: ['SWITCH', 'VOLTURA', 'SUBENTRO', 'PRIMA_ATTIVAZIONE', 'RINNOVO'].map((o) => ({ value: o, label: operationLabel(o) }))
    },
    {
      key: 'channel', label: tr('Mandato / canale'), value: channelFilter, onChange: setChannelFilter, allLabel: tr('Tutti i mandati / canali'),
      options: [{ value: NO_MANDATE, label: tr('Senza mandato collegato') }, ...channelOptions.map((a) => ({ value: a, label: channelLabel(a) }))]
    },
    { key: 'agent', label: tr('Agente'), value: agentFilter, onChange: setAgentFilter, allLabel: tr('Tutti gli agenti'), options: names(agentOptions) }
  ];
  const resetFilters = () => {
    setQ(''); setModeFilter(''); setStatus(''); setCommodity('');
    setSupplierFilter(''); setPriceTypeFilter(''); setOperationFilter(''); setAgentFilter(''); setChannelFilter('');
  };

  const filtered = useMemo(() => {
    return contracts.filter((c) => {
      if (supplierFilter && c.supplierName !== supplierFilter) return false;
      if (priceTypeFilter && (c.priceType || '') !== priceTypeFilter) return false;
      if (operationFilter && (c.operationType || '') !== operationFilter) return false;
      if (agentFilter && (c.agentName || '') !== agentFilter) return false;
      if (channelFilter === NO_MANDATE) { if (c.mandateId != null) return false; }
      else if (channelFilter && (c.mandateChannel || '') !== channelFilter) return false;
      return true;
    });
  }, [contracts, supplierFilter, priceTypeFilter, operationFilter, agentFilter, channelFilter]);

  // Tabella unica (lotto v13): chiavi 'contracts' mantenute, colonne e ordinamento salvati restano validi
  const columns = useMemo<DataColumn<ContractRow, ContractCol>[]>(() => [
    {
      key: 'expiryDate', label: tr('Scadenza / Stipula'), className: 'whitespace-nowrap',
      sortValue: (c) => c.expiryDate || (c.isIndefinite ? '9998-12-31' : '9999-12-31'),
      render: (c) => (
        <>
          <div className="font-bold text-slate-900">{c.expiryDate ? <DateText value={c.expiryDate} relative={['ATTIVO', 'SCADUTO'].includes(c.status)} /> : (c.isIndefinite ? tr('Indeterminato') : tr('Da attivazione'))}</div>
          {c.signDate && <div className="text-xs text-slate-500">{tr('Stipula: {{signDate}}', { signDate: fmtDate(c.signDate) })}</div>}
        </>
      )
    },
    {
      key: 'clientName', label: tr('Cliente'), required: true, primary: true, sortValue: (c) => c.clientName,
      render: (c) => (
        <>
          <Link to={`/clienti/${c.clientId}`} className="inline-block max-md:py-1 font-bold text-sky-900 hover:underline">{c.clientName}</Link>
          {c.crmContractCode && <div className="text-xs text-slate-500 font-mono">{c.crmContractCode}</div>}
        </>
      )
    },
    {
      key: 'commodity', label: tr('Utenza / POD-PDR'), sortValue: (c) => `${c.commodity} ${c.podPdr || ''}`,
      render: (c) => (
        <>
          <CommodityBadge commodity={c.commodity} /> <span className="text-slate-500">({c.priceType})</span>
          {c.podPdr && <div className="text-xs font-mono text-slate-500">{c.podPdr}</div>}
        </>
      )
    },
    { key: 'supplyAddress', label: tr('Indirizzo fornitura'), className: 'max-w-[260px]', sortValue: (c) => c.supplyAddress || '', render: (c) => c.supplyAddress || <span className="text-slate-500">—</span> },
    {
      key: 'supplierName', label: tr('Fornitore / Offerta'), sortValue: (c) => c.supplierName,
      render: (c) => (
        <>
          <div className="font-semibold text-slate-800">{c.supplierName}</div>
          <div className="text-xs text-slate-500 max-w-[200px] truncate">{c.offerName || '—'}</div>
        </>
      )
    },
    { key: 'operationType', label: tr('Operazione'), defaultVisible: false, sortValue: (c) => c.operationType || '', render: (c) => operationLabel(c.operationType) },
    { key: 'status', label: tr('Stato'), sortValue: (c) => c.status, render: (c) => <StatusBadge status={c.status} /> },
    {
      key: 'commission', label: tr('Provv.'), className: 'font-semibold text-emerald-700 whitespace-nowrap',
      sortValue: (c) => c.commissionPaid ?? c.commissionExpected ?? -1,
      render: (c) => c.commissionPaid ? fmtEuro(c.commissionPaid) : c.commissionExpected ? <span title={tr('Provvigione attesa')}>({fmtEuro(c.commissionExpected)})</span> : '—'
    },
    { key: 'mandateChannel', label: tr('Mandato / canale'), defaultVisible: false, sortValue: (c) => c.mandateChannel || '', render: (c) => channelLabel(c.mandateChannel) },
    { key: 'agentName', label: tr('Agente'), defaultVisible: false, className: 'text-slate-600', sortValue: (c) => c.agentName || '', render: (c) => c.agentName || '—' },
    { key: 'notes', label: tr('Note'), defaultVisible: false, className: 'text-slate-600 max-w-[240px] truncate', sortValue: (c) => c.notes || '', render: (c) => <span title={c.notes || ''}>{c.notes || '—'}</span> }
  ], []);
  const table = useDataTable({ rows: filtered, columns, rowKey: (c) => c.id, persistKey: 'contracts', defaultSort: { key: 'expiryDate' } });
  const sorted = table.rows;

  // Modifica rapida nel pannello laterale (lotto v13): l'elenco resta visibile e filtrato sotto
  const [savingEdit, setSavingEdit] = useState(false);
  const editSnap = useFormSnapshot('contract-quick-edit', editing, { enabled: editing != null });
  useEffect(() => { if (editing) editSnap.markSaved(); }, [editing?.id]);
  const closeEdit = async () => {
    if (editSnap.dirty && !(await confirm({ title: tr('Modifiche non salvate'), message: tr('Chiudendo il pannello le modifiche alla pratica vanno perse.'), confirmLabel: tr('Chiudi senza salvare'), danger: true }))) return;
    setEditing(null);
  };
  const setE = <F extends keyof ContractRow>(k: F, v: ContractRow[F]) => setEditing((p) => (p ? { ...p, [k]: v } : p));

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editing) return;
    setSavingEdit(true);
    try {
      await api(`/api/contracts/${editing.id}`, {
        method: 'PUT',
        body: JSON.stringify({
          status: editing.status,
          activationDate: editing.activationDate,
          durationMonths: editing.durationMonths,
          expiryDate: editing.expiryDate,
          commissionPaid: editing.commissionPaid,
          commissionExpected: editing.commissionExpected,
          paymentDate: editing.paymentDate,
          notes: editing.notes
        })
      });
      editSnap.markSaved();
      setEditing(null);
      toast.success(tr('Pratica aggiornata.'));
      await load();
    } catch (ex) {
      toast.error(tr('Pratica non salvata: {{message}}', { message: (ex as Error).message }));
    } finally {
      setSavingEdit(false);
    }
  };

  // Solo le pratiche selezionate ancora visibili con i filtri correnti
  const visibleIds = useMemo(() => sorted.map((c) => c.id), [sorted]);
  const selectedVisible = useMemo(() => visibleIds.filter((id) => selected.has(id)), [visibleIds, selected]);
  const mandateText = (m: MandateOption) => `${canAll && m.userName ? `${m.userName} · ` : ''}${m.label}${m.status !== 'ATTIVO' ? ` (${m.status.toLowerCase()})` : ''}`;

  const runBulk = async (unlink: boolean) => {
    const ids = selectedVisible;
    if (ids.length === 0) return;
    const m = mandates.find((x) => String(x.id) === bulkMandate);
    if (!unlink && !m) { toast.error(tr('Scegli il mandato a cui collegare le pratiche.')); return; }
    const question = unlink
      ? tr('Scollegare {{n}} pratiche dal loro mandato? Il nome del canale resta scritto sulla pratica.', { n: ids.length })
      : tr('Collegare {{n}} pratiche al mandato "{{m}}"? Le pratiche di altri agenti vengono saltate.', { n: ids.length, m: mandateText(m!) });
    if (!(await confirm(question))) return;
    setBulkBusy(true);
    try {
      const r = await api<{ updated: number; skippedOtherAgent: number; skippedNotFound: number }>('/api/contracts/bulk-mandate', {
        method: 'POST',
        body: JSON.stringify({ contractIds: ids, mandateId: unlink ? null : m!.id })
      });
      const skipped = [
        r.skippedOtherAgent ? tr('{{skippedOtherAgent}} saltate perché di un altro agente', { skippedOtherAgent: r.skippedOtherAgent }) : '',
        r.skippedNotFound ? tr('{{skippedNotFound}} non trovate', { skippedNotFound: r.skippedNotFound }) : ''
      ].filter(Boolean).join(', ');
      toast.success(tr('{{updated}} pratiche {{v}}.{{v2}}', { updated: r.updated, v: unlink ? tr('scollegate') : tr('collegate a "{{label}}"', { label: m!.label }), v2: skipped ? ` ${skipped}.` : '' }));
      setSelected(new Set());
      await load();
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBulkBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-xs text-slate-500">{tr('{{n}} pratiche trovate', { n: sorted.length })}</p>
        </div>
        <div className="flex gap-2">
          <button onClick={() => apiDownloadBlob('/api/io/export/xlsx', {}, 'wattly_export.xlsx')} className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold cursor-pointer">
            <FileSpreadsheet className="w-4 h-4" /> {tr('Export Excel (.xlsx)')}
          </button>
          <button onClick={() => apiDownloadBlob('/api/io/export/csv', {}, 'wattly_scadenze.csv')} className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-white border border-slate-300 hover:bg-slate-50 text-slate-700 text-xs font-bold cursor-pointer">
            <Download className="w-4 h-4" /> {tr('Export CSV')}
          </button>
        </div>
      </div>

      <FilterBar
        search={{ value: q, onChange: setQ, placeholder: tr('Cerca cliente, fornitore, offerta, POD/PDR, indirizzo, cod. pratica...'), label: tr('Cerca pratiche') }}
        filters={filters}
        resultCount={sorted.length}
        onReset={resetFilters}
      >
        <ColumnPicker cols={table.cols} />
      </FilterBar>

      <SidePanel
        open={editing != null}
        title={tr('Modifica rapida pratica')}
        subtitle={editing ? `${editing.clientName} — ${editing.supplierName}${editing.offerName ? ` · ${editing.offerName}` : ''}` : undefined}
        onClose={closeEdit}
        footer={
          <>
            <Button onClick={closeEdit} disabled={savingEdit}>{tr('Annulla')}</Button>
            <Button type="submit" form="contract-quick-edit" variant="primary" loading={savingEdit} disabled={!editSnap.dirty}>{tr('Salva')}</Button>
          </>
        }
      >
        {editing && (
          <form id="contract-quick-edit" onSubmit={handleSaveEdit} className="space-y-3">
            <div className="grid grid-cols-2 gap-3">
              <label className="col-span-2 font-bold text-slate-600">{tr('Stato')}
                <select value={editing.status} onChange={(e) => setE('status', e.target.value)} className={`${editInput} mt-1`}>
                  {CONTRACT_STATUSES.map((s) => <option key={s} value={s}>{statusLabel(s)}</option>)}
                </select>
              </label>
              <label className="font-bold text-slate-600">{tr('Data attivazione')}
                <input type="date" value={editing.activationDate || ''} onChange={(e) => setE('activationDate', e.target.value || null)} className={`${editInput} mt-1`} />
              </label>
              <label className="font-bold text-slate-600">{tr('Durata (mesi)')}
                <input type="number" min={0} value={editing.durationMonths ?? ''} onChange={(e) => setE('durationMonths', e.target.value ? Number(e.target.value) : null)} className={`${editInput} mt-1`} />
              </label>
              <label className="font-bold text-slate-600">{tr('Scadenza CE')}
                <input type="date" value={editing.expiryDate || ''} onChange={(e) => setE('expiryDate', e.target.value || null)} className={`${editInput} mt-1`} />
              </label>
              <div />
              <label className="font-bold text-slate-600">{tr('Provvigione attesa €')}
                <input type="number" step="0.01" value={editing.commissionExpected ?? ''} onChange={(e) => setE('commissionExpected', e.target.value ? Number(e.target.value) : null)} className={`${editInput} mt-1`} />
              </label>
              <label className="font-bold text-slate-600">{tr('Provvigione pagata €')}
                <input type="number" step="0.01" value={editing.commissionPaid ?? ''} onChange={(e) => setE('commissionPaid', e.target.value ? Number(e.target.value) : null)} className={`${editInput} mt-1`} />
              </label>
              <label className="font-bold text-slate-600">{tr('Data pagamento')}
                <input type="date" value={editing.paymentDate || ''} onChange={(e) => setE('paymentDate', e.target.value || null)} className={`${editInput} mt-1`} />
              </label>
              <label className="col-span-2 font-bold text-slate-600">{tr('Note')}
                <textarea rows={4} value={editing.notes || ''} onChange={(e) => setE('notes', e.target.value)} className={`${editInput} mt-1 font-normal`} />
              </label>
            </div>
            <div className="text-slate-500 space-y-0.5 pt-2 border-t border-slate-100">
              <div>{tr(editing.commodity)} ({editing.priceType}){editing.podPdr ? ` · ${editing.podPdr}` : ''}</div>
              {editing.supplyAddress && <div>{editing.supplyAddress}</div>}
              {editing.mandateChannel && <div>{tr('Mandato / canale: {{mandateChannel}}', { mandateChannel: channelLabel(editing.mandateChannel) })}</div>}
              <Link to={`/clienti/${editing.clientId}/pratiche`} className="inline-block font-bold text-sky-800 hover:underline">{tr('Apri la scheda del cliente')}</Link>
            </div>
          </form>
        )}
      </SidePanel>

      {selectedVisible.length > 0 && (
        <div className="sticky top-0 z-20 bg-sky-50 border border-sky-200 rounded-xl p-3 flex flex-wrap items-center gap-2 text-xs shadow-sm">
          <span className="font-bold text-sky-900">{tr('{{n}} pratiche selezionate', { n: selectedVisible.length })}</span>
          <select value={bulkMandate} onChange={(e) => setBulkMandate(e.target.value)} aria-label={tr('Mandato a cui collegare')} className="border border-slate-300 rounded-lg px-2.5 py-1.5 bg-white min-w-[220px]">
            <option value="">{tr('Scegli il mandato…')}</option>
            {mandates.map((m) => <option key={m.id} value={m.id}>{mandateText(m)}</option>)}
          </select>
          <button type="button" disabled={bulkBusy || !bulkMandate} onClick={() => runBulk(false)} className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-sky-800 hover:bg-sky-900 disabled:bg-slate-300 text-white font-bold cursor-pointer">
            <Link2 className="w-3.5 h-3.5" /> {tr('Collega al mandato')}
          </button>
          <button type="button" disabled={bulkBusy} onClick={() => runBulk(true)} className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 font-bold text-slate-700 cursor-pointer">
            <Unlink className="w-3.5 h-3.5" /> {tr('Scollega')}
          </button>
          <button type="button" onClick={() => setSelected(new Set())} className="ml-auto px-3 py-1.5 rounded-lg text-slate-600 hover:underline cursor-pointer">{tr('Annulla selezione')}</button>
          {mandates.length === 0 && <span className="w-full text-slate-600">{tr('Nessun mandato attivo: aggiungilo in')} <Link to="/impostazioni/mandati" className="font-bold text-sky-800 underline">{tr('Impostazioni → Mandati e agenzie')}</Link>.</span>}
        </div>
      )}

      {loadError ? <LoadError message={loadError} onRetry={load} /> : <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
        <DataTable
          table={table}
          loading={loading}
          caption={tr('Pratiche')}
          selection={{ selected, onChange: (s) => setSelected(s as Set<number>), label: (c) => tr('Seleziona la pratica di {{clientName}}', { clientName: c.clientName }) }}
          rowActions={(c) => <button type="button" onClick={() => setEditing(c)} className="px-2.5 py-1 rounded border border-slate-300 hover:bg-slate-100 font-semibold cursor-pointer">{tr('Modifica')}</button>}
          empty={filtersActive ? (
            <EmptyState
              title={tr('Nessuna pratica con questa ricerca o questi filtri')}
              action={<button type="button" onClick={resetFilters} className="inline-flex items-center gap-1 px-3 py-2 rounded-lg border border-slate-300 hover:bg-slate-50 text-slate-700 font-semibold cursor-pointer"><RotateCcw className="w-3.5 h-3.5" /> {tr('Togli i filtri')}</button>}
            />
          ) : (
            <EmptyState
              title={tr('Ancora nessuna pratica')}
              description={tr('Le pratiche si aggiungono dalla scheda del cliente (scheda Pratiche), arrivano dall\'import Excel/CSV oppure dal portale dell\'agenzia, se collegato.')}
              action={<Link to="/clienti" className="inline-flex items-center gap-1 px-3 py-2 rounded-lg bg-sky-800 hover:bg-sky-900 text-white font-bold">{tr('Vai ai clienti')}</Link>}
            />
          )}
        />
      </div>}
    </div>
  );
}
