import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../../api/client';
import { OriginTag } from '../../context/ScopeContext';
import { MapButton } from '../../components/AddressMap';
import { SupplierLogo } from '../../components/SupplierLogo';
import { CommodityBadge } from '../../components/CommodityBadge';
import { channelLabel, CONTRACT_STATUSES, operationLabel, StatusBadge, statusLabel } from '../../components/StatusBadge';
import { Button, DateText, Field, Input, Select, SidePanel, Textarea, useFormSnapshot, usePanelClose, useToast, type DataColumn } from '../../components/ui';
import { EXAMPLE } from '../../lib/examples';
import { fmtDate, fmtEuro } from '../../lib/format';
import { tr } from '../../i18n';

/** Riga di /api/contracts, comune a Scadenzario e Contratti. */
export interface ContractRow {
  id: number;
  clientId: number;
  clientName: string;
  clientType: string;
  contactPhone: string | null;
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
  commissionExpected: number | null;
  paymentDate: string | null;
  agentName: string | null;
  mandateChannel: string | null;
  mandateId: number | null;
  origin: string;
  notes: string | null;
  supplyAddress: string;
}

export type ContractCol = 'expiryDate' | 'signDate' | 'clientName' | 'commodity' | 'supplyAddress' | 'supplierName' | 'operationType' | 'status' | 'commission' | 'mandateChannel' | 'agentName' | 'notes';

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

/** Colonne comuni ai due elenchi; ogni pagina sceglie ordine e visibilità. */
export const CONTRACT_COLUMNS: DataColumn<ContractRow, ContractCol>[] = ([
    {
      key: 'expiryDate', card: 'aside', label: tr('Scadenza'), className: 'whitespace-nowrap',
      sortValue: (c) => c.expiryDate || (c.isIndefinite ? '9998-12-31' : '9999-12-31'),
      render: (c) => <span className="text-slate-900">{c.expiryDate ? <DateText value={c.expiryDate} relative={['ATTIVO', 'SCADUTO'].includes(c.status)} /> : (c.isIndefinite ? tr('Indeterminato') : tr('Da attivazione'))}</span>
    },
    { key: 'signDate', label: tr('Stipula'), className: 'whitespace-nowrap', sortValue: (c) => c.signDate || '', render: (c) => fmtDate(c.signDate) },
    {
      key: 'clientName', label: tr('Cliente'), required: true, primary: true, sortValue: (c) => c.clientName,
      render: (c) => (
        <>
          <Link to={`/clienti/${c.clientId}`} className="inline-block max-md:py-1 font-semibold text-brand-strong hover:underline">{c.clientName}</Link>
          {c.crmContractCode && <div className="text-xs text-muted font-mono">{c.crmContractCode}</div>}
        </>
      )
    },
    {
      key: 'commodity', card: 'line', label: tr('Fornitura / POD-PDR'), sortValue: (c) => `${c.commodity} ${c.podPdr || ''}`,
      render: (c) => (
        <>
          <CommodityBadge commodity={c.commodity} /> <span className="text-muted">({c.priceType})</span>
          {c.podPdr && <div className="text-xs font-mono text-muted max-md:inline-block max-md:ml-2">{c.podPdr}</div>}
        </>
      )
    },
    { key: 'supplyAddress', card: 'line', label: tr('Indirizzo fornitura'), className: 'max-w-[260px]', sortValue: (c) => c.supplyAddress || '', render: (c) => c.supplyAddress ? <>{c.supplyAddress} <MapButton address={c.supplyAddress} /></> : <span className="text-muted">—</span> },
    {
      key: 'supplierName', card: 'line', label: tr('Fornitore / Offerta'), sortValue: (c) => c.supplierName,
      render: (c) => <SupplierCell name={c.supplierName} offer={c.offerName} origin={c.origin} />
    },
    { key: 'operationType', label: tr('Operazione'), defaultVisible: false, sortValue: (c) => c.operationType || '', render: (c) => operationLabel(c.operationType) },
    { key: 'status', card: 'inline', label: tr('Stato'), sortValue: (c) => c.status, render: (c) => <StatusBadge status={c.status} /> },
    {
      key: 'commission', label: tr('Provv.'), className: 'tabular-nums whitespace-nowrap',
      sortValue: (c) => c.commissionPaid ?? c.commissionExpected ?? -1,
      render: (c) => c.commissionPaid ? fmtEuro(c.commissionPaid) : c.commissionExpected ? <span title={tr('Provvigione attesa')}>({fmtEuro(c.commissionExpected)})</span> : '—'
    },
    { key: 'mandateChannel', label: tr('Mandato / canale'), defaultVisible: false, sortValue: (c) => c.mandateChannel || '', render: (c) => channelLabel(c.mandateChannel) },
    { key: 'agentName', label: tr('Agente'), defaultVisible: false, className: 'text-slate-600', sortValue: (c) => c.agentName || '', render: (c) => c.agentName || '—' },
    { key: 'notes', label: tr('Note'), defaultVisible: false, className: 'text-slate-600 max-w-[240px] truncate', sortValue: (c) => c.notes || '', render: (c) => <span title={c.notes || ''}>{c.notes || '—'}</span> }
]);

