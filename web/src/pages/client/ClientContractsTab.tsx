import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { FileStack, Plus, ShieldCheck, FileText, Paperclip } from 'lucide-react';
import { clientJourney } from '@shared/client-journey';
import { missingContract } from '@shared/missing-data';
import { contactTypeFromClient } from '@shared/withdrawal';
import { api, ApiError, fieldErrorOf, type FieldError } from '../../api/client';
import { useFromHere } from '../../context/NavigationTrailContext';
import { AgentWarningsBanner } from '../../components/records/AgentWarningsBanner';
import { AttachmentBox } from '../../components/files/Attachments';
import { PdfComposerModal } from '../../components/files/PdfComposerModal';
import { AttachCteModal } from '../../components/files/AttachCteModal';
import { CommodityBadge } from '../../components/records/CommodityBadge';
import { ColumnPicker } from '../../components/ui/ColumnPicker';
import { CONTRACT_STATUSES, operationLabel, StatusBadge, statusLabel } from '../../components/records/StatusBadge';
import { WithdrawalNote } from '../../components/records/WithdrawalNote';
import { missingLabels, useConfirmMissing } from '../../components/records/useConfirmMissing';
import { fmtEuro } from '../../lib/format';
import { Button, DataTable, DateText, FilterBar, Notice, SidePanel, useDataTable, useFormSnapshot, usePanelClose, useToast, type DataColumn, cardClass } from '../../components/ui';
import { ContractFields, EDITED, NO_CTE_FILE, uploadCte, type ContractDraft } from '../contracts/ContractForm';
import { ContractEditPanel, noExpiry, SupplierCell, supplyChoice, type ContractRow } from '../contracts/shared';
import { usePortal } from '../../context/PortalContext';
import { hasSource, sourceFilter } from '../../lib/contract-source';
import { tr } from '../../i18n';
import { localDay } from '@shared/local-day';

type Row = Record<string, any>;
export interface MandateOpt { id: number; label: string; suppliers: Array<{ id: number; name: string }>; anySupplier: boolean }
export interface SupplierOpt { id: number; slug: string; name: string }

/** Tipo di contatto ed esecuzione anticipata di una pratica nuova partono dalla scheda cliente; senza un sì la seconda resta non indicata. */
const contactProposal = (client: Row) => ({ contactType: contactTypeFromClient(client.modalitaContatto), earlyExecution: client.rinunciaRipensamento ? true : null });

/** Pratica nuova: una bozza firmata oggi, con il fornitore da scegliere. */
const emptyContract = (client: Row): ContractDraft => ({
  ...contactProposal(client), supplierId: null, mandateId: null, supplyPointId: null, commodity: 'LUCE', operationType: 'SWITCH', priceType: 'FIX', offerName: null, cteModulisticaId: null,
  status: 'BOZZA', koReason: null, signDate: localDay(), activationDate: null, durationMonths: 12, isIndefinite: false, expiryDate: null,
  commissionExpected: null, commissionPaid: null, paymentDate: null, commissionReversed: null, reversalDate: null,
  summarySheetDate: null, contractCopyDate: null, hasPenalties: null, penaltiesNotes: null, crmContractCode: null, notes: null
});

