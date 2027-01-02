import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { RotateCcw } from 'lucide-react';
import { api, can } from '../../api/client';
import { useAuth } from '../../context/AuthContext';
import { useAgentView } from '../../context/AgentViewContext';
import { useRememberedFilter } from '../../context/PreferencesContext';
import { consentOf, ContactBar } from '../../components/records/ContactLinks';
import { LastContact } from '../../components/records/ContactOutcome';
import { ColumnPicker } from '../../components/ui/ColumnPicker';
import { EndingRecords, type EndingRecordsData } from '../../components/records/EndingRecords';
import { OWN_FILTERS } from '../../components/layout/TabHub';
import { Button, choiceClass, buttonClass, DataTable, TableExport, EmptyState, FilterBar, LoadError, useDataTable, type DataColumn, type FilterDef, cardClass } from '../../components/ui';
import { hasSource, sourceFilter } from '../../lib/contract-source';
import { usePortal } from '../../context/PortalContext';
import { daysUntil } from '../../lib/format';
import { contractColumns, ContractEditPanel, type ContractRow } from './shared';
import { BulkMandate } from './BulkMandate';
import { tr } from '../../i18n';
import { useLatest } from '../../lib/useLatest';
import { isPutOff } from '@shared/callbacks';
import { localDay } from '@shared/local-day';

/**
 * Ordine delle scadenze: da oggi in avanti la più vicina in alto; quelle già passate in fondo,
 * dalla più recente alla più vecchia.
 */
const expiryOrder = (c: ContractRow) => {
  const days = daysUntil(c.expiryDate) ?? 0;
  return days >= 0 ? days : 100000 - days;
};
const columnsFor = (warnDays: number) => {
  const all: Array<DataColumn<ContractRow, ReturnType<typeof contractColumns>[number]['key'] | 'lastContact'>> = [...contractColumns(warnDays), {
    key: 'lastContact', label: tr('Ultimo contatto'), className: 'whitespace-nowrap', sortValue: (c) => c.lastContactDate || '',
    render: (c) => <LastContact date={c.lastContactDate} outcome={c.lastContactOutcome} callbackDate={c.callbackDate} />
  }];
  return ['expiryDate', 'clientName', 'commodity', 'supplierName', 'lastContact', 'supplyAddress', 'status', 'signDate', 'operationType', 'mandateChannel', 'agentName', 'notes'].map((k) => {
    const col = all.find((c) => c.key === k)!;
    if (k === 'expiryDate') return { ...col, className: 'whitespace-nowrap', sortValue: expiryOrder };
    // Qui ci sono solo forniture attive o scadute: lo dice già la data
    return k === 'signDate' || k === 'status' ? { ...col, defaultVisible: false } : col;
  });
};

/** `contact`: da ricontattare adesso, gli stessi di Oggi e del menu; `due`: tutte quelle entro il preavviso, comprese le rimandate da un richiamo. */
type Range = '' | 'contact' | 'due' | '30' | '90' | 'expired';

