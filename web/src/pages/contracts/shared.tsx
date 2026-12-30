import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Trash2 } from 'lucide-react';
import { CONTACT_TYPE_CODES, OPERATION_CODES } from '@shared/contract-values';
import { api, fieldErrorOf, type FieldError } from '../../api/client';
import { useConfirm } from '../../components/ui/ConfirmDialog';
import { OriginTag } from '../../context/ScopeContext';
import { AddressText } from '../../components/address/AddressMap';
import { SupplierLogo } from '../../components/suppliers/SupplierLogo';
import { CommodityBadge } from '../../components/records/CommodityBadge';
import { channelLabel, CONTRACT_STATUSES, operationLabel, StatusBadge, statusLabel } from '../../components/records/StatusBadge';
import { WithdrawalNote } from '../../components/records/WithdrawalNote';
import { SourceLink } from '../../components/records/SourceLink';
import { Button, Checkbox, DateText, Field, Input, Select, SidePanel, Textarea, useFormSnapshot, usePanelClose, useToast, type DataColumn } from '../../components/ui';
import { EXAMPLE } from '../../lib/examples';
import { fmtDate, fmtEuro } from '../../lib/format';
import { usePortal } from '../../context/PortalContext';
import { tr } from '../../i18n';

/** Riga di /api/contracts, comune a Tutte e Scadenze. */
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
  notes: string | null;
  supplyAddress: string;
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

