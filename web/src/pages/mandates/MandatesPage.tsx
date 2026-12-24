import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { ExternalLink, Handshake, Paperclip, Pencil, Plug, Plus, Trash2 } from 'lucide-react';
import { api, can } from '../../api/client';
import { useAuth } from '../../context/AuthContext';
import { useRememberedFilter } from '../../context/PreferencesContext';
import { ColumnPicker } from '../../components/ui/ColumnPicker';
import { useConfirm } from '../../components/ui/ConfirmDialog';
import { Checkbox, Button, CardHeader, cardClass, DataTable, EmptyState, IconButton, Select, useDataTable, useToast, type DataColumn } from '../../components/ui';
import { RecordFilesPanel } from '../../components/files/RecordFiles';
import { MandatePanel } from './forms';
import { useMandateData, type Mandate } from './data';
import { countContracts, fmtDate } from '../../lib/format';
import { tr } from '../../i18n';

const STATUS_LABEL: Record<string, string> = { ATTIVO: tr('Attivo'), SOSPESO: tr('Sospeso'), CESSATO: tr('Cessato') };
const STATUS_TONE: Record<string, string> = {
  ATTIVO: 'bg-emerald-100 text-emerald-800',
  SOSPESO: 'bg-amber-100 text-amber-800',
  CESSATO: 'bg-slate-200 text-slate-600'
};
type MCol = 'agent' | 'label' | 'suppliers' | 'code' | 'period' | 'status' | 'modules';

