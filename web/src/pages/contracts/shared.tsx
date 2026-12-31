import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useFromHere } from '../../context/NavigationTrailContext';
import { Trash2 } from 'lucide-react';
import { api, fieldErrorOf, type FieldError } from '../../api/client';
import { useConfirm } from '../../components/ui/ConfirmDialog';
import { OriginTag } from '../../context/ScopeContext';
import { AddressText } from '../../components/address/AddressMap';
import { SupplierLogo } from '../../components/suppliers/SupplierLogo';
import { CommodityBadge } from '../../components/records/CommodityBadge';
import { channelLabel, operationLabel, priceTypeLabel, StatusBadge } from '../../components/records/StatusBadge';
import { Button, DateText, SidePanel, useFormSnapshot, usePanelClose, useToast, type DataColumn } from '../../components/ui';
import { fmtDate, fmtEuro } from '../../lib/format';
import { usePortal } from '../../context/PortalContext';
import { tr } from '../../i18n';
import { ContractFields, EDITED, NO_CTE_FILE, uploadCte, type ContractOptions, type MandateChoice } from './ContractForm';

/** Riga di /api/contracts, comune a Elenco e Scadenze. */
export interface ContractRow {
  id: number;
  clientId: number;
  supplyPointId: number | null;
  supplierId: number | null;
  koReason: string | null;
  clientName: string;
  clientType: string;
  contactPhone: string | null;
  contactLandline: string | null;
  contactClientType: string;
  contactConsent: number;
  contactEmail: string | null;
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
  commissionReversed: number | null;
  reversalDate: string | null;
  /** Pratica con uno storno: le cifre come in Provvigioni, dove ciò che non è stato ripreso resta pagato. */
  reversal?: { paid: number; expected: number; reversed: number } | null;
  contactType: string | null;
  earlyExecution: boolean | number | null;
  summarySheetDate: string | null;
  contractCopyDate: string | null;
  cteModulisticaId?: number | null;
  hasPenalties?: boolean | number | null;
  penaltiesNotes?: string | null;
  commissionExpected: number | null;
  paymentDate: string | null;
  agentName: string | null;
  mandateChannel: string | null;
  mandateId: number | null;
  origin: string;
  fromPortal?: boolean | number;
  /** Il portale da cui arriva; null se non è in funzione */
  portalName?: string | null;
  notes: string | null;
  supplyAddress: string;
  /** Solo in Scadenze: ultimo contatto e richiamo aperto del cliente. */
  lastContactDate?: string | null;
  lastContactOutcome?: string | null;
  callbackDate?: string | null;
}

type ContractCol = 'expiryDate' | 'signDate' | 'clientName' | 'commodity' | 'supplyAddress' | 'supplierName' | 'operationType' | 'status' | 'commission' | 'mandateChannel' | 'agentName' | 'notes';

/** Valore del filtro mandato (anche nell'indirizzo, `canale`) per le pratiche non ancora collegate a un mandato. */
export const NO_MANDATE = '__senza__';

/** Fornitore di una pratica con il logo; sotto, l'offerta e il mandato da cui arriva. */
export function SupplierCell({ name, offer, origin, always }: { name: string; offer?: string | null; origin?: string | null; always?: boolean }) {
  return (
    <div className="grid grid-cols-[auto_1fr] gap-x-2">
      <span className="row-span-2 md:max-[87.5rem]:row-span-1"><SupplierLogo name={name} /></span>
      <div className="font-medium text-slate-900 md:max-[87.5rem]:self-center">{name}</div>
      <div className="col-start-2 md:max-[87.5rem]:col-span-2 md:max-[87.5rem]:col-start-1 flex max-[87.5rem]:flex-wrap gap-x-2 text-xs text-muted">
        {offer && <span className="max-w-[200px] truncate" title={offer}>{offer}</span>}
        <OriginTag origin={origin} always={always} supplier={name} />
      </div>
    </div>
  );
}

