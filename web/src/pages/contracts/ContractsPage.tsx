import { useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Link2, RefreshCw, RotateCcw, Unlink } from 'lucide-react';
import { api, can } from '../../api/client';
import { ListActions } from '../../components/records/ListActions';
import { ReversalNotice } from '../../components/records/ReversalNotice';
import { useRememberedFilter } from '../../context/PreferencesContext';
import { channelLabel, CONTRACT_STATUSES, isNoMandate, operationLabel, PRICE_TYPES, statusLabel } from '../../components/records/StatusBadge';
import { ColumnPicker } from '../../components/ui/ColumnPicker';
import { HubHeader } from '../../components/layout/TabHub';
import { useConfirm } from '../../components/ui/ConfirmDialog';
import { useAuth } from '../../context/AuthContext';
import { useAgentView } from '../../context/AgentViewContext';
import { Button, DataTable, TableExport, EmptyState, FilterBar, LoadError, Select, useDataTable, useToast, type FilterDef, cardClass } from '../../components/ui';
import { contractColumns, ContractEditPanel, NO_MANDATE, type ContractRow } from './shared';
import { NewContractButton } from './NewContractDialog';
import { countContracts } from '../../lib/format';
import { hasSource, sourceFilter } from '../../lib/contract-source';
import { useLatest } from '../../lib/useLatest';
import { usePortal } from '../../context/PortalContext';
import { tr } from '../../i18n';

interface MandateOption { id: number; userId: number; userName: string | null; label: string; status: string }

/** Colonne visibili in partenza: qui conta la data di stipula. */
const columnsFor = (warnDays: number) => {
  const all = contractColumns(warnDays);
  return ['signDate', 'clientName', 'commodity', 'supplyAddress', 'supplierName', 'operationType', 'status', 'expiryDate', 'commission', 'mandateChannel', 'agentName', 'notes']
    .map((k) => all.find((c) => c.key === k)!);
};