/** Pratiche → Scadenze: solo le forniture attive o scadute con una data di scadenza. Il resto sta in Elenco. */
export function ExpiriesPage() {
  const { user } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();
  const asked = searchParams.get('filter') || '';
  const range = (['contact', 'due', '30', '90', 'expired'].includes(asked) ? asked : '') as Range;
  const setRange = (r: Range) => setSearchParams(r ? { filter: r } : {}, { replace: true, state: OWN_FILTERS });

  const [contracts, setContracts] = useState<ContractRow[]>([]);
  const [ending, setEnding] = useState<EndingRecordsData>({});
  const [warnDays, setWarnDays] = useState(120);
  const columns = useMemo(() => columnsFor(warnDays), [warnDays]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [editing, setEditing] = useState<ContractRow | null>(null);
  const [q, setQ] = useState('');
  // Da un link di Oggi si vede tutto ciò che promette: i filtri ricordati restano da parte per questa visita
  const [fromLink] = useState(asked ? '' : null);
  const [supplier, setSupplier] = useRememberedFilter('expiries.supplier', fromLink);
  const [commodity, setCommodity] = useRememberedFilter('expiries.commodity', fromLink);
  const [source, setSource] = useRememberedFilter('expiries.source', fromLink);
  const { hasPortals } = usePortal();
  const { narrowed } = useAgentView();
  const [savedAgent, setAgent] = useRememberedFilter('expiries.agent', fromLink);
  const agent = narrowed ? '' : savedAgent;

  const start = useLatest();
  const load = useCallback(async () => {
    const isLast = start();
    try {
      const r = await api<{ contracts: ContractRow[]; expiryWarningDays: number } & EndingRecordsData>('/api/contracts?onlySchedule=1');
      if (!isLast()) return;
      setContracts(r.contracts);
      setWarnDays(r.expiryWarningDays);
      setEnding({ mandates: r.mandates, recordFiles: r.recordFiles });
      setLoadError('');
    } catch (e) {
      if (isLast()) setLoadError((e as Error).message);
    } finally {
      if (isLast()) setLoading(false);
    }
  }, [start]);
  useEffect(() => { void load(); }, [load]);

  const names = (pick: (c: ContractRow) => string | null) =>
    [...new Set(contracts.map(pick).filter((v): v is string => Boolean(v)))].sort((a, b) => a.localeCompare(b, 'it')).map((v) => ({ value: v, label: v }));
  const filters: FilterDef[] = [
    { key: 'supplier', label: tr('Fornitore'), value: supplier, onChange: setSupplier, allLabel: tr('Tutti i fornitori'), primary: true, options: names((c) => c.supplierName) },
    { key: 'commodity', label: tr('Fornitura'), value: commodity, onChange: setCommodity, allLabel: tr('Luce + Gas + Dual'), primary: true, options: [{ value: 'LUCE', label: tr('Solo LUCE') }, { value: 'GAS', label: tr('Solo GAS') }, { value: 'DUAL', label: tr('Solo DUAL') }] },
    ...sourceFilter(contracts, source, setSource, hasPortals),
    ...((can(user, 'clients.all') && !narrowed) || agent ? [{ key: 'agent', label: tr('Agente'), value: agent, onChange: setAgent, allLabel: tr('Tutti gli agenti'), options: names((c) => c.agentName) }] : [])
  ];

  const found = useMemo(() => {
    const n = q.trim().toLowerCase();
    return contracts.filter((c) =>
      (!supplier || c.supplierName === supplier) && (!commodity || c.commodity === commodity) && (!agent || c.agentName === agent) && (!hasPortals || hasSource(c, source)) &&
      (!n || [c.clientName, c.supplierName, c.offerName, c.podPdr, c.supplyAddress, c.crmContractCode].some((v) => (v || '').toLowerCase().includes(n))));
  }, [contracts, q, supplier, commodity, agent, source, hasPortals]);

  const inRange = useCallback((c: ContractRow, r: Range) => {
    const d = daysUntil(c.expiryDate) ?? 0;
    return r === '' ? true : r === 'expired' ? d < 0 : r === 'due' ? d <= warnDays : r === 'contact' ? d <= warnDays && !isPutOff(c.expiryDate, c.callbackDate, localDay()) : d >= 0 && d <= Number(r);
  }, [warnDays]);
  const rows = useMemo(() => found.filter((c) => inRange(c, range)), [found, range, inRange]);
  const ranges: Array<{ key: Range; label: string }> = [
    { key: '', label: tr('Tutte') },
    { key: 'contact', label: tr('Da ricontattare') },
    { key: 'due', label: tr('Scadute o entro {{n}} giorni', { n: warnDays }) },
    { key: '30', label: tr('Entro 30 giorni') },
    { key: '90', label: tr('Entro 90 giorni') },
    { key: 'expired', label: tr('Già scadute') }
  ];

  const table = useDataTable({ rows, columns, rowKey: (c) => c.id, persistKey: 'expiries', defaultSort: { key: 'expiryDate' } });
  const reset = () => { setQ(''); setSupplier(''); setCommodity(''); setAgent(''); setSource(''); setRange(''); };

  return (
    <div className="space-y-4">
      <EndingRecords {...ending} />
      <div className="flex flex-wrap items-center gap-2" role="group" aria-label={tr('Periodo di scadenza')}>
        {ranges.map((r) => (
          <button
            key={r.key || 'all'}
            type="button"
            aria-pressed={range === r.key}
            title={r.key === 'contact' ? tr('Già scadute o in scadenza entro {{n}} giorni, senza quelle rimandate a un richiamo', { n: warnDays }) : undefined}
            onClick={() => setRange(r.key)}
            className={choiceClass(range === r.key)}
          >
            {r.label} <span className="ml-1 font-normal tabular-nums">{found.filter((c) => inRange(c, r.key)).length}</span>
          </button>
        ))}
      </div>

      <FilterBar
        compact
        search={{ value: q, onChange: setQ, placeholder: tr('Cerca cliente, fornitore, offerta, POD/PDR, indirizzo, cod. pratica...'), label: tr('Cerca scadenze') }}
        filters={filters}
        resultCount={rows.length}
        onReset={reset}
      >
        <ColumnPicker cols={table.cols} /><TableExport table={table} name={tr('Scadenze')} />
      </FilterBar>

      <ContractEditPanel contract={editing} onClose={() => setEditing(null)} onSaved={load} />

      {loadError ? <LoadError message={loadError} onRetry={() => void load()} /> : <div className={`${cardClass} overflow-clip`}>
        <DataTable
          table={table}
          loading={loading}
          caption={tr('Scadenze')}
          bulkActions={(chosen, clear) => <BulkMandate ids={chosen.map((c) => c.id)} onDone={load} clear={clear} />}
          rowActions={(c) => (
            <span className="inline-flex max-md:flex-wrap items-center justify-end gap-x-2">
              <ContactBar clientId={c.clientId} contractId={c.id} onLogged={() => void load()} name={c.clientName} consent={consentOf(c)} phone={c.contactPhone} landline={c.contactLandline} email={c.contactEmail} />
              <Button onClick={() => setEditing(c)} variant="link" className="max-md:p-2">{tr('Modifica')}</Button>
            </span>
          )}
          empty={contracts.length > 0 ? (
            <EmptyState
              title={tr('Nessuna scadenza con questa ricerca o questi filtri')}
              action={<Button onClick={reset}><RotateCcw className="w-3.5 h-3.5" /> {tr('Togli i filtri')}</Button>}
            />
          ) : (
            <EmptyState
              title={tr('Nessuna scadenza')}
              description={tr('Qui compaiono le forniture attive o scadute con una data di scadenza. Le altre pratiche sono in «Elenco».')}
              action={<Link to="/pratiche" className={buttonClass('primary')}>{tr('Vai alle pratiche')}</Link>}
            />
          )}
        />
      </div>}
    </div>
  );
}