/** Al posto della data di scadenza: senza termine, ancora da attivare, oppure finita e allora non ce n'è una da aspettare. */
export const noExpiry = (c: { isIndefinite?: boolean | number | null; status?: string | null }): string =>
  c.isIndefinite ? tr('Indeterminato') : ['KO', 'CHIUSO', 'SUPERATO'].includes(c.status ?? '') ? '—' : tr('Dopo l\'attivazione');

function ClientCell({ c }: { c: ContractRow }) {
  const fromHere = useFromHere();
  return (
    <>
      <Link to={`/clienti/${c.clientId}`} state={fromHere()} className="inline-block max-md:py-1 md:tap-link font-semibold text-brand-strong hover:underline">{c.clientName}</Link>
      {c.crmContractCode && <div className="text-xs text-muted font-mono">{c.crmContractCode}</div>}
    </>
  );
}

/** Colonne comuni ai due elenchi; ogni pagina sceglie ordine e visibilità. `warnDays`: preavviso delle scadenze nelle Impostazioni. */
export const contractColumns = (warnDays: number): DataColumn<ContractRow, ContractCol>[] => ([
    {
      key: 'expiryDate', card: 'aside', label: tr('Scadenza'),
      sortValue: (c) => c.expiryDate || (c.isIndefinite ? '9998-12-31' : '9999-12-31'),
      render: (c) => <span className="text-slate-900">{c.expiryDate ? <DateText value={c.expiryDate} relative={['ATTIVO', 'SCADUTO'].includes(c.status)} warnDays={warnDays} /> : noExpiry(c)}</span>
    },
    { key: 'signDate', label: tr('Data firma'), className: 'whitespace-nowrap', sortValue: (c) => c.signDate || '', render: (c) => fmtDate(c.signDate) },
    {
      key: 'clientName', label: tr('Cliente'), required: true, primary: true, sortValue: (c) => c.clientName,
      render: (c) => <ClientCell c={c} />
    },
    {
      key: 'commodity', card: 'line', label: tr('Fornitura / POD-PDR'), sortValue: (c) => `${c.commodity} ${c.podPdr || ''}`,
      render: (c) => (
        <>
          <CommodityBadge commodity={c.commodity} /> <span className="text-muted">{priceTypeLabel(c.priceType)}</span>
          {c.podPdr && <div className="text-xs font-mono text-muted max-md:inline-block max-md:ml-2">{c.podPdr}</div>}
        </>
      )
    },
    { key: 'supplyAddress', card: 'line', label: tr('Indirizzo fornitura'), className: 'max-w-[260px] min-[90rem]:min-w-37', sortValue: (c) => c.supplyAddress || '', render: (c) => c.supplyAddress ? <AddressText address={c.supplyAddress} /> : <span className="text-muted">—</span> },
    {
      key: 'supplierName', card: 'line', label: tr('Fornitore / Offerta'), sortValue: (c) => c.supplierName,
      render: (c) => <SupplierCell name={c.supplierName} offer={c.offerName} origin={c.origin} />
    },
    { key: 'operationType', label: tr('Operazione'), defaultVisible: false, sortValue: (c) => c.operationType || '', render: (c) => operationLabel(c.operationType) },
    { key: 'status', card: 'inline', label: tr('Stato'), sortValue: (c) => c.status, render: (c) => <StatusBadge status={c.status} /> },
    {
      key: 'commission', label: tr('Provvigione'), align: 'right', className: 'tabular-nums whitespace-nowrap',
      sortValue: (c) => c.reversal?.reversed ?? c.commissionReversed ?? c.commissionPaid ?? c.commissionExpected ?? -1,
      render: (c) => c.reversal || c.commissionReversed != null ? (
        <>
          {fmtEuro(c.reversal ? c.reversal.reversed : c.commissionReversed)}<div className="text-xs text-rose-700 max-md:inline max-md:ml-1">{tr('stornata')}</div>
          {c.reversal && c.reversal.paid > 0 && <div className="text-xs text-muted max-md:inline max-md:ml-1">{tr('{{v}} pagata', { v: fmtEuro(c.reversal.paid) })}</div>}
          {c.reversal && c.reversal.expected > 0 && <div className="text-xs text-muted max-md:inline max-md:ml-1">{tr('{{v}} attesa', { v: fmtEuro(c.reversal.expected) })}</div>}
        </>
      ) : c.commissionPaid ? fmtEuro(c.commissionPaid) : c.commissionExpected ? <>{fmtEuro(c.commissionExpected)}<div className="text-xs text-muted max-md:inline max-md:ml-1">{tr('attesa')}</div></> : '—'
    },
    { key: 'mandateChannel', label: tr('Mandato'), defaultVisible: false, sortValue: (c) => c.mandateChannel || '', render: (c) => channelLabel(c.mandateChannel) },
    { key: 'agentName', label: tr('Agente'), defaultVisible: false, className: 'text-slate-600', sortValue: (c) => c.agentName || '', render: (c) => c.agentName || '—' },
    { key: 'notes', label: tr('Note'), defaultVisible: false, className: 'text-slate-600 max-w-[240px] truncate', sortValue: (c) => c.notes || '', render: (c) => <span title={c.notes || ''}>{c.notes || '—'}</span> }
]);