/** Pratiche → Elenco: tutte le pratiche in archivio, dalla più recente. Le scadenze hanno la loro pagina (ExpiriesPage). */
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
  const [source, setSource] = useRememberedFilter('contracts.source', linked());
  const { narrowed } = useAgentView();
  const [savedAgent, setAgentFilter] = useRememberedFilter('contracts.agent', linked());
  const agentFilter = narrowed ? '' : savedAgent;
  const [savedChannel, setChannelFilter] = useRememberedFilter('contracts.channel', linked('canale'));
  const channelFilter = isNoMandate(savedChannel) ? NO_MANDATE : savedChannel;
  const [warnDays, setWarnDays] = useState(120);
  const columns = useMemo(() => columnsFor(warnDays), [warnDays]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const start = useLatest();
  const [editing, setEditing] = useState<ContractRow | null>(null);
  const confirm = useConfirm();
  const toast = useToast();
  const { user } = useAuth();
  const { hasPortals } = usePortal();
  const canAll = can(user, 'clients.all');
  // Collegamento in blocco al mandato (lotto v10, 5I.3)
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [mandates, setMandates] = useState<MandateOption[]>([]);
  const [bulkMandate, setBulkMandate] = useState('');
  const [bulkBusy, setBulkBusy] = useState(false);

  useEffect(() => {
    api<{ mandates: MandateOption[] }>('/api/mandates/choices').then((r) => setMandates(r.mandates)).catch(() => setMandates([]));
  }, []);

  const load = async () => {
    const isLast = start();
    setLoading(true);
    try {
      const qs = new URLSearchParams();
      if (q.trim()) qs.set('q', q.trim());
      if (status) qs.set('status', status);
      if (commodity) qs.set('commodity', commodity);
      if (modeFilter === 'pending') qs.set('onlyPending', '1');
      const res = await api<{ contracts: ContractRow[]; expiryWarningDays: number }>(`/api/contracts?${qs.toString()}`);
      if (!isLast()) return;
      setContracts(res.contracts);
      setWarnDays(res.expiryWarningDays);
      setLoadError('');
    } catch (e) {
      if (isLast()) setLoadError((e as Error).message);
    } finally {
      if (isLast()) setLoading(false);
    }
  };

  useEffect(() => {
    const t = setTimeout(load, 200);
    return () => clearTimeout(t);
  }, [q, status, commodity, modeFilter]); // eslint-disable-line react-hooks/exhaustive-deps -- load legge solo questi filtri

  const supplierOptions = useMemo(() => {
    const s = new Set<string>();
    for (const c of contracts) if (c.supplierName) s.add(c.supplierName);
    return Array.from(s).sort((a, b) => a.localeCompare(b, 'it'));
  }, [contracts]);

  const channelOptions = useMemo(() => {
    const s = new Set<string>();
    for (const c of contracts) if (c.mandateChannel && !isNoMandate(c.mandateChannel)) s.add(c.mandateChannel);
    return Array.from(s).sort((a, b) => a.localeCompare(b, 'it'));
  }, [contracts]);

  const agentOptions = useMemo(() => {
    const s = new Set<string>();
    for (const c of contracts) if (c.agentName) s.add(c.agentName);
    return Array.from(s).sort((a, b) => a.localeCompare(b, 'it'));
  }, [contracts]);

  const filtersActive = Boolean(q.trim() || status || commodity || modeFilter || supplierFilter || priceTypeFilter || operationFilter || agentFilter || channelFilter || (hasPortals && source));
  const pairs = (list: Array<[string, string]>) => list.map(([value, label]) => ({ value, label }));
  const names = (list: string[]) => list.map((s) => ({ value: s, label: s }));
  const filters: FilterDef[] = [
    {
      key: 'mode', label: tr('Attivazione'), value: modeFilter, onChange: setModeFilter, allLabel: tr('Attivate e non'), primary: true,
      options: pairs([['pending', tr('In attesa di attivazione')]])
    },
    { key: 'status', label: tr('Stato'), value: status, onChange: setStatus, allLabel: tr('Tutti gli stati'), primary: true, options: CONTRACT_STATUSES.map((s) => ({ value: s, label: statusLabel(s) })) },
    { key: 'supplier', label: tr('Fornitore'), value: supplierFilter, onChange: setSupplierFilter, allLabel: tr('Tutti i fornitori'), primary: true, options: names(supplierOptions) },
    { key: 'commodity', label: tr('Fornitura'), value: commodity, onChange: setCommodity, allLabel: tr('Luce + Gas + Dual'), options: pairs([['LUCE', tr('Solo LUCE')], ['GAS', tr('Solo GAS')], ['DUAL', tr('Solo DUAL')]]) },
    {
      key: 'priceType', label: tr('Tipo prezzo'), value: priceTypeFilter, onChange: setPriceTypeFilter, allLabel: tr('Tutti i tipi prezzo'),
      options: pairs(PRICE_TYPES)
    },
    {
      key: 'operation', label: tr('Operazione'), value: operationFilter, onChange: setOperationFilter, allLabel: tr('Tutte le operazioni'),
      options: ['SWITCH', 'VOLTURA', 'SUBENTRO', 'PRIMA_ATTIVAZIONE', 'RINNOVO'].map((o) => ({ value: o, label: operationLabel(o) }))
    },
    {
      key: 'channel', label: tr('Mandato'), value: channelFilter, onChange: setChannelFilter, allLabel: tr('Tutti i mandati'),
      options: [{ value: NO_MANDATE, label: tr('Senza mandato collegato') }, ...channelOptions.map((a) => ({ value: a, label: channelLabel(a) }))]
    },
    ...sourceFilter(contracts, source, setSource, hasPortals),
    ...(narrowed ? [] : [{ key: 'agent', label: tr('Agente'), value: agentFilter, onChange: setAgentFilter, allLabel: tr('Tutti gli agenti'), options: names(agentOptions) }])
  ];
  const resetFilters = () => {
    setQ(''); setModeFilter(''); setStatus(''); setCommodity('');
    setSupplierFilter(''); setPriceTypeFilter(''); setOperationFilter(''); setAgentFilter(''); setChannelFilter(''); setSource('');
  };

  const filtered = useMemo(() => {
    return contracts.filter((c) => {
      if (supplierFilter && c.supplierName !== supplierFilter) return false;
      if (priceTypeFilter && (c.priceType || '') !== priceTypeFilter) return false;
      if (operationFilter && (c.operationType || '') !== operationFilter) return false;
      if (hasPortals && !hasSource(c, source)) return false;
      if (agentFilter && (c.agentName || '') !== agentFilter) return false;
      if (channelFilter === NO_MANDATE) { if (c.mandateId != null) return false; }
      else if (channelFilter && (c.mandateChannel || '') !== channelFilter) return false;
      return true;
    });
  }, [contracts, supplierFilter, priceTypeFilter, operationFilter, agentFilter, channelFilter, source, hasPortals]);

  const table = useDataTable({ rows: filtered, columns, rowKey: (c) => c.id, persistKey: 'contracts', defaultSort: { key: 'signDate', dir: 'desc' } });
  const sorted = table.rows;

  // Solo le pratiche selezionate ancora visibili con i filtri correnti
  const visibleIds = useMemo(() => sorted.map((c) => c.id), [sorted]);
  const selectedVisible = useMemo(() => visibleIds.filter((id) => selected.has(id)), [visibleIds, selected]);
  const mandateText = (m: MandateOption) => `${canAll && !narrowed && m.userName ? `${m.userName} · ` : ''}${m.label}${m.status !== 'ATTIVO' ? ` (${m.status.toLowerCase()})` : ''}`;

  const runBulk = async (unlink: boolean) => {
    const ids = selectedVisible;
    if (ids.length === 0) return;
    const m = mandates.find((x) => String(x.id) === bulkMandate);
    if (!unlink && !m) { toast.error(tr('Scegli il mandato a cui collegare le pratiche.')); return; }
    const question = unlink
      ? (ids.length === 1 ? tr('Scollegare 1 pratica dal suo mandato? Il nome del canale resta scritto sulla pratica.') : tr('Scollegare {{n}} pratiche dal loro mandato? Il nome del canale resta scritto sulla pratica.', { n: ids.length }))
      : tr('Collegare {{contracts}} al mandato "{{m}}"? Le pratiche di altri agenti vengono saltate.', { contracts: countContracts(ids.length), m: mandateText(m!) });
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
      toast.success(tr('{{contracts}} {{v}}.{{v2}}', { contracts: countContracts(r.updated), v: unlink ? (r.updated === 1 ? tr('scollegata') : tr('scollegate')) : r.updated === 1 ? tr('collegata a "{{label}}"', { label: m!.label }) : tr('collegate a "{{label}}"', { label: m!.label }), v2: skipped ? ` ${skipped}.` : '' }));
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
      <HubHeader
        subtitle={countContracts(sorted.length)}
        actions={
          <>
            <ListActions to="/pratiche/aggiorna-da-file" label={tr('Aggiorna da file')} icon={RefreshCw} compact />
            <NewContractButton />
          </>
        }
      />

      <FilterBar
        compact
        search={{ value: q, onChange: setQ, placeholder: tr('Cerca cliente, fornitore, offerta, POD/PDR, indirizzo, cod. pratica...'), label: tr('Cerca pratiche') }}
        filters={filters}
        resultCount={sorted.length}
        onReset={resetFilters}
      >
        <ColumnPicker cols={table.cols} /><TableExport table={table} name={tr('Pratiche')} />
      </FilterBar>

      <ReversalNotice />

      <ContractEditPanel contract={editing} onClose={() => setEditing(null)} onSaved={load} />

      {selectedVisible.length > 0 && (
        <div className="sticky top-under-bar z-20 bg-white border border-brand rounded-lg p-3 flex flex-wrap items-center gap-2 text-xs shadow-sm">
          <span className="font-semibold text-brand-strong">{selectedVisible.length === 1 ? tr('1 pratica selezionata') : tr('{{n}} pratiche selezionate', { n: selectedVisible.length })}</span>
          <Select value={bulkMandate} onChange={(e) => setBulkMandate(e.target.value)} aria-label={tr('Mandato a cui collegare')} className="w-auto min-w-[220px]">
            <option value="">{tr('Scegli il mandato…')}</option>
            {mandates.map((m) => <option key={m.id} value={m.id}>{mandateText(m)}</option>)}
          </Select>
          <Button disabled={bulkBusy || !bulkMandate} onClick={() => runBulk(false)} variant="primary" size="sm">
            <Link2 className="w-3.5 h-3.5" /> {tr('Collega al mandato')}
          </Button>
          <Button disabled={bulkBusy} onClick={() => runBulk(true)} size="sm">
            <Unlink className="w-3.5 h-3.5" /> {tr('Scollega')}
          </Button>
          <Button variant="link" onClick={() => setSelected(new Set())} className="ml-auto px-3 py-1.5 text-slate-600">{tr('Annulla selezione')}</Button>
          {mandates.length === 0 && <span className="w-full text-slate-600">{tr('Nessun mandato attivo: aggiungilo in')} <Link to="/fornitori/mandati" className="font-semibold text-brand underline">{tr('Fornitori e agenzie → Mandati')}</Link>.</span>}
        </div>
      )}

      {loadError ? <LoadError message={loadError} onRetry={load} /> : <div className={`${cardClass} overflow-clip`}>
        <DataTable
          table={table}
          loading={loading}
          caption={tr('Pratiche')}
          selection={{ selected, onChange: (s) => setSelected(s as Set<number>), label: (c) => tr('Seleziona la pratica di {{clientName}}', { clientName: c.clientName }) }}
          rowActions={(c) => <Button onClick={() => setEditing(c)} variant="link" className="max-md:p-2">{tr('Modifica')}</Button>}
          empty={filtersActive ? (
            <EmptyState
              title={tr('Nessuna pratica con questa ricerca o questi filtri')}
              action={<Button onClick={resetFilters}><RotateCcw className="w-3.5 h-3.5" /> {tr('Togli i filtri')}</Button>}
            />
          ) : (
            <EmptyState
              title={tr('Ancora nessuna pratica')}
              description={hasPortals ? tr('Creala con «Nuova pratica», importa un file Excel/CSV oppure collega il portale dell\'agenzia.') : tr('Creala con «Nuova pratica» oppure importa un file Excel/CSV.')}
              action={<NewContractButton />}
            />
          )}
        />
      </div>}
    </div>
  );
}