/** Scheda cliente → Pratiche: elenco con filtri e nuova pratica con verifica delle regole. */
export function ClientContractsTab({ clientId, client, contracts, supplyPoints, media, suppliers, mandates, warnDays, withPda, onChanged }: {
  clientId: number;
  client: Row;
  contracts: Row[];
  supplyPoints: Row[];
  media: Row[];
  suppliers: SupplierOpt[];
  mandates: MandateOpt[];
  /** Preavviso delle scadenze nelle Impostazioni: colora quelle vicine */
  warnDays?: number;
  /** C'è almeno un modulo PDA da compilare */
  withPda: boolean;
  onChanged: () => Promise<void> | void;
}) {
  const toast = useToast();
  const confirmMissing = useConfirmMissing();
  const fromHere = useFromHere();
  const [ctSearch, setCtSearch] = useState('');
  const [ctStatusFilter, setCtStatusFilter] = useState('');
  const [ctCommFilter, setCtCommFilter] = useState('');
  const [ctSource, setCtSource] = useState('');
  const { hasPortals } = usePortal();
  const [showCtForm, setShowCtForm] = useState(false);
  const [ctForm, setCtForm] = useState<ContractDraft>(() => emptyContract(client));
  const prefilled = useRef(false);
  /** Modulo come proposto all'apertura: ci si torna chiudendo senza salvare */
  const ctSaved = useRef(ctForm);
  const [cte, setCte] = useState(NO_CTE_FILE);
  const [attachCteContract, setAttachCteContract] = useState<Row | null>(null);
  const [composerContractId, setComposerContractId] = useState<number | null>(null);
  const [showComposer, setShowComposer] = useState(false);
  const [creating, setCreating] = useState(false);
  const [blockError, setBlockError] = useState<{ message: string; link: string } | null>(null);
  const [err, setErr] = useState<FieldError | null>(null);
  const options = useMemo(() => ({ suppliers: suppliers.map((x) => ({ id: x.id, label: x.name })), mandates, supplyPoints: supplyPoints.map((x) => supplyChoice(x as { id: number; commodity: string })) }), [suppliers, mandates, supplyPoints]);

  // D14: "Nuova pratica" aperta con dati scritti e non salvati (confronto con il modulo proposto o con l'ultima pratica creata)
  const ctSnap = useFormSnapshot(`client-${clientId}-new-ct`, ctForm, { enabled: showCtForm, scope: `/clienti/${clientId}`, label: tr('Pratiche') });
  const { markSaved: markCtSaved } = ctSnap;
  // Scheda cliente cambiata nell'altra linguetta: la prossima pratica nuova parte dai valori di adesso
  useEffect(() => {
    if (showCtForm) return;
    const next = { ...ctSaved.current, ...contactProposal(client) };
    ctSaved.current = next;
    setCtForm(next);
    markCtSaved(next);
  }, [showCtForm, client.modalitaContatto, client.rinunciaRipensamento]); // eslint-disable-line react-hooks/exhaustive-deps -- solo questi due dati del cliente
  // Una sola scelta possibile di mandato, fornitore del mandato o fornitura: già compilata, finché non si scrive nulla
  useEffect(() => {
    if (!showCtForm || JSON.stringify(ctForm) !== JSON.stringify(ctSaved.current)) return;
    const mandate = mandates.length === 1 ? mandates[0] : null;
    const supply = supplyPoints.length === 1 ? supplyPoints[0] : null;
    const next = {
      ...ctForm,
      ...(mandate ? { mandateId: mandate.id, ...(mandate.suppliers.length === 1 ? { supplierId: mandate.suppliers[0].id } : {}) } : {}),
      ...(supply ? { supplyPointId: supply.id as number, commodity: supply.commodity as string } : {})
    };
    if (JSON.stringify(next) === JSON.stringify(ctForm)) return;
    ctSaved.current = next;
    setCtForm(next);
    markCtSaved(next);
  }, [showCtForm, mandates, supplyPoints]); // eslint-disable-line react-hooks/exhaustive-deps -- solo all'apertura o all'arrivo degli elenchi
  // Pulsanti del percorso in alto: ?pratica=ID apre la modifica, ?nuova=1 una pratica nuova (con ?da=ID stessa utenza)
  const [editing, setEditing] = useState<ContractRow | null>(null);
  const openEdit = (c: Row) => {
    const sp = supplyPoints.find((s) => s.id === c.supplyPointId);
    setEditing({ ...c, clientName: client.displayName, clientType: client.clientType, podPdr: sp?.code || null, supplyAddress: sp?.comune || '' } as ContractRow);
  };
  const [params, setParams] = useSearchParams();
  useEffect(() => {
    const edit = contracts.find((c) => String(c.id) === params.get('pratica'));
    const isNew = params.get('nuova') === '1';
    if (!edit && !isNew) return;
    if (edit) openEdit(edit);
    else {
      const from = contracts.find((c) => String(c.id) === params.get('da'));
      prefilled.current = Boolean(from);
      if (from) setCtForm((f) => ({ ...f, commodity: from.commodity, supplyPointId: from.supplyPointId ?? null }));
      setShowCtForm(true);
    }
    setParams({}, { replace: true });
  }, [params]); // eslint-disable-line react-hooks/exhaustive-deps -- il comando nell'indirizzo si esegue una volta sola
  // I dati ripresi dalla pratica di partenza sono la proposta, non modifiche dell'utente
  useEffect(() => {
    if (!prefilled.current || !showCtForm) return;
    prefilled.current = false;
    markCtSaved();
  }, [showCtForm, ctForm, markCtSaved]);
  const closeCt = usePanelClose(ctSnap.dirty || cte.file != null, () => { setShowCtForm(false); setErr(null); setCte(NO_CTE_FILE); setCtForm(ctSaved.current); ctSnap.markSaved(ctSaved.current); });

  const handleCreateContract = async (e: React.FormEvent) => {
    e.preventDefault();
    const sup = suppliers.find((s) => s.id === ctForm.supplierId);
    if (!sup) { toast.error(tr('Scegli prima il fornitore.')); return; }
    if (!(await confirmMissing(missingLabels(missingContract(ctForm))))) return;
    setCreating(true);
    setBlockError(null);
    setErr(null);
    try {
      const res = await api<{ contract: { id: number }; commissionFromPlan: number | null; attachedCte?: { filledCount: number } | null }>('/api/contracts', {
        method: 'POST',
        body: JSON.stringify({
          ...ctForm,
          clientId,
          supplierName: sup.name,
          ridFlag: true,
          attachCteToClient: cte.copy
        })
      });
      // La pratica è già creata: una CTE non allegata si dice a parte
      try { await uploadCte(cte, clientId, res.contract.id, ctForm.supplyPointId); } catch (ex) { toast.error(tr('CTE non allegata: {{message}}', { message: (ex as Error).message })); }
      toast.success(res.commissionFromPlan != null ? tr('Pratica creata. Provvigione attesa {{commissionFromPlan}}, dal piano del mandato.', { commissionFromPlan: fmtEuro(res.commissionFromPlan) }) : tr('Pratica creata.'));
      const next = emptyContract(client);
      setCtForm(next);
      setCte(NO_CTE_FILE);
      ctSnap.markSaved(next);
      ctSaved.current = next;
      setShowCtForm(false);
    } catch (ex) {
      if (ex instanceof ApiError && ex.status === 403 && ex.data.code === 'AGENT_PROFILE_INCOMPLETE') {
        setBlockError({
          message: ex.message,
          link: typeof ex.data.link === 'string' ? ex.data.link : '/impostazioni/profilo#account'
        });
      } else setErr(fieldErrorOf(ex));
      toast.error(tr('Pratica non creata: {{message}}', { message: (ex as Error).message }));
      return;
    } finally {
      setCreating(false);
    }
    await onChanged();
  };

  const filteredContracts = useMemo(() => {
    return contracts.filter((c) => {
      if (ctStatusFilter && c.status !== ctStatusFilter) return false;
      if (hasPortals && !hasSource(c, ctSource)) return false;
      if (ctCommFilter && c.commodity !== ctCommFilter) return false;
      if (ctSearch.trim()) {
        const needle = ctSearch.trim().toLowerCase();
        const hay = `${c.supplierName || ''} ${c.offerName || ''} ${c.notes || ''} ${c.crmContractCode || ''}`.toLowerCase();
        if (!hay.includes(needle)) return false;
      }
      return true;
    });
  }, [contracts, ctStatusFilter, ctCommFilter, ctSearch, ctSource, hasPortals]);

  // Tabella unica (lotto v13): ordinamento già salvato ('client-contracts') mantenuto, colonne scelte dall'utente (D4)
  type CtCol = 'supplierName' | 'commodity' | 'signDate' | 'expiryDate' | 'status' | 'docs' | 'notes';
  const ctColumns = useMemo<DataColumn<Record<string, any>, CtCol>[]>(() => [
    {
      key: 'supplierName', label: tr('Fornitore / Offerta'), required: true, primary: true, sortValue: (c) => c.supplierName || '',
      render: (c) => (
        <div className="space-y-0.5">
          <SupplierCell name={c.supplierName || ''} offer={c.offerName} origin={c.origin} always />
          {c.hasPenalties ? (
            <span title={c.penaltiesNotes || tr('Penali di contratto presenti')} className="inline-block rounded-full bg-amber-100 border border-amber-300 px-1.5 py-0 text-[10px] font-semibold text-amber-900">
              {tr('Penali')}
            </span>
          ) : null}
        </div>
      )
    },
    { key: 'commodity', label: tr('Fornitura e operazione'), className: 'font-medium', sortValue: (c) => `${c.commodity || ''} ${c.operationType || ''}`, render: (c) => <span className="inline-flex items-center gap-1.5"><CommodityBadge commodity={c.commodity} /> {operationLabel(c.operationType)}</span> },
    { key: 'signDate', label: tr('Data firma'), sortValue: (c) => c.signDate || '', render: (c) => <><DateText value={c.signDate} /><WithdrawalNote brief clientType={client.clientType} contract={c} className="min-w-32 max-w-52" /></> },
    {
      key: 'expiryDate', label: tr('Scadenza contratto'), className: 'whitespace-nowrap', card: 'aside', sortValue: (c) => c.expiryDate || (c.isIndefinite ? '9998-12-31' : '9999-12-31'),
      render: (c) => (c.expiryDate ? <DateText value={c.expiryDate} relative={['ATTIVO', 'SCADUTO'].includes(c.status)} warnDays={warnDays} /> : noExpiry(c))
    },
    { key: 'status', label: tr('Stato'), sortValue: (c) => c.status || '', render: (c) => <StatusBadge status={c.status} /> },
    // Fase 33: contratto firmato e altri documenti della pratica accanto alla pratica (le bollette stanno nelle Forniture)
    {
      key: 'docs', label: tr('Documenti'), render: (c) => {
        const ctMedia = media.filter((m) => m.contractId === c.id && !String(m.category).startsWith('BOLLETTA_'));
        const needsSigned = c.operationType !== 'STORICO_BOLLETTA' && !['BOZZA', 'KO', 'SUPERATO', 'CHIUSO'].includes(c.status);
        const hasSigned = ctMedia.some((m) => m.category === 'PDA_FIRMATA');
        return (
          <div className="space-y-1">
            <AttachmentBox compact clientId={clientId} title={tr('contratto firmato')} uploadCategory="PDA_FIRMATA" otherCategories={['PDA_PRECOMPILATA', 'CTE_PRECOMPILATA', 'CTE_FIRMATA', 'SCHEDA_SINTETICA']} contractId={c.id} onChanged={onChanged}
              linkedTo={tr('Pratica {{supplierName}} {{commodity}}{{v}}', { supplierName: c.supplierName, commodity: tr(c.commodity), v: c.signDate ? ` (${String(c.signDate).slice(0, 4)})` : '' })}
              required={needsSigned}
              satisfied={hasSigned}
              requiredReason={tr('Contratto firmato mancante')}
              items={ctMedia} />
            <div className="flex flex-wrap items-center gap-2 text-[11px]">
              <button type="button" onClick={() => setAttachCteContract(c)} className="inline-flex items-center gap-0.5 font-medium text-brand hover:underline cursor-pointer">
                <Paperclip className="w-3 h-3" aria-hidden="true" /> {tr('Allega CTE')}
              </button>
              {media.some((m) => m.contractId === c.id) && (
                <button type="button" onClick={() => { setComposerContractId(c.id); setShowComposer(true); }} className="inline-flex items-center gap-0.5 font-medium text-slate-600 hover:text-brand hover:underline cursor-pointer">
                  <FileStack className="w-3 h-3" aria-hidden="true" /> {tr('PDF unico')}
                </button>
              )}
            </div>
          </div>
        );
      }
    },
    {
      // Note lunghe (spesso importate) su due righe; il testo intero compare passando sopra
      key: 'notes', label: tr('Note'), className: 'text-slate-600 max-w-xs',
      render: (c) => {
        const t = `${c.crmContractCode ? `[${c.crmContractCode}] ` : ''}${c.notes || c.koReason || '—'}`;
        return <span className="line-clamp-2" title={t}>{t}</span>;
      }
    }
  ], [media, clientId, client.clientType, warnDays, onChanged]);
  const ctTable = useDataTable({ rows: filteredContracts, columns: ctColumns, rowKey: (c) => c.id, persistKey: 'client-contracts', defaultSort: { key: 'expiryDate' } });
  const journey = clientJourney({ client, supplyPoints, contracts, media }, localDay(), warnDays);
  const pdaTo = `/pratiche/moduli?clientId=${clientId}${journey.contract && journey.situation !== 'rinnovo' && journey.situation !== 'ko' ? `&pratica=${journey.contract.id}` : ''}`;

  return (
    <div className="space-y-4">
      <SidePanel
        open={showCtForm}
        width="max-w-lg"
        title={tr('Nuova pratica')}
        subtitle={client.displayName}
        onClose={closeCt}
        footer={
          <>
            <Button onClick={closeCt} disabled={creating}>{tr('Annulla')}</Button>
            <Button type="submit" form="new-contract" loading={creating} variant="primary">{tr('Crea pratica')}</Button>
          </>
        }
      >
        <div className="space-y-4">
          {blockError && (
            <Notice tone="error" role="alert">
              <span>{blockError.message}</span>{' '}
              <Link to={blockError.link} className="font-semibold underline tap-link">{tr('Completa il profilo')}</Link>
            </Notice>
          )}
          <form id="new-contract" onSubmit={handleCreateContract} className="space-y-3">
            {showCtForm && <ContractFields value={ctForm} onChange={(patch) => setCtForm((f) => ({ ...f, ...patch }))} options={options} clientId={clientId} clientType={client.clientType} errorOf={(k) => err?.field === k && err.text} cte={cte} onCte={setCte} isNew />}
            {err && !EDITED.some((k) => k === err.field) && <p role="alert" className="text-xs text-rose-700 font-medium">{err.text}</p>}
          </form>
        </div>
      </SidePanel>

      <AgentWarningsBanner />

      <FilterBar
        search={{ value: ctSearch, onChange: setCtSearch, placeholder: tr('Filtra fornitore, offerta, note, CRM...'), label: tr('Cerca pratiche') }}
        filters={[
          { key: 'commodity', label: tr('Fornitura'), value: ctCommFilter, onChange: setCtCommFilter, allLabel: tr('Tutte le forniture'), options: ['LUCE', 'GAS', 'DUAL'].map((value) => ({ value, label: tr(value) })) },
          { key: 'status', label: tr('Stato'), value: ctStatusFilter, onChange: setCtStatusFilter, allLabel: tr('Tutti gli stati'), options: CONTRACT_STATUSES.map((value) => ({ value, label: statusLabel(value) })) },
          ...sourceFilter(contracts, ctSource, setCtSource, hasPortals)
        ]}
        resultCount={filteredContracts.length}
        onReset={() => { setCtSearch(''); setCtCommFilter(''); setCtStatusFilter(''); setCtSource(''); }}
      >
        <ColumnPicker cols={ctTable.cols} />
        <Link
          to={`/pratiche/verifica?clientId=${clientId}`}
          state={fromHere(client.displayName)}
          className="inline-flex items-center gap-1.5 rounded-md border border-field bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 focus-ring"
        >
          <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" /> {tr('Verifica regole')}
        </Link>
        {withPda && <Link
          to={pdaTo}
          state={fromHere(client.displayName)}
          className="inline-flex items-center gap-1.5 rounded-md border border-field bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 focus-ring"
        >
          <FileText className="w-3.5 h-3.5" aria-hidden="true" /> {tr('Compila PDA')}
        </Link>}
        <Button onClick={() => setShowCtForm(true)} variant="primary"><Plus className="w-4 h-4" /> {tr('Nuova pratica')}</Button>
      </FilterBar>

      <div className={`${cardClass} overflow-hidden`}>
        <DataTable table={ctTable} rowActions={(c) => <Button variant="link" className="max-md:p-2" onClick={() => openEdit(c)}>{tr('Modifica')}</Button>} caption={tr('Pratiche del cliente')} empty={<div className="px-4 py-6 text-center text-muted">{tr('Nessuna pratica trovata.')}</div>} />
      </div>
      <ContractEditPanel contract={editing} onClose={() => setEditing(null)} onSaved={() => onChanged()} />
      {attachCteContract && (
        <AttachCteModal
          clientId={clientId}
          contractId={attachCteContract.id}
          supplyPointId={attachCteContract.supplyPointId}
          suppliers={suppliers}
          defaultSupplierId={attachCteContract.supplierId}
          onDone={onChanged}
          onClose={() => setAttachCteContract(null)}
        />
      )}
      {showComposer && (
        <PdfComposerModal
          clientId={clientId}
          media={media}
          contracts={contracts}
          defaultContractId={composerContractId}
          onSaved={onChanged}
          onClose={() => { setShowComposer(false); setComposerContractId(null); }}
        />
      )}
    </div>
  );
}