/** Fornitori, mandati dell'agente del cliente e forniture del cliente tra cui scegliere. */
function useContractOptions(clientId: number | undefined): ContractOptions {
  const [options, setOptions] = useState<ContractOptions>({ suppliers: [], mandates: [], supplyPoints: [] });
  useEffect(() => {
    if (!clientId) return;
    let stale = false;
    void Promise.all([
      api<{ suppliers: Array<{ id: number; name: string }> }>('/api/suppliers?activeOnly=1'),
      api<{ client: { assignedAgentId: number }; supplyPoints: Array<{ id: number; commodity: string; code: string | null; notes: string | null }> }>(`/api/clients/${clientId}`)
    ]).then(async ([s, c]) => {
      const m = await api<{ mandates: MandateChoice[] }>(`/api/mandates/choices?active=1&userId=${c.client.assignedAgentId}`);
      if (stale) return;
      setOptions({ suppliers: s.suppliers.map((x) => ({ id: x.id, label: x.name })), mandates: m.mandates, supplyPoints: c.supplyPoints.map(supplyChoice) });
    }).catch(() => {}); // senza elenchi restano i valori della pratica, il resto si modifica lo stesso
    return () => { stale = true; };
  }, [clientId]);
  return options;
}

/** Una fornitura nell'elenco tra cui scegliere. */
export const supplyChoice = (x: { id: number; commodity: string; code?: string | null; notes?: string | null }) => ({ id: x.id, commodity: x.commodity, label: `${tr(x.commodity)} - ${x.code || x.notes || `#${x.id}`}` });

/** Modifica o eliminazione di una pratica nel pannello laterale: l'elenco resta visibile e filtrato sotto. */
export function ContractEditPanel({ contract, onClose, onSaved }: { contract: ContractRow | null; onClose: () => void; onSaved: () => void | Promise<void> }) {
  const [editing, setEditing] = useState<ContractRow | null>(null);
  const [cte, setCte] = useState(NO_CTE_FILE);
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<FieldError | null>(null);
  const toast = useToast();
  const confirm = useConfirm();
  const { hasPortals } = usePortal();
  const options = useContractOptions(contract?.clientId);
  const snap = useFormSnapshot('contract-quick-edit', editing, { enabled: editing != null });
  const { markSaved } = snap;
  useEffect(() => { setEditing(contract); setCte(NO_CTE_FILE); setErr(null); markSaved(contract); }, [contract, markSaved]);
  const dirty = snap.dirty || cte.file != null;
  const close = usePanelClose(dirty, onClose);
  const errOf = (k: string) => err?.field === k && err.text;

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editing || !contract) return;
    setSaving(true); setErr(null);
    try {
      // Solo i campi cambiati: un valore vecchio non più ammesso non blocca la correzione degli altri
      const changed = Object.fromEntries(EDITED.filter((k) => editing[k] !== contract[k]).map((k) => [k, editing[k]]));
      await api(`/api/contracts/${editing.id}`, { method: 'PUT', body: JSON.stringify(changed) });
      snap.markSaved();
      // La pratica è già salvata: una CTE non allegata si dice a parte
      try {
        if (changed.cteModulisticaId && cte.copy) {
          await api(`/api/media/client/${editing.clientId}/attach-modulistica`, {
            method: 'POST', body: JSON.stringify({ modulisticaItemId: changed.cteModulisticaId, contractId: editing.id, supplyPointId: editing.supplyPointId, category: 'CTE_PRECOMPILATA', autoPrefill: true })
          });
        }
        await uploadCte(cte, editing.clientId, editing.id, editing.supplyPointId);
      } catch (ex) { toast.error(tr('CTE non allegata: {{message}}', { message: (ex as Error).message })); }
      onClose();
      toast.success(tr('Pratica aggiornata.'));
    } catch (ex) {
      setErr(fieldErrorOf(ex));
      toast.error(tr('Pratica non salvata: {{message}}', { message: (ex as Error).message }));
      return;
    } finally {
      setSaving(false);
    }
    await onSaved();
  };

  const remove = async () => {
    if (!editing) return;
    const message = [
      tr('La pratica {{supplierName}} di {{clientName}} viene eliminata e non si può recuperare. Il cliente, la fornitura e gli allegati restano.', { supplierName: editing.supplierName, clientName: editing.clientName }),
      tr('Se è finita male, imposta invece lo stato KO: resta nello storico.'),
      ...(hasPortals && editing.fromPortal ? [tr('È arrivata dal portale: al prossimo aggiornamento può tornare.')] : [])
    ].join('\n');
    if (!(await confirm({ title: tr('Eliminare la pratica?'), message, confirmLabel: tr('Elimina'), danger: true }))) return;
    setSaving(true);
    try {
      await api(`/api/contracts/${editing.id}`, { method: 'DELETE' });
      snap.markSaved();
      onClose();
      toast.success(tr('Pratica eliminata.'));
    } catch (ex) {
      toast.error(tr('Pratica non eliminata: {{message}}', { message: (ex as Error).message }));
      return;
    } finally { setSaving(false); }
    await onSaved();
  };

  return (
    <SidePanel
      open={editing != null}
      width="max-w-lg"
      title={tr('Modifica pratica')}
      subtitle={editing ? `${editing.clientName} · ${editing.supplierName}${editing.offerName ? ` · ${editing.offerName}` : ''}` : undefined}
      onClose={close}
      footer={
        <>
          <Button onClick={() => void remove()} disabled={saving} className="mr-auto text-rose-700"><Trash2 className="w-4 h-4" aria-hidden="true" /> {tr('Elimina')}</Button>
          <Button onClick={close} disabled={saving}>{tr('Annulla')}</Button>
          <Button type="submit" form="contract-quick-edit" variant="primary" loading={saving} disabled={!dirty}>{tr('Salva')}</Button>
        </>
      }
    >
      {editing && contract && (
          <form id="contract-quick-edit" onSubmit={save} className="space-y-3">
            <ContractFields key={contract.id} value={editing} onChange={(patch) => setEditing((p) => p && { ...p, ...patch })} options={options} clientId={editing.clientId} clientType={editing.clientType}
              names={{ supplier: contract.supplierName, mandate: contract.mandateChannel, supply: contract.podPdr }} supplierOptional={contract.supplierId == null} errorOf={errOf} cte={cte} onCte={setCte} hadReversal={contract.commissionReversed != null} />
            {err && ![...EDITED].some((k) => k === err.field) && <p role="alert" className="text-rose-700 font-medium">{err.text}</p>}
            <Link to={`/clienti/${editing.clientId}/pratiche`} className="inline-block font-semibold text-brand tap-link hover:underline">{tr('Apri la scheda del cliente')}</Link>
          </form>
      )}
    </SidePanel>
  );
}