/** Modifica rapida di una pratica nel pannello laterale: l'elenco resta visibile e filtrato sotto. */
export function ContractEditPanel({ contract, onClose, onSaved }: { contract: ContractRow | null; onClose: () => void; onSaved: () => void | Promise<void> }) {
  const [editing, setEditing] = useState<ContractRow | null>(null);
  const [saving, setSaving] = useState(false);
  const toast = useToast();
  const snap = useFormSnapshot('contract-quick-edit', editing, { enabled: editing != null });
  const { markSaved } = snap;
  useEffect(() => { setEditing(contract); markSaved(contract); }, [contract, markSaved]);
  const close = usePanelClose(snap.dirty, onClose);
  const setE = <F extends keyof ContractRow>(k: F, v: ContractRow[F]) => setEditing((p) => (p ? { ...p, [k]: v } : p));

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editing) return;
    setSaving(true);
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
      snap.markSaved();
      onClose();
      toast.success(tr('Pratica aggiornata.'));
    } catch (ex) {
      toast.error(tr('Pratica non salvata: {{message}}', { message: (ex as Error).message }));
      return;
    } finally {
      setSaving(false);
    }
    await onSaved();
  };

  return (
    <SidePanel
      open={editing != null}
      title={tr('Modifica rapida pratica')}
      subtitle={editing ? `${editing.clientName} · ${editing.supplierName}${editing.offerName ? ` · ${editing.offerName}` : ''}` : undefined}
      onClose={close}
      footer={
        <>
          <Button onClick={close} disabled={saving}>{tr('Annulla')}</Button>
          <Button type="submit" form="contract-quick-edit" variant="primary" loading={saving} disabled={!snap.dirty}>{tr('Salva')}</Button>
        </>
      }
    >
      {editing && (
          <form id="contract-quick-edit" onSubmit={save} className="space-y-3">
            <div className="grid grid-cols-2 gap-3">
              <Field className="col-span-2" label={tr('Stato')}><Select value={editing.status} onChange={(e) => setE('status', e.target.value)} >
                  {CONTRACT_STATUSES.map((s) => <option key={s} value={s}>{statusLabel(s)}</option>)}
                </Select>
              </Field>
              <Field label={tr('Data attivazione')}><Input type="date" value={editing.activationDate || ''} onChange={(e) => setE('activationDate', e.target.value || null)}  />
              </Field>
              <Field label={tr('Durata (mesi)')}><Input type="number" min={0} placeholder={EXAMPLE.durata} value={editing.durationMonths ?? ''} onChange={(e) => setE('durationMonths', e.target.value ? Number(e.target.value) : null)}  />
              </Field>
              <Field label={tr('Scadenza CE')}><Input type="date" value={editing.expiryDate || ''} onChange={(e) => setE('expiryDate', e.target.value || null)}  />
              </Field>
              <div />
              <Field label={tr('Provvigione attesa €')}><Input type="number" step="0.01" placeholder={EXAMPLE.importo} value={editing.commissionExpected ?? ''} onChange={(e) => setE('commissionExpected', e.target.value ? Number(e.target.value) : null)}  />
              </Field>
              <Field label={tr('Provvigione pagata €')}><Input type="number" step="0.01" placeholder={EXAMPLE.importo} value={editing.commissionPaid ?? ''} onChange={(e) => setE('commissionPaid', e.target.value ? Number(e.target.value) : null)}  />
              </Field>
              <Field label={tr('Data pagamento')}><Input type="date" value={editing.paymentDate || ''} onChange={(e) => setE('paymentDate', e.target.value || null)}  />
              </Field>
              <Field className="col-span-2" label={tr('Note')}><Textarea rows={4} placeholder={EXAMPLE.note} value={editing.notes || ''} onChange={(e) => setE('notes', e.target.value)}  />
              </Field>
            </div>
            <div className="text-muted space-y-0.5 pt-2 border-t border-line">
              <div>{tr(editing.commodity)} ({editing.priceType}){editing.podPdr ? ` · ${editing.podPdr}` : ''}</div>
              {editing.supplyAddress && <div>{editing.supplyAddress}</div>}
              {editing.mandateChannel && <div>{tr('Mandato / canale: {{mandateChannel}}', { mandateChannel: channelLabel(editing.mandateChannel) })}</div>}
              <Link to={`/clienti/${editing.clientId}/pratiche`} className="inline-block font-semibold text-brand hover:underline">{tr('Apri la scheda del cliente')}</Link>
            </div>
          </form>
      )}
    </SidePanel>
  );
}