/** Colonne comuni ai due elenchi; ogni pagina sceglie ordine e visibilità. `warnDays`: preavviso delle scadenze nelle Impostazioni. */
export const contractColumns = (warnDays: number): DataColumn<ContractRow, ContractCol>[] => ([
    {
      key: 'expiryDate', card: 'aside', label: tr('Scadenza'),
      sortValue: (c) => c.expiryDate || (c.isIndefinite ? '9998-12-31' : '9999-12-31'),
      render: (c) => <span className="text-slate-900">{c.expiryDate ? <DateText value={c.expiryDate} relative={['ATTIVO', 'SCADUTO'].includes(c.status)} warnDays={warnDays} /> : (c.isIndefinite ? tr('Indeterminato') : tr('Da attivazione'))}</span>
    },
    { key: 'signDate', label: tr('Stipula'), className: 'whitespace-nowrap', sortValue: (c) => c.signDate || '', render: (c) => fmtDate(c.signDate) },
    {
      key: 'clientName', label: tr('Cliente'), required: true, primary: true, sortValue: (c) => c.clientName,
      render: (c) => (
        <>
          <Link to={`/clienti/${c.clientId}`} className="inline-block max-md:py-1 md:tap-link font-semibold text-brand-strong hover:underline">{c.clientName}</Link>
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
    { key: 'supplyAddress', card: 'line', label: tr('Indirizzo fornitura'), className: 'max-w-[260px] min-[90rem]:min-w-37', sortValue: (c) => c.supplyAddress || '', render: (c) => c.supplyAddress ? <AddressText address={c.supplyAddress} /> : <span className="text-muted">—</span> },
    {
      key: 'supplierName', card: 'line', label: tr('Fornitore / Offerta'), sortValue: (c) => c.supplierName,
      render: (c) => <SupplierCell name={c.supplierName} offer={c.offerName} origin={c.origin} />
    },
    { key: 'operationType', label: tr('Operazione'), defaultVisible: false, sortValue: (c) => c.operationType || '', render: (c) => operationLabel(c.operationType) },
    { key: 'status', card: 'inline', label: tr('Stato'), sortValue: (c) => c.status, render: (c) => <StatusBadge status={c.status} /> },
    {
      key: 'commission', label: tr('Provv.'), align: 'right', className: 'tabular-nums whitespace-nowrap',
      sortValue: (c) => c.reversal?.reversed ?? c.commissionReversed ?? c.commissionPaid ?? c.commissionExpected ?? -1,
      render: (c) => c.reversal || c.commissionReversed != null ? (
        <>
          {fmtEuro(c.reversal ? c.reversal.reversed : c.commissionReversed)}<div className="text-xs text-rose-700 max-md:inline max-md:ml-1">{tr('stornata')}</div>
          {c.reversal && c.reversal.paid > 0 && <div className="text-xs text-muted max-md:inline max-md:ml-1">{tr('{{v}} pagata', { v: fmtEuro(c.reversal.paid) })}</div>}
          {c.reversal && c.reversal.expected > 0 && <div className="text-xs text-muted max-md:inline max-md:ml-1">{tr('{{v}} attesa', { v: fmtEuro(c.reversal.expected) })}</div>}
        </>
      ) : c.commissionPaid ? fmtEuro(c.commissionPaid) : c.commissionExpected ? <>{fmtEuro(c.commissionExpected)}<div className="text-xs text-muted max-md:inline max-md:ml-1">{tr('attesa')}</div></> : '—'
    },
    { key: 'mandateChannel', label: tr('Mandato / canale'), defaultVisible: false, sortValue: (c) => c.mandateChannel || '', render: (c) => channelLabel(c.mandateChannel) },
    { key: 'agentName', label: tr('Agente'), defaultVisible: false, className: 'text-slate-600', sortValue: (c) => c.agentName || '', render: (c) => c.agentName || '—' },
    { key: 'notes', label: tr('Note'), defaultVisible: false, className: 'text-slate-600 max-w-[240px] truncate', sortValue: (c) => c.notes || '', render: (c) => <span title={c.notes || ''}>{c.notes || '—'}</span> }
]);

interface Option { id: number; label: string }
interface ContractOptions { suppliers: Option[]; mandates: Option[]; supplyPoints: Array<Option & { commodity: string }> }

/** Fornitori, mandati dell'agente del cliente e forniture del cliente tra cui scegliere. */
function useContractOptions(clientId: number | undefined): ContractOptions {
  const [options, setOptions] = useState<ContractOptions>({ suppliers: [], mandates: [], supplyPoints: [] });
  useEffect(() => {
    if (!clientId) return;
    let stale = false;
    void Promise.all([
      api<{ suppliers: Array<{ id: number; name: string }> }>('/api/suppliers'),
      api<{ client: { assignedAgentId: number }; supplyPoints: Array<{ id: number; commodity: string; code: string | null; notes: string | null }> }>(`/api/clients/${clientId}`)
    ]).then(async ([s, c]) => {
      const m = await api<{ mandates: Option[] }>(`/api/mandates/choices?active=1&userId=${c.client.assignedAgentId}`);
      if (stale) return;
      setOptions({
        suppliers: s.suppliers.map((x) => ({ id: x.id, label: x.name })),
        mandates: m.mandates,
        supplyPoints: c.supplyPoints.map((x) => ({ id: x.id, commodity: x.commodity, label: `${tr(x.commodity)} - ${x.code || x.notes || `#${x.id}`}` }))
      });
    }).catch(() => {}); // senza elenchi restano i valori della pratica, il resto si modifica lo stesso
    return () => { stale = true; };
  }, [clientId]);
  return options;
}

/** Scelta da un elenco che può non contenere più il valore salvato (mandato cessato, elenco non ancora arrivato). */
function OptionSelect({ value, current, options, empty, onChange, ...rest }: { value: number | null; current: string; options: Option[]; empty: string; onChange: (id: number | null) => void } & Omit<React.SelectHTMLAttributes<HTMLSelectElement>, 'value' | 'onChange'>) {
  return (
    <Select {...rest} value={value ?? ''} onChange={(e) => onChange(e.target.value ? Number(e.target.value) : null)}>
      <option value="">{empty}</option>
      {value != null && !options.some((o) => o.id === value) && <option value={value}>{current}</option>}
      {options.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
    </Select>
  );
}

const CONTACT_LABEL: Record<(typeof CONTACT_TYPE_CODES)[number], string> = {
  VISITA_RICHIESTA: tr('Visita chiesta dal cliente'), VISITA_NON_RICHIESTA: tr('Visita non chiesta dal cliente'), UFFICIO: tr('In ufficio o negozio'), A_DISTANZA: tr('A distanza (telefono, internet)')
};

/** Tipo di contatto ed esecuzione anticipata, nella pratica nuova e in quella da modificare; vuoti si salvano come null. */
export function ContactFields({ value, onChange, errorOf }: { value: { contactType?: string | null; earlyExecution?: boolean | number | null }; onChange: (patch: { contactType: string | null } | { earlyExecution: boolean | null }) => void; errorOf?: (field: string) => React.ReactNode }) {
  return (
    <>
      <Field className="col-span-2" label={tr('Tipo di contatto')} error={errorOf?.('contactType')}>
        <Select value={value.contactType || ''} onChange={(e) => onChange({ contactType: e.target.value || null })}>
          <option value="">{tr('Da confermare')}</option>
          {CONTACT_TYPE_CODES.map((k) => <option key={k} value={k}>{CONTACT_LABEL[k]}</option>)}
        </Select>
      </Field>
      <Field className="col-span-2" label={tr('Richiesta di esecuzione anticipata')} error={errorOf?.('earlyExecution')}>
        <Select value={value.earlyExecution == null ? '' : value.earlyExecution ? '1' : '0'} onChange={(e) => onChange({ earlyExecution: e.target.value === '' ? null : e.target.value === '1' })}>
          <option value="">{tr('Non indicata: vale la scheda cliente')}</option>
          <option value="1">{tr('Sì')}</option>
          <option value="0">{tr('No')}</option>
        </Select>
      </Field>
    </>
  );
}

const EDITED = ['status', 'koReason', 'signDate', 'activationDate', 'durationMonths', 'isIndefinite', 'expiryDate', 'commissionExpected', 'commissionPaid', 'paymentDate', 'commissionReversed', 'reversalDate', 'contactType', 'earlyExecution', 'summarySheetDate', 'contractCopyDate', 'cteModulisticaId', 'hasPenalties', 'penaltiesNotes', 'notes', 'supplierId', 'mandateId', 'supplyPointId', 'commodity', 'operationType', 'offerName', 'crmContractCode'] as const;

/** Modifica o eliminazione di una pratica nel pannello laterale: l'elenco resta visibile e filtrato sotto. */
export function ContractEditPanel({ contract, onClose, onSaved }: { contract: ContractRow | null; onClose: () => void; onSaved: () => void | Promise<void> }) {
  const [editing, setEditing] = useState<ContractRow | null>(null);
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<FieldError | null>(null);
  const toast = useToast();
  const confirm = useConfirm();
  const { hasPortals } = usePortal();
  const options = useContractOptions(contract?.clientId);
  const snap = useFormSnapshot('contract-quick-edit', editing, { enabled: editing != null });
  const { markSaved } = snap;
  useEffect(() => { setEditing(contract); setErr(null); markSaved(contract); }, [contract, markSaved]);
  const close = usePanelClose(snap.dirty, onClose);
  const setE = <F extends keyof ContractRow>(k: F, v: ContractRow[F]) => setEditing((p) => (p ? { ...p, [k]: v } : p));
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
      title={tr('Modifica pratica')}
      subtitle={editing ? `${editing.clientName} · ${editing.supplierName}${editing.offerName ? ` · ${editing.offerName}` : ''}` : undefined}
      onClose={close}
      footer={
        <>
          <Button onClick={() => void remove()} disabled={saving} className="mr-auto text-rose-700"><Trash2 className="w-4 h-4" aria-hidden="true" /> {tr('Elimina')}</Button>
          <Button onClick={close} disabled={saving}>{tr('Annulla')}</Button>
          <Button type="submit" form="contract-quick-edit" variant="primary" loading={saving} disabled={!snap.dirty}>{tr('Salva')}</Button>
        </>
      }
    >
      {editing && (
          <form id="contract-quick-edit" onSubmit={save} className="space-y-3">
            <div className="grid grid-cols-2 gap-3">
              <Field className="col-span-2" label={tr('Stato')} error={errOf('status')}><Select value={editing.status} onChange={(e) => setE('status', e.target.value)} >
                  {CONTRACT_STATUSES.map((s) => <option key={s} value={s}>{statusLabel(s)}</option>)}
                </Select>
              </Field>
              {editing.status === 'KO' && <Field className="col-span-2" label={tr('Motivo del KO')} error={errOf('koReason')}><Input value={editing.koReason || ''} onChange={(e) => setE('koReason', e.target.value || null)} /></Field>}
              <Field label={tr('Data firma')} error={errOf('signDate')}><Input type="date" value={editing.signDate || ''} onChange={(e) => setE('signDate', e.target.value || null)} /></Field>
              <Field label={tr('Data attivazione')} error={errOf('activationDate')}><Input type="date" value={editing.activationDate || ''} onChange={(e) => setE('activationDate', e.target.value || null)}  />
              </Field>
              <Field label={tr('Durata (mesi)')} error={errOf('durationMonths')}><Input type="number" min={0} placeholder={EXAMPLE.durata} value={editing.durationMonths ?? ''} onChange={(e) => setE('durationMonths', e.target.value ? Number(e.target.value) : null)}  />
              </Field>
              <Field label={tr('Scadenza CE')} error={errOf('expiryDate')}><Input type="date" value={editing.expiryDate || ''} onChange={(e) => setE('expiryDate', e.target.value || null)}  />
              </Field>
              <Checkbox className="col-span-2" checked={Boolean(editing.isIndefinite)} onChange={(e) => setE('isIndefinite', e.target.checked)}>{tr('A tempo indeterminato, senza scadenza')}</Checkbox>
              <ContactFields value={editing} onChange={(v) => setEditing((p) => p && { ...p, ...v })} errorOf={errOf} />
              <WithdrawalNote className="col-span-2" clientType={editing.clientType} contract={editing} />
              <Field label={tr('Scheda sintetica consegnata il')} error={errOf('summarySheetDate')}><Input type="date" value={editing.summarySheetDate || ''} onChange={(e) => setE('summarySheetDate', e.target.value || null)} /></Field>
              <Field label={tr('Copia del contratto consegnata il')} error={errOf('contractCopyDate')}><Input type="date" value={editing.contractCopyDate || ''} onChange={(e) => setE('contractCopyDate', e.target.value || null)} /></Field>
              <p className="col-span-2 text-xs text-muted">{tr('La Scheda sintetica si consegna prima di concludere il contratto; al cliente domestico va data una copia del contratto firmato. L\'obbligo è di chi vende: Wattly registra soltanto le date.')} <SourceLink entry="scheda-sintetica" /></p>
              <Field label={tr('Provvigione attesa €')} error={errOf('commissionExpected')}><Input type="number" step="0.01" placeholder={EXAMPLE.importo} value={editing.commissionExpected ?? ''} onChange={(e) => setE('commissionExpected', e.target.value ? Number(e.target.value) : null)}  />
              </Field>
              <Field label={tr('Provvigione pagata €')} error={errOf('commissionPaid')}><Input type="number" step="0.01" placeholder={EXAMPLE.importo} value={editing.commissionPaid ?? ''} onChange={(e) => setE('commissionPaid', e.target.value ? Number(e.target.value) : null)}  />
              </Field>
              <Field label={tr('Data pagamento')} error={errOf('paymentDate')}><Input type="date" value={editing.paymentDate || ''} onChange={(e) => setE('paymentDate', e.target.value || null)}  />
              </Field>
              {editing.status !== 'PAGATO' && (editing.status === 'KO' || contract?.commissionReversed != null) && (
                <>
                  <Field label={tr('Provvigione stornata €')} error={errOf('commissionReversed')}><Input type="number" step="0.01" placeholder={EXAMPLE.importo} value={editing.commissionReversed ?? ''} onChange={(e) => setE('commissionReversed', e.target.value ? Number(e.target.value) : null)} /></Field>
                  <Field label={tr('Data storno')} error={errOf('reversalDate')}><Input type="date" value={editing.reversalDate || ''} onChange={(e) => setE('reversalDate', e.target.value || null)} /></Field>
                </>
              )}
              <Field label={tr('Penali di contratto')} error={errOf('hasPenalties')}>
                <Select value={editing.hasPenalties == null ? '' : editing.hasPenalties ? '1' : '0'} onChange={(e) => setE('hasPenalties', e.target.value === '' ? null : e.target.value === '1')}>
                  <option value="">{tr('Da verificare')}</option>
                  <option value="0">{tr('No')}</option>
                  <option value="1">{tr('Sì, presenti')}</option>
                </Select>
              </Field>
              <Field label={tr('Dettagli penali')} error={errOf('penaltiesNotes')}>
                <Input placeholder={tr('Es. importo, vincolo mesi')} value={editing.penaltiesNotes || ''} onChange={(e) => setE('penaltiesNotes', e.target.value || null)} />
              </Field>
              <Field className="col-span-2" label={tr('Note')}><Textarea rows={3} placeholder={EXAMPLE.note} value={editing.notes || ''} onChange={(e) => setE('notes', e.target.value)}  />
              </Field>
            </div>
            <fieldset className="pt-3 border-t border-line">
              <legend className="float-left w-full mb-2 text-sm font-semibold text-slate-900">{tr('Contratto')}</legend>
              <div className="clear-both grid grid-cols-2 gap-3">
                <Field className="col-span-2" label={tr('Mandato')} error={errOf('mandateId')}>
                  <OptionSelect value={editing.mandateId} current={channelLabel(editing.mandateChannel)} options={options.mandates} empty={tr('Nessun mandato')} onChange={(v) => setE('mandateId', v)} />
                </Field>
                <Field label={tr('Fornitore')} error={errOf('supplierId')}>
                  <OptionSelect required={contract?.supplierId != null} value={editing.supplierId} current={editing.supplierName} options={options.suppliers} empty={contract?.supplierId == null ? editing.supplierName : tr('Scegli il fornitore')} onChange={(v) => setE('supplierId', v)} />
                </Field>
                <Field label={tr('Offerta / CTE')}><Input placeholder={EXAMPLE.offerta} value={editing.offerName || ''} onChange={(e) => setE('offerName', e.target.value || null)} /></Field>
                <Field label={tr('Fornitura POD/PDR')} error={errOf('supplyPointId')}>
                  <OptionSelect value={editing.supplyPointId} current={editing.podPdr || `#${editing.supplyPointId}`} options={options.supplyPoints} empty={tr('Generica o dual')} onChange={(v) => {
                    const sp = options.supplyPoints.find((x) => x.id === v);
                    setEditing((p) => p && { ...p, supplyPointId: v, commodity: sp && p.commodity !== 'DUAL' ? sp.commodity : p.commodity });
                  }} />
                </Field>
                <Field label={tr('Commodity')} error={errOf('commodity')}>
                  <Select value={editing.commodity} onChange={(e) => {
                    const sp = options.supplyPoints.find((x) => x.id === editing.supplyPointId);
                    const fits = !sp || e.target.value === 'DUAL' || sp.commodity === e.target.value;
                    setEditing((p) => p && { ...p, commodity: e.target.value, supplyPointId: fits ? p.supplyPointId : null });
                  }}>
                    <option value="LUCE">{tr('LUCE')}</option><option value="GAS">{tr('GAS')}</option><option value="DUAL">{tr('DUAL (Luce+Gas)')}</option>
                  </Select>
                </Field>
                <Field label={tr('Operazione')} error={errOf('operationType')}>
                  <Select value={editing.operationType} onChange={(e) => setE('operationType', e.target.value)}>
                    {OPERATION_CODES.map((o) => <option key={o} value={o}>{operationLabel(o)}</option>)}
                    {!OPERATION_CODES.some((o) => o === editing.operationType) && <option value={editing.operationType}>{operationLabel(editing.operationType)}</option>}
                  </Select>
                </Field>
                <Field label={tr('Codice pratica')}><Input value={editing.crmContractCode || ''} onChange={(e) => setE('crmContractCode', e.target.value || null)} className="font-mono" /></Field>
              </div>
            </fieldset>
            {err && ![...EDITED].some((k) => k === err.field) && <p role="alert" className="text-rose-700 font-medium">{err.text}</p>}
            <Link to={`/clienti/${editing.clientId}/pratiche`} className="inline-block font-semibold text-brand tap-link hover:underline">{tr('Apri la scheda del cliente')}</Link>
          </form>
      )}
    </SidePanel>
  );
}
