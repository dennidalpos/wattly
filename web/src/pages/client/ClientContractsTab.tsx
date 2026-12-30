import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { FileStack, Plus, ShieldCheck, FileText, Paperclip } from 'lucide-react';
import { clientJourney } from '@shared/client-journey';
import { formatStandardMediaName } from '@shared/media-naming';
import { missingContract } from '@shared/missing-data';
import { contactTypeFromClient } from '@shared/withdrawal';
import { api, ApiError } from '../../api/client';
import { fieldToneClass, ValidationBadge } from '../../components/records/ValidationBadge';
import { useFromHere } from '../../context/NavigationTrailContext';
import { AgentWarningsBanner } from '../../components/records/AgentWarningsBanner';
import { AttachmentBox } from '../../components/files/Attachments';
import { PdfComposerModal } from '../../components/files/PdfComposerModal';
import { AttachCteModal } from '../../components/files/AttachCteModal';
import { CommodityBadge } from '../../components/records/CommodityBadge';
import { ColumnPicker } from '../../components/ui/ColumnPicker';
import type { RuleSourcesInfo } from '../../components/suppliers/RuleSources';
import { RuleChecklistPanel, type RuleReport } from '../../components/suppliers/RuleChecklistPanel';
import { CONTRACT_STATUSES, operationLabel, StatusBadge, statusLabel } from '../../components/records/StatusBadge';
import { WithdrawalNote } from '../../components/records/WithdrawalNote';
import { missingLabels, useConfirmMissing } from '../../components/records/useConfirmMissing';
import { EXAMPLE } from '../../lib/examples';
import type { RulesOf } from '../../lib/affiliations';
import { fmtEuro } from '../../lib/format';
import { useLatest } from '../../lib/useLatest';
import { Button, DataTable, DateText, Field, Input, FilterBar, Notice, Select, SidePanel, useDataTable, useFormSnapshot, usePanelClose, useToast, type DataColumn, cardClass } from '../../components/ui';
import { ContactFields, ContractEditPanel, SupplierCell, type ContractRow } from '../contracts/shared';
import { tr } from '../../i18n';
import { localDay } from '@shared/local-day';

type Row = Record<string, any>;
export interface MandateOpt { id: number; label: string; suppliers: Array<{ id: number; name: string }>; anySupplier: boolean }
export interface SupplierOpt { id: number; slug: string; name: string }

/** Tipo di contatto ed esecuzione anticipata di una pratica nuova partono dalla scheda cliente; senza un sì la seconda resta non indicata. */
const contactProposal = (client: Row): Row => ({ contactType: contactTypeFromClient(client.modalitaContatto), earlyExecution: client.rinunciaRipensamento ? true : null });

/** Pratica nuova: fornitore e stato si scelgono, non si propongono, così non si salvano per sbaglio. */
const emptyContract = (client: Row): Row => ({ ...contactProposal(client), supplierId: '', mandateId: '', commodity: 'LUCE', operationType: 'SWITCH', priceType: 'FIX', offerName: '', cteModulisticaId: '', attachCteToClient: true, hasPenalties: '', penaltiesNotes: '', status: '', durationMonths: 12, signDate: localDay(), supplyPointId: '', commissionExpected: '', ridFlag: true });