/** Mandati e portali → Mandati: con chi lavora ogni agente. */
export function MandatesPage() {
  const confirm = useConfirm();
  const toast = useToast();
  const { user } = useAuth();
  const canAll = can(user, 'mandates.manage');
  const { mandates, portals, suppliers, users, loading, reload } = useMandateData();
  const [savedAgent, setAgentFilter] = useRememberedFilter('mandates.agent');
  const [ceasedPref, setCeasedPref] = useRememberedFilter('mandates.ceased');
  const showCeased = ceasedPref === '1';
  // Un agente ricordato ma non più in elenco non deve nascondere i mandati senza dirlo
  const agentFilter = canAll && users.length > 1 && users.some((u) => String(u.id) === savedAgent) ? savedAgent : '';
  const [edit, setEdit] = useState<Mandate | 'new' | null>(null);
  const [docs, setDocs] = useState<Mandate | null>(null);

  const visible = useMemo(
    () => mandates.filter((m) => (showCeased || m.status !== 'CESSATO') && (!agentFilter || String(m.userId) === agentFilter)),
    [mandates, showCeased, agentFilter]
  );
  const toConfigure = suppliers.filter((s) => s.mandateToConfigure).map((s) => s.name);
  const ceased = mandates.filter((m) => m.status === 'CESSATO').length;

  const remove = async (m: Mandate) => {
    if (!(await confirm({
      title: tr('Eliminare il mandato "{{label}}"{{v}}?', { label: m.label, v: canAll && m.userName ? tr(' di {{userName}}', { userName: m.userName }) : '' }),
      message: m.plans ? tr('Viene eliminato anche il suo piano provvigionale (importi inseriti: {{plans}}).', { plans: m.plans }) : undefined,
      confirmLabel: tr('Elimina'), danger: true
    }))) return;
    try { await api(`/api/mandates/${m.id}`, { method: 'DELETE' }); await reload(); } catch (e) { toast.error((e as Error).message); }
  };

  const portalLink = (m: Mandate) => {
    const p = portals.find((x) => x.id === m.portalId);
    if (!m.portalSync) return p && <a href={p.baseUrl} target="_blank" rel="noreferrer" className="flex items-center gap-1 text-brand hover:underline"><ExternalLink className="w-3.5 h-3.5" aria-hidden="true" /> {tr('Apri {{name}}', { name: p.name })}</a>;
    if (m.portalLinked) return <span className="flex items-center gap-1 text-emerald-700"><Plug className="w-3.5 h-3.5" aria-hidden="true" /> {tr('Portale collegato')}</span>;
    return m.userId === user?.id
      ? <Link to="/mandati/accessi" className="flex items-center gap-1 text-amber-700 hover:underline"><Plug className="w-3.5 h-3.5" aria-hidden="true" /> {tr('Collega il portale')}</Link>
      : <span className="flex items-center gap-1 text-muted"><Plug className="w-3.5 h-3.5" aria-hidden="true" /> {tr('Portale non collegato')}</span>;
  };

  const columns: DataColumn<Mandate, MCol>[] = [
    { key: 'agent', label: tr('Agente'), defaultVisible: canAll, className: 'font-medium', sortValue: (m) => m.userName || '', render: (m) => m.userName },
    {
      key: 'label', label: tr('Mandato'), primary: true, required: true, sortValue: (m) => m.label,
      render: (m) => <><div className="font-semibold text-slate-900">{m.label}</div><div className="text-muted">{m.kind === 'DIRETTO' ? tr('Mandato diretto') : tr('Tramite agenzia / terzista')}</div></>
    },
    { key: 'suppliers', label: tr('Fornitori'), className: 'max-w-xs', render: (m) => (m.suppliers.length ? m.suppliers.map((s) => s.name).join(', ') : <span className="text-muted">{tr('tutti')}</span>) },
    { key: 'code', label: tr('Codici'), className: 'font-mono', sortValue: (m) => m.agentCode || '', render: (m) => m.agentCode || '—' },
    { key: 'period', label: tr('Periodo'), className: 'whitespace-nowrap', sortValue: (m) => m.startDate || '', render: (m) => <>{fmtDate(m.startDate)}{m.endDate ? ` → ${fmtDate(m.endDate)}` : ''}</> },
    { key: 'status', label: tr('Stato'), sortValue: (m) => m.status, render: (m) => <span className={`px-2 py-0.5 rounded text-xs font-medium ${STATUS_TONE[m.status]}`}>{STATUS_LABEL[m.status]}</span> },
    {
      key: 'modules', label: tr('Collegati'), className: 'space-y-1', sortValue: (m) => m.contracts,
      render: (m) => (
        <>
          <Link to={`/pratiche/contratti?canale=${encodeURIComponent(m.label)}`} className="block text-brand hover:underline">{countContracts(m.contracts)}</Link>
          {!m.portalSync && m.status !== 'CESSATO' && <Link to="/provvigioni/mandati" className="block text-brand hover:underline">{m.plans ? tr('Piano provvigionale ({{plans}})', { plans: m.plans }) : tr('Aggiungi il piano provvigionale')}</Link>}
          {m.portalId && portalLink(m)}
        </>
      )
    }
  ];
  const table = useDataTable({ rows: visible, columns, rowKey: (m) => m.id, persistKey: 'mandates', defaultSort: { key: canAll ? 'agent' : 'label' } });
  const add = <Button onClick={() => setEdit('new')} variant="primary"><Plus className="w-4 h-4" /> {tr('Nuovo mandato')}</Button>;

  return (
    <div className={`${cardClass} overflow-hidden text-xs`}>
      <CardHeader
        icon={<Handshake className="w-4 h-4 text-brand" aria-hidden="true" />}
        title={canAll ? tr('Mandati degli agenti') : tr('I miei mandati')}
        info={tr('Un mandato è diretto con un fornitore oppure tramite un\'agenzia che ne offre più d\'uno. Ogni pratica si collega al mandato con cui è stata firmata.')}
        actions={
          <>
            {canAll && users.length > 1 && (
              <Select aria-label={tr('Agente')} value={agentFilter} onChange={(e) => setAgentFilter(e.target.value)} className="w-auto">
                <option value="">{tr('Tutti gli utenti')}</option>
                {users.map((u) => <option key={u.id} value={u.id}>{u.fullName}</option>)}
              </Select>
            )}
            {ceased > 0 && <Checkbox checked={showCeased} onChange={(e) => setCeasedPref(e.target.checked ? '1' : '')} className="gap-1 text-slate-600">{tr('mostra cessati')} ({ceased})</Checkbox>}
            {visible.length > 0 && <ColumnPicker cols={table.cols} />}
            {visible.length > 0 && add}
          </>
        }
      />
      <DataTable
        table={table}
        loading={loading}
        caption={tr('Mandati')}
        rowActions={(m) => (
          <>
            <IconButton onClick={() => setEdit(m)} title={tr('Modifica')} label={tr('Modifica {{label}}', { label: m.label })}><Pencil className="w-4 h-4" /></IconButton>
            <IconButton onClick={() => setDocs(m)} title={tr('Documenti')} label={tr('Documenti di {{name}}', { name: m.label })}><Paperclip className="w-4 h-4" /></IconButton>
            {m.contracts === 0 && <IconButton onClick={() => remove(m)} title={tr('Elimina')} label={tr('Elimina {{label}}', { label: m.label })} danger><Trash2 className="w-4 h-4" /></IconButton>}
          </>
        )}
        actionsLabel=""
        empty={<EmptyState title={tr('Nessun mandato')} description={tr('Aggiungi le agenzie o i fornitori con cui lavori.')} action={add} />}
      />
      {!loading && toConfigure.length > 0 && (
        <p className="px-4 py-3 border-t border-line text-slate-700"><span className="font-semibold">{tr('Fornitori con mandato da configurare:')}</span> {toConfigure.join(', ')}</p>
      )}
      {docs && <RecordFilesPanel owner="mandate" ownerId={docs.id} name={docs.label} canEdit onClose={() => setDocs(null)} />}
      {edit && <MandatePanel key={edit === 'new' ? 'new' : edit.id} m={edit === 'new' ? null : edit} onClose={() => setEdit(null)} />}
    </div>
  );
}