/** Scheda cliente → Pratiche: elenco con filtri e nuova pratica con verifica delle regole. */
export function ClientContractsTab({ clientId, client, contracts, supplyPoints, media, suppliers, mandates, warnDays, onChanged }: {
  clientId: number;
  client: Row;
  contracts: Row[];
  supplyPoints: Row[];
  media: Row[];
  suppliers: SupplierOpt[];
  mandates: MandateOpt[];
  /** Preavviso delle scadenze nelle Impostazioni: colora quelle vicine */
  warnDays?: number;
  onChanged: () => Promise<void> | void;
}) {
  const toast = useToast();
  const confirmMissing = useConfirmMissing();
  const fromHere = useFromHere();
  const [ctSearch, setCtSearch] = useState('');
  const [ctStatusFilter, setCtStatusFilter] = useState('');
  const [ctCommFilter, setCtCommFilter] = useState('');
  const [showCtForm, setShowCtForm] = useState(false);
  const [ctForm, setCtForm] = useState<Record<string, any>>(() => emptyContract(client));
  const prefilled = useRef(false);
  /** Modulo come proposto all'apertura: ci si torna chiudendo senza salvare */
  const ctSaved = useRef(ctForm);
  const [planAmount, setPlanAmount] = useState<number | null>(null);
  const [levelMissing, setLevelMissing] = useState(false);
  const [cteOptions, setCteOptions] = useState<Array<{ id: number; fileName: string; expiryDate: string | null; sourceLabel: string; hasLocalFile: boolean }>>([]);
  const [manualCteFile, setManualCteFile] = useState<File | null>(null);
  const [manualCteLabel, setManualCteLabel] = useState('');
  const [attachCteContract, setAttachCteContract] = useState<Row | null>(null);
  const [composerContractId, setComposerContractId] = useState<number | null>(null);
  const [showComposer, setShowComposer] = useState(false);
  const [creating, setCreating] = useState(false);
  const [blockError, setBlockError] = useState<{ message: string; link: string } | null>(null);
  const [ruleReport, setRuleReport] = useState<RuleReport | null>(null);
  const [ruleSources, setRuleSources] = useState<RuleSourcesInfo | null>(null);
  const [ruleSupplierName, setRuleSupplierName] = useState('');
  const [rulesOf, setRulesOf] = useState<RulesOf | null>(null);
  const startCheck = useLatest();
  /** Toglie l'esito della verifica, anche quello ancora in arrivo */
  const dropCheck = useCallback(() => { startCheck(); setRuleReport(null); }, [startCheck]);
  // L'esito vale per le scelte con cui è stato chiesto
  useEffect(dropCheck, [dropCheck, ctForm.mandateId, ctForm.supplierId, ctForm.supplyPointId, ctForm.commodity, ctForm.operationType, ctForm.contactType]);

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
      ...(mandate ? { mandateId: String(mandate.id), ...(mandate.suppliers.length === 1 ? { supplierId: String(mandate.suppliers[0].id) } : {}) } : {}),
      ...(supply ? { supplyPointId: String(supply.id), commodity: supply.commodity } : {})
    };
    if (JSON.stringify(next) === JSON.stringify(ctForm)) return;
    ctSaved.current = next;
    prefilled.current = true;
    setCtForm(next);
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
      if (from) setCtForm((f) => ({ ...f, commodity: from.commodity, supplyPointId: from.supplyPointId ? String(from.supplyPointId) : '' }));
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
  const closeCt = usePanelClose(ctSnap.dirty, () => { setShowCtForm(false); dropCheck(); setCtForm(ctSaved.current); ctSnap.markSaved(ctSaved.current); });

  // Offerte CTE disponibili in archivio per il fornitore scelto
  useEffect(() => {
    setCteOptions([]);
    if (!showCtForm || !ctForm.supplierId) return;
    let stale = false;
    const qs = new URLSearchParams({ supplierId: String(ctForm.supplierId), commodity: String(ctForm.commodity || '') });
    api<{ options: Array<{ id: number; fileName: string; expiryDate: string | null; sourceLabel: string; hasLocalFile: boolean }> }>(`/api/modulistica/cte-options?${qs}`)
      .then((r) => { if (!stale) setCteOptions(r.options); })
      .catch(() => {});
    return () => { stale = true; };
  }, [showCtForm, ctForm.supplierId, ctForm.commodity]);

  // Importo previsto dal piano del mandato (D5): se il campo resta vuoto lo scrive il server al salvataggio
  useEffect(() => {
    setPlanAmount(null); setLevelMissing(false);
    if (!showCtForm || !ctForm.mandateId || !ctForm.supplierId) return;
    let stale = false;
    const t = window.setTimeout(() => {
      const qs = new URLSearchParams({
        clientId: String(clientId), mandateId: String(ctForm.mandateId), supplierId: String(ctForm.supplierId),
        commodity: ctForm.commodity, offerName: ctForm.offerName || '', signDate: ctForm.signDate || ''
      });
      api<{ plan: { amount: number } | null; levelMissing: boolean }>(`/api/commission-plans/match?${qs}`).then((r) => { if (!stale) { setPlanAmount(r.plan?.amount ?? null); setLevelMissing(r.levelMissing); } }).catch(() => {});
    }, 250);
    return () => { stale = true; window.clearTimeout(t); };
  }, [showCtForm, clientId, ctForm.mandateId, ctForm.supplierId, ctForm.commodity, ctForm.offerName, ctForm.signDate]);

  const runRuleCheck = async () => {
    if (!ctForm.supplierId) { toast.error(tr('Scegli prima il fornitore.')); return; }
    const isLast = startCheck();
    try {
      const res = await api<{ supplier: { name: string }; rulesOf: RulesOf; report: RuleReport; sources: RuleSourcesInfo }>('/api/contracts/validate-rules', {
        method: 'POST',
        body: JSON.stringify({
          clientId,
          supplierId: Number(ctForm.supplierId),
          // Regole e zone possono cambiare con l'agenzia: valgono quelle del mandato scelto
          mandateId: ctForm.mandateId ? Number(ctForm.mandateId) : null,
          supplyPointId: ctForm.supplyPointId ? Number(ctForm.supplyPointId) : null,
          commodity: ctForm.commodity,
          operationType: ctForm.operationType,
          priceType: ctForm.priceType,
          ridFlag: ctForm.ridFlag,
          contactType: ctForm.contactType
        })
      });
      if (!isLast()) return;
      setRuleReport(res.report);
      setRuleSources(res.sources);
      setRulesOf(res.rulesOf);
      setRuleSupplierName(res.supplier.name);
    } catch (ex) {
      if (isLast()) toast.error(tr('Verifica non riuscita: {{message}}', { message: (ex as Error).message }));
    }
  };

  const handleCreateContract = async (e: React.FormEvent) => {
    e.preventDefault();
    const sup = suppliers.find((s) => String(s.id) === String(ctForm.supplierId));
    if (!sup) { toast.error(tr('Scegli prima il fornitore.')); return; }
    if (!(await confirmMissing(missingLabels(missingContract(ctForm))))) return;
    setCreating(true);
    setBlockError(null);
    try {
      const res = await api<{ contract: { id: number }; commissionFromPlan: number | null; attachedCte?: { filledCount: number } | null }>('/api/contracts', {
        method: 'POST',
        body: JSON.stringify({
          ...ctForm,
          clientId,
          supplierId: sup.id,
          supplierName: sup.name,
          status: ctForm.status || 'BOZZA',
          mandateId: ctForm.mandateId ? Number(ctForm.mandateId) : null,
          supplyPointId: ctForm.supplyPointId ? Number(ctForm.supplyPointId) : null,
          cteModulisticaId: ctForm.cteModulisticaId ? Number(ctForm.cteModulisticaId) : null,
          attachCteToClient: Boolean(ctForm.attachCteToClient),
          hasPenalties: ctForm.hasPenalties === '' ? null : ctForm.hasPenalties === '1',
          penaltiesNotes: ctForm.hasPenalties === '1' ? ctForm.penaltiesNotes || null : null
        })
      });
      if (manualCteFile && res.contract?.id) {
        const fd = new FormData();
        fd.append('clientId', String(clientId));
        fd.append('category', 'CTE_PRECOMPILATA');
        fd.append('customLabel', manualCteLabel);
        fd.append('renameStandard', '1');
        fd.append('contractId', String(res.contract.id));
        if (ctForm.supplyPointId) fd.append('supplyPointId', String(ctForm.supplyPointId));
        fd.append('files', manualCteFile);
        await api('/api/media/upload', { method: 'POST', body: fd }).catch(() => {});
      }
      toast.success(res.commissionFromPlan != null ? tr('Pratica creata. Provvigione attesa {{commissionFromPlan}}, dal piano del mandato.', { commissionFromPlan: fmtEuro(res.commissionFromPlan) }) : tr('Pratica creata.'));
      const next = emptyContract(client);
      setCtForm(next);
      setManualCteFile(null);
      setManualCteLabel('');
      ctSnap.markSaved(next);
      ctSaved.current = next;
      setShowCtForm(false);
      dropCheck();
    } catch (ex) {
      if (ex instanceof ApiError && ex.status === 403 && ex.data.code === 'AGENT_PROFILE_INCOMPLETE') {
        setBlockError({
          message: ex.message,
          link: typeof ex.data.link === 'string' ? ex.data.link : '/impostazioni/profilo#account'
        });
      }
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
      if (ctCommFilter && c.commodity !== ctCommFilter) return false;
      if (ctSearch.trim()) {
        const needle = ctSearch.trim().toLowerCase();
        const hay = `${c.supplierName || ''} ${c.offerName || ''} ${c.notes || ''} ${c.crmContractCode || ''}`.toLowerCase();
        if (!hay.includes(needle)) return false;
      }
      return true;
    });
  }, [contracts, ctStatusFilter, ctCommFilter, ctSearch]);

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
    { key: 'commodity', label: tr('Fornitura / Op.'), className: 'font-medium', sortValue: (c) => `${c.commodity || ''} ${c.operationType || ''}`, render: (c) => <span className="inline-flex items-center gap-1.5"><CommodityBadge commodity={c.commodity} /> {operationLabel(c.operationType)}</span> },
    { key: 'signDate', label: tr('Stipula'), sortValue: (c) => c.signDate || '', render: (c) => <><DateText value={c.signDate} /><WithdrawalNote brief clientType={client.clientType} contract={c} className="min-w-32 max-w-52" /></> },
    {
      key: 'expiryDate', label: tr('Scadenza CE'), className: 'whitespace-nowrap', card: 'aside', sortValue: (c) => c.expiryDate || (c.isIndefinite ? '9998-12-31' : '9999-12-31'),
      render: (c) => (c.expiryDate ? <DateText value={c.expiryDate} relative={['ATTIVO', 'SCADUTO'].includes(c.status)} warnDays={warnDays} /> : (c.isIndefinite ? tr('Indeterminato') : tr('Da attivazione')))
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
  const pdaTo = `/offerte/moduli?clientId=${clientId}${journey.contract && journey.situation !== 'rinnovo' && journey.situation !== 'ko' ? `&pratica=${journey.contract.id}` : ''}`;

  return (
    <div className="space-y-4">
      <SidePanel
        open={showCtForm}
        width="max-w-lg"
        title={tr('Nuova pratica')}
        subtitle={tr('Verifica le regole del fornitore prima di crearla.')}
        onClose={closeCt}
        footer={
          <>
            <Button onClick={closeCt} disabled={creating}>{tr('Annulla')}</Button>
            <Button onClick={runRuleCheck} variant="secondary" icon={<ShieldCheck className="w-4 h-4" />}>{tr('Verifica regole')}</Button>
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
          {/* L'esito della verifica sta in alto: si vede appena arriva, senza scorrere */}
          {ruleReport && <RuleChecklistPanel report={ruleReport} supplierName={ruleSupplierName} rulesOf={rulesOf} sources={ruleSources} />}
          <form id="new-contract" onSubmit={handleCreateContract} className="grid grid-cols-2 gap-3 text-xs">
            <div className="col-span-2">
              <Field label={tr('Mandato')}>
              <Select
                value={ctForm.mandateId || ''}
                onChange={(e) => {
                  const m = mandates.find((x) => String(x.id) === e.target.value);
                  // Il fornitore deve essere tra quelli del mandato (se il mandato li elenca)
                  const keep = !m || m.anySupplier || m.suppliers.some((s) => String(s.id) === String(ctForm.supplierId));
                  setCtForm({ ...ctForm, mandateId: e.target.value, supplierId: m?.suppliers.length === 1 ? String(m.suppliers[0].id) : keep ? ctForm.supplierId : '' });
                }}
              >
                <option value="">{mandates.length ? tr('Nessun mandato') : tr('Nessun mandato attivo')}</option>
                {mandates.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
              </Select>
              </Field>
              {mandates.length === 0 && <Link to="/fornitori/mandati" className="text-sky-700 tap-link hover:underline">{tr('Aggiungi i mandati dell\'agente')}</Link>}
            </div>
            <Field label={<>{tr('Fornitore')}<ValidationBadge value={ctForm.supplierId} isValid={Boolean(ctForm.supplierId)} required /></>}>
              <Select required value={ctForm.supplierId} onChange={(e) => setCtForm({ ...ctForm, supplierId: e.target.value })} className={fieldToneClass(ctForm.supplierId, Boolean(ctForm.supplierId), { required: true })}>
                <option value="">{tr('Scegli il fornitore')}</option>
                {(() => {
                  const m = mandates.find((x) => String(x.id) === String(ctForm.mandateId));
                  const list = m && !m.anySupplier ? suppliers.filter((s) => m.suppliers.some((ms) => ms.id === s.id)) : suppliers;
                  return list.map((s) => <option key={s.id} value={s.id}>{s.name}</option>);
                })()}
              </Select>
            </Field>
            <Field label={tr('Fornitura POD/PDR')}>
              <Select value={ctForm.supplyPointId} onChange={(e) => {
                const sp = supplyPoints.find((x) => String(x.id) === e.target.value);
                // Luce con un POD, gas con un PDR; una pratica dual resta dual
                setCtForm({ ...ctForm, supplyPointId: e.target.value, commodity: sp && ctForm.commodity !== 'DUAL' ? sp.commodity : ctForm.commodity });
              }}>
                <option value="">{tr('Generica o dual')}</option>
                {supplyPoints.map((sp) => <option key={sp.id} value={sp.id}>{tr(sp.commodity)} - {sp.code || sp.notes || `#${sp.id}`}</option>)}
              </Select>
            </Field>
            <Field label={tr('Operazione')}>
              <Select value={ctForm.operationType} onChange={(e) => setCtForm({ ...ctForm, operationType: e.target.value })}>
                <option value="SWITCH">{tr('Switch')}</option><option value="VOLTURA">{tr('Voltura')}</option><option value="SUBENTRO">{tr('Subentro')}</option><option value="PRIMA_ATTIVAZIONE">{tr('Prima attivazione')}</option><option value="RINNOVO">{tr('Rinnovo')}</option>
              </Select>
            </Field>
            <Field label={tr('Commodity')}>
              <Select value={ctForm.commodity} onChange={(e) => {
                const sp = supplyPoints.find((x) => String(x.id) === String(ctForm.supplyPointId));
                const fits = !sp || e.target.value === 'DUAL' || sp.commodity === e.target.value;
                setCtForm({ ...ctForm, commodity: e.target.value, supplyPointId: fits ? ctForm.supplyPointId : '' });
              }}>
                <option value="LUCE">{tr('LUCE')}</option><option value="GAS">{tr('GAS')}</option><option value="DUAL">{tr('DUAL (Luce+Gas)')}</option>
              </Select>
            </Field>
            <Field className="col-span-2" label={<>{tr('Stato')}<ValidationBadge value={ctForm.status} isValid={Boolean(ctForm.status)} required /></>}>
              <Select value={ctForm.status} onChange={(e) => setCtForm({ ...ctForm, status: e.target.value })} className={fieldToneClass(ctForm.status, Boolean(ctForm.status), { required: true })}>
                <option value="">{tr('Scegli lo stato')}</option>
                {CONTRACT_STATUSES.map((s) => <option key={s} value={s}>{statusLabel(s)}</option>)}
              </Select>
            </Field>
            <Field className="col-span-2" label={tr('Offerta CTE da archivio (scaricate/aggiornate)')}>
              <Select
                value={ctForm.cteModulisticaId || ''}
                onChange={(e) => {
                  const id = e.target.value;
                  const opt = cteOptions.find((o) => String(o.id) === id);
                  setCtForm({
                    ...ctForm,
                    cteModulisticaId: id,
                    offerName: opt ? opt.fileName.replace(/\.pdf$/i, '') : ctForm.offerName
                  });
                }}
              >
                <option value="">{cteOptions.length > 0 ? tr('Inserimento manuale / scegli una CTE…') : tr('Nessuna CTE disponibile per questo fornitore')}</option>
                {cteOptions.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.fileName}{o.expiryDate ? ` (scad. ${o.expiryDate})` : ''} [{o.sourceLabel}]
                  </option>
                ))}
              </Select>
            </Field>
            {ctForm.cteModulisticaId && (
              <div className="col-span-2">
                <label className="inline-flex items-center gap-2 text-slate-700 cursor-pointer">
                  <input type="checkbox" checked={Boolean(ctForm.attachCteToClient)} onChange={(e) => setCtForm({ ...ctForm, attachCteToClient: e.target.checked })} className="accent-brand" />
                  <span>{tr('Allega copia storica della CTE alla pratica (precompilabile e da firmare)')}</span>
                </label>
              </div>
            )}
            <Field className="col-span-2" label={tr('Offerta / CTE')}><Input placeholder={EXAMPLE.offerta} value={ctForm.offerName} onChange={(e) => setCtForm({ ...ctForm, offerName: e.target.value })} /></Field>
            <Field className="col-span-2" label={tr('Oppure carica CTE manuale (PDF)')}>
              <div className="space-y-2">
                <input type="file" accept=".pdf,application/pdf" onChange={(e) => setManualCteFile(e.target.files?.[0] || null)} className="block w-full text-xs text-slate-600 file:mr-2 file:rounded file:border file:border-field file:bg-slate-50 file:px-2 file:py-1 file:text-xs file:font-medium hover:file:bg-slate-100" />
                {manualCteFile && (
                  <>
                    <Input value={manualCteLabel} onChange={(e) => setManualCteLabel(e.target.value)} placeholder={tr('Testo aggiuntivo (es. Offerta Fix 12 mesi)')} maxLength={80} />
                    <p className="text-[11px] text-slate-600">
                      {tr('Nome archiviato:')} <code className="font-mono font-semibold">{formatStandardMediaName('CTE_PRECOMPILATA', manualCteLabel, manualCteFile.name)}</code>
                    </p>
                  </>
                )}
              </div>
            </Field>
            <Field label={tr('Penali di contratto')}>
              <Select value={ctForm.hasPenalties} onChange={(e) => setCtForm({ ...ctForm, hasPenalties: e.target.value })}>
                <option value="">{tr('Da verificare')}</option>
                <option value="0">{tr('No')}</option>
                <option value="1">{tr('Sì, presenti')}</option>
              </Select>
            </Field>
            <Field label={tr('Dettagli penali')}>
              <Input disabled={ctForm.hasPenalties !== '1'} placeholder={tr('Es. importo o vincolo mesi')} value={ctForm.penaltiesNotes} onChange={(e) => setCtForm({ ...ctForm, penaltiesNotes: e.target.value })} />
            </Field>
            <Field label={<>{tr('Durata (mesi)')}<ValidationBadge value={String(ctForm.durationMonths ?? '')} isValid={!ctForm.durationMonths || Number(ctForm.durationMonths) > 0} /></>}>
              <Input type="number" placeholder={EXAMPLE.durata} value={ctForm.durationMonths} onChange={(e) => setCtForm({ ...ctForm, durationMonths: e.target.value ? Number(e.target.value) : '' })} className={fieldToneClass(String(ctForm.durationMonths ?? ''), !ctForm.durationMonths || Number(ctForm.durationMonths) > 0)} />
            </Field>
            <Field label={tr('Data firma')}><Input type="date" value={ctForm.signDate} onChange={(e) => setCtForm({ ...ctForm, signDate: e.target.value })} /></Field>
            <ContactFields value={ctForm} onChange={(v) => setCtForm({ ...ctForm, ...v })} />
            <WithdrawalNote className="col-span-2" clientType={client.clientType} contract={{ ...ctForm, status: ctForm.status || 'BOZZA' }} />
            <div>
              <label htmlFor="ct-commission" className="block font-semibold text-slate-600 mb-1">{tr('Provvigione attesa €')}</label>
              <Input id="ct-commission" placeholder={EXAMPLE.importo} type="number" step="0.01" min={0} value={ctForm.commissionExpected} onChange={(e) => setCtForm({ ...ctForm, commissionExpected: e.target.value })} aria-describedby="ct-commission-hint" />
              {levelMissing && <p className="mt-1 text-amber-800">{tr('Il piano ha importi per livello: scrivi il livello nel mandato.')}</p>}
              {planAmount != null && <p id="ct-commission-hint" className="mt-1 text-slate-600">{ctForm.commissionExpected === '' ? tr('Vuoto: si usa il piano del mandato, {{planAmount}}', { planAmount: fmtEuro(planAmount) }) : tr('Il piano del mandato prevede {{planAmount}}', { planAmount: fmtEuro(planAmount) })}</p>}
            </div>
          </form>
        </div>
      </SidePanel>

      <AgentWarningsBanner />

      <FilterBar
        search={{ value: ctSearch, onChange: setCtSearch, placeholder: tr('Filtra fornitore, offerta, note, CRM...'), label: tr('Cerca pratiche') }}
        filters={[
          { key: 'commodity', label: tr('Fornitura'), value: ctCommFilter, onChange: setCtCommFilter, allLabel: tr('Tutte le forniture'), options: ['LUCE', 'GAS', 'DUAL'].map((value) => ({ value, label: tr(value) })) },
          { key: 'status', label: tr('Stato'), value: ctStatusFilter, onChange: setCtStatusFilter, allLabel: tr('Tutti gli stati'), options: CONTRACT_STATUSES.map((value) => ({ value, label: statusLabel(value) })) }
        ]}
        resultCount={filteredContracts.length}
        onReset={() => { setCtSearch(''); setCtCommFilter(''); setCtStatusFilter(''); }}
      >
        <ColumnPicker cols={ctTable.cols} />
        <Link
          to={`/offerte/verifica?clientId=${clientId}`}
          state={fromHere(client.displayName)}
          className="inline-flex items-center gap-1.5 rounded-md border border-field bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 focus-ring"
        >
          <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" /> {tr('Verifica regole')}
        </Link>
        <Link
          to={pdaTo}
          state={fromHere(client.displayName)}
          className="inline-flex items-center gap-1.5 rounded-md border border-field bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 focus-ring"
        >
          <FileText className="w-3.5 h-3.5" aria-hidden="true" /> {tr('Compila PDA')}
        </Link>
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
