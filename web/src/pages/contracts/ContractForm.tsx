import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ShieldCheck } from 'lucide-react';
import { CONTACT_TYPE_CODES, OPERATION_CODES } from '@shared/contract-values';
import { formatStandardMediaName } from '@shared/media-naming';
import { api } from '../../api/client';
import { channelLabel, CONTRACT_STATUSES, operationLabel, PRICE_TYPES, statusLabel } from '../../components/records/StatusBadge';
import { ValidationBadge } from '../../components/records/ValidationBadge';
import { WithdrawalNote } from '../../components/records/WithdrawalNote';
import { SourceLink } from '../../components/records/SourceLink';
import type { RuleSourcesInfo } from '../../components/suppliers/RuleSources';
import { RuleChecklistPanel, type RuleReport } from '../../components/suppliers/RuleChecklistPanel';
import { Button, Checkbox, Field, Input, Select, Textarea } from '../../components/ui';
import type { RulesOf } from '../../lib/affiliations';
import { EXAMPLE } from '../../lib/examples';
import { fmtDate, fmtEuro } from '../../lib/format';
import { useLatest } from '../../lib/useLatest';
import { tr } from '../../i18n';
import type { ContractRow } from './shared';

/** I dati di una pratica che si scrivono, gli stessi in quella nuova e in quella da modificare. */
export const EDITED = ['status', 'koReason', 'signDate', 'activationDate', 'durationMonths', 'isIndefinite', 'expiryDate', 'commissionExpected', 'commissionPaid', 'paymentDate', 'commissionReversed', 'reversalDate', 'contactType', 'earlyExecution', 'summarySheetDate', 'contractCopyDate', 'cteModulisticaId', 'hasPenalties', 'penaltiesNotes', 'notes', 'supplierId', 'mandateId', 'supplyPointId', 'commodity', 'operationType', 'offerName', 'priceType', 'crmContractCode'] as const;
export type ContractDraft = Pick<ContractRow, (typeof EDITED)[number]>;

export interface ChoiceOption { id: number; label: string }
export interface MandateChoice extends ChoiceOption { suppliers: Array<{ id: number }>; anySupplier: boolean }
export interface ContractOptions { suppliers: ChoiceOption[]; mandates: MandateChoice[]; supplyPoints: Array<ChoiceOption & { commodity: string }> }

/** La CTE da allegare alla pratica quando si salva: una copia di quella scelta in archivio, o un PDF del PC. */
export interface CteAttachment { copy: boolean; file: File | null; label: string }
export const NO_CTE_FILE: CteAttachment = { copy: true, file: null, label: '' };

/** Archivia il PDF scelto dal PC con la pratica appena salvata. */
export async function uploadCte(cte: CteAttachment, clientId: number, contractId: number, supplyPointId: number | null): Promise<void> {
  if (!cte.file) return;
  const fd = new FormData();
  fd.append('clientId', String(clientId));
  fd.append('category', 'CTE_PRECOMPILATA');
  fd.append('customLabel', cte.label);
  fd.append('renameStandard', '1');
  fd.append('contractId', String(contractId));
  if (supplyPointId) fd.append('supplyPointId', String(supplyPointId));
  fd.append('files', cte.file);
  await api('/api/media/upload', { method: 'POST', body: fd });
}

const CONTACT_LABEL: Record<(typeof CONTACT_TYPE_CODES)[number], string> = {
  VISITA_RICHIESTA: tr('Appuntamento richiesto dal cliente — a casa o in sede (ripensamento 14 gg)'),
  VISITA_NON_RICHIESTA: tr('Porta a porta / visita senza invito — a casa o in sede (ripensamento 30 gg)'),
  UFFICIO: tr('In ufficio, agenzia o punto vendita (nessun ripensamento)'),
  A_DISTANZA: tr('A distanza — telefono, WhatsApp, email o web (ripensamento 14 gg)')
};

const CONTACT_HINT: Record<(typeof CONTACT_TYPE_CODES)[number], string> = {
  VISITA_RICHIESTA: tr('Il cliente ti ha chiamato o ha chiesto lui l\'appuntamento fuori dall\'ufficio: per i privati il ripensamento è di 14 giorni.'),
  VISITA_NON_RICHIESTA: tr('Sei andato tu dal cliente senza una sua richiesta (porta a porta o visita a freddo): per i privati il ripensamento è di 30 giorni.'),
  UFFICIO: tr('Il cliente ha firmato nel tuo ufficio, agenzia o negozio: non si applica il diritto di ripensamento.'),
  A_DISTANZA: tr('Contratto firmato senza incontrarsi di persona (telefono, WhatsApp, email o link): per i privati il ripensamento è di 14 giorni.')
};

/** Scelta da un elenco che può non contenere più il valore salvato (mandato cessato, elenco non ancora arrivato). */
function OptionSelect({ value, current, options, empty, onChange, ...rest }: { value: number | null; current: string; options: ChoiceOption[]; empty: string; onChange: (id: number | null) => void } & Omit<React.SelectHTMLAttributes<HTMLSelectElement>, 'value' | 'onChange'>) {
  return (
    <Select {...rest} value={value ?? ''} onChange={(e) => onChange(e.target.value ? Number(e.target.value) : null)}>
      <option value="">{empty}</option>
      {value != null && !options.some((o) => o.id === value) && <option value={value}>{current}</option>}
      {options.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
    </Select>
  );
}

function Step({ n, title, children }: { n: number; title: string; children: React.ReactNode }) {
  return (
    <fieldset className="pb-4 border-b border-line">
      <legend className="float-left w-full mb-2 text-sm font-semibold text-slate-900">{n}. {title}</legend>
      <div className="clear-both grid grid-cols-2 gap-3">{children}</div>
    </fieldset>
  );
}

/** Parte richiudibile: chiusa dice che cosa contiene; con un errore dentro si apre. */
function More({ title, summary, invalid, children }: { title: string; summary?: string; invalid: boolean; children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  useEffect(() => { if (invalid) setOpen(true); }, [invalid]);
  return (
    <details open={open} onToggle={(e) => setOpen(e.currentTarget.open)} className="border-b border-line pb-3">
      <summary className="cursor-pointer text-sm font-semibold text-slate-900">{title}{summary && <span className="ml-2 text-xs font-normal text-muted">{summary}</span>}</summary>
      <div className="mt-3 grid grid-cols-2 gap-3">{children}</div>
    </details>
  );
}

interface CteOption { id: number; fileName: string; expiryDate: string | null; sourceLabel: string }
/** Voce «Carica un PDF» nella scelta della CTE. */
const FROM_PC = 'pdf';

/**
 * I campi di una pratica, nello stesso ordine per quella nuova e per quella da modificare: che cosa si vende, con chi, se si può, quando.
 * `value` è la pratica com'è scritta adesso; `names` i nomi salvati di ciò che gli elenchi possono non avere più.
 */
export function ContractFields({ value, onChange, options, clientId, clientType, names, errorOf = () => undefined, cte, onCte, isNew = false, supplierOptional = false, hadReversal = false }: {
  value: ContractDraft;
  onChange: (patch: Partial<ContractDraft>) => void;
  options: ContractOptions;
  clientId: number;
  clientType: string;
  names?: { supplier: string; mandate: string | null; supply: string | null };
  errorOf?: (field: string) => React.ReactNode;
  cte: CteAttachment;
  onCte: (cte: CteAttachment) => void;
  isNew?: boolean;
  /** Pratica con il solo nome scritto del fornitore: non si obbliga a sceglierlo dall'elenco */
  supplierOptional?: boolean;
  /** Aveva già uno storno: il campo resta anche se lo stato non è KO */
  hadReversal?: boolean;
}) {
  const v = value;
  const mandate = options.mandates.find((m) => m.id === v.mandateId);
  const sells = (m: MandateChoice | undefined, id: number | null) => !m || m.anySupplier || m.suppliers.some((s) => s.id === id);
  const supply = options.supplyPoints.find((s) => s.id === v.supplyPointId);
  const invalid = (...fields: string[]) => fields.some((f) => Boolean(errorOf(f)));

  // CTE in archivio per il fornitore scelto
  const [ctes, setCtes] = useState<CteOption[]>([]);
  const [fromPc, setFromPc] = useState(false);
  useEffect(() => {
    setCtes([]);
    if (!v.supplierId) return;
    let stale = false;
    api<{ options: CteOption[] }>(`/api/modulistica/cte-options?${new URLSearchParams({ supplierId: String(v.supplierId), commodity: v.commodity || '' })}`)
      .then((r) => { if (!stale) setCtes(r.options); }).catch(() => { /* il nome si scrive a mano */ });
    return () => { stale = true; };
  }, [v.supplierId, v.commodity]);

  // Importo previsto dal piano del mandato (D5): in una pratica nuova, se il campo resta vuoto lo scrive il server
  const [plan, setPlan] = useState<{ amount: number | null; levelMissing: boolean }>({ amount: null, levelMissing: false });
  useEffect(() => {
    setPlan({ amount: null, levelMissing: false });
    if (!isNew || !v.mandateId || !v.supplierId) return;
    let stale = false;
    const t = window.setTimeout(() => {
      const qs = new URLSearchParams({ clientId: String(clientId), mandateId: String(v.mandateId), supplierId: String(v.supplierId), commodity: v.commodity, offerName: v.offerName || '', signDate: v.signDate || '' });
      api<{ plan: { amount: number } | null; levelMissing: boolean }>(`/api/commission-plans/match?${qs}`)
        .then((r) => { if (!stale) setPlan({ amount: r.plan?.amount ?? null, levelMissing: r.levelMissing }); }).catch(() => { /* l'importo si scrive a mano */ });
    }, 250);
    return () => { stale = true; window.clearTimeout(t); };
  }, [isNew, clientId, v.mandateId, v.supplierId, v.commodity, v.offerName, v.signDate]);

  const date = (key: 'signDate' | 'activationDate' | 'expiryDate' | 'paymentDate' | 'reversalDate' | 'summarySheetDate' | 'contractCopyDate', label: string) => (
    <Field label={label} error={errorOf(key)}><Input type="date" value={v[key] || ''} onChange={(e) => onChange({ [key]: e.target.value || null })} /></Field>
  );
  const amount = (key: 'commissionExpected' | 'commissionPaid' | 'commissionReversed', label: string, hint?: React.ReactNode) => (
    <Field label={label} error={errorOf(key)} hint={hint}><Input type="number" step="0.01" min={key === 'commissionExpected' ? 0 : undefined} placeholder={EXAMPLE.importo} value={v[key] ?? ''} onChange={(e) => onChange({ [key]: e.target.value ? Number(e.target.value) : null })} /></Field>
  );
  const planHint = plan.levelMissing ? tr('Il piano ha importi per livello: scrivi il livello nel mandato.')
    : plan.amount == null ? undefined
      : v.commissionExpected == null ? tr('Vuoto: si usa il piano del mandato, {{planAmount}}', { planAmount: fmtEuro(plan.amount) }) : tr('Il piano del mandato prevede {{planAmount}}', { planAmount: fmtEuro(plan.amount) });
  const expected = v.commissionExpected ?? plan.amount;

  return (
    <div className="space-y-4 text-xs">
      <Step n={1} title={tr('Fornitura e operazione')}>
        <Field className="col-span-2" label={tr('Fornitura POD/PDR')} error={errorOf('supplyPointId')}>
          <OptionSelect value={v.supplyPointId} current={names?.supply || `#${v.supplyPointId}`} options={options.supplyPoints} empty={tr('Nessuna fornitura specifica')} onChange={(id) => {
            const sp = options.supplyPoints.find((x) => x.id === id);
            // Luce con un POD, gas con un PDR; una pratica dual resta dual
            onChange({ supplyPointId: id, commodity: sp && v.commodity !== 'DUAL' ? sp.commodity : v.commodity });
          }} />
        </Field>
        <Field label={tr('Servizio')} error={errorOf('commodity')}>
          <Select value={v.commodity} onChange={(e) => {
            const fits = !supply || e.target.value === 'DUAL' || supply.commodity === e.target.value;
            onChange({ commodity: e.target.value, supplyPointId: fits ? v.supplyPointId : null });
          }}>
            <option value="LUCE">{tr('LUCE')}</option><option value="GAS">{tr('GAS')}</option><option value="DUAL">{tr('DUAL (Luce+Gas)')}</option>
          </Select>
        </Field>
        <Field label={tr('Operazione')} error={errorOf('operationType')}>
          <Select value={v.operationType} onChange={(e) => onChange({ operationType: e.target.value })}>
            {OPERATION_CODES.filter((o) => !isNew || o !== 'STORICO_BOLLETTA').map((o) => <option key={o} value={o}>{operationLabel(o)}</option>)}
            {!OPERATION_CODES.some((o) => o === v.operationType) && <option value={v.operationType}>{operationLabel(v.operationType)}</option>}
          </Select>
        </Field>
      </Step>

      <Step n={2} title={tr('Mandato, fornitore e offerta')}>
        <div className="col-span-2">
          <Field label={tr('Mandato')} error={errorOf('mandateId')}>
            <OptionSelect value={v.mandateId} current={channelLabel(names?.mandate ?? null)} options={options.mandates} empty={!isNew || options.mandates.length ? tr('Nessun mandato') : tr('Nessun mandato attivo')} onChange={(id) => {
              const m = options.mandates.find((x) => x.id === id);
              // Il fornitore deve essere tra quelli del mandato (se il mandato li elenca)
              const supplierId = m?.suppliers.length === 1 ? m.suppliers[0].id : sells(m, v.supplierId) ? v.supplierId : null;
              // Cambiando fornitore la CTE scelta è di un altro
              onChange({ mandateId: id, supplierId, ...(supplierId === v.supplierId ? {} : { cteModulisticaId: null }) });
            }} />
          </Field>
          {isNew && options.mandates.length === 0 && <Link to="/fornitori/mandati" className="text-sky-700 tap-link hover:underline">{tr('Aggiungi i mandati dell\'agente')}</Link>}
        </div>
        <Field label={tr('Fornitore')} error={errorOf('supplierId')}>
          <OptionSelect required={!supplierOptional} value={v.supplierId} current={names?.supplier ?? ''} options={options.suppliers.filter((s) => sells(mandate, s.id))} empty={supplierOptional && names ? names.supplier : tr('Scegli il fornitore')} onChange={(id) => onChange({ supplierId: id, cteModulisticaId: null })} />
        </Field>
        <Field label={tr('Tipo prezzo')} error={errorOf('priceType')}>
          <Select value={v.priceType} onChange={(e) => onChange({ priceType: e.target.value })}>
            {!PRICE_TYPES.some(([k]) => k === v.priceType) && <option value={v.priceType}>{v.priceType}</option>}
            {PRICE_TYPES.map(([k, label]) => <option key={k} value={k}>{label}</option>)}
          </Select>
        </Field>
        <Field className="col-span-2" label={tr('Documento dell\'offerta (CTE)')} error={errorOf('cteModulisticaId')} hint={v.supplierId && ctes.length === 0 ? tr('In archivio non c\'è una CTE di questo fornitore.') : undefined}>
          <Select value={fromPc ? FROM_PC : v.cteModulisticaId ?? ''} onChange={(e) => {
            const pc = e.target.value === FROM_PC;
            setFromPc(pc);
            if (!pc) onCte({ ...cte, file: null, label: '' });
            const chosen = ctes.find((o) => String(o.id) === e.target.value);
            onChange({ cteModulisticaId: pc || !e.target.value ? null : Number(e.target.value), ...(chosen ? { offerName: chosen.fileName.replace(/\.pdf$/i, '') } : {}) });
          }}>
            <option value="">{tr('Nessuno: scrivo solo il nome dell\'offerta')}</option>
            <option value={FROM_PC}>{tr('Carica un PDF dal PC')}</option>
            {v.cteModulisticaId != null && !ctes.some((o) => o.id === v.cteModulisticaId) && <option value={v.cteModulisticaId}>{tr('CTE già scelta')}</option>}
            {ctes.map((o) => <option key={o.id} value={o.id}>{o.fileName}{o.expiryDate ? ` (${tr('scade il {{date}}', { date: fmtDate(o.expiryDate) })})` : ''} [{o.sourceLabel}]</option>)}
          </Select>
        </Field>
        {fromPc && (
          <div className="col-span-2 space-y-2">
            <input type="file" aria-label={tr('PDF della CTE')} accept=".pdf,application/pdf" onChange={(e) => onCte({ ...cte, file: e.target.files?.[0] || null })} className="block w-full text-xs text-slate-600 file:mr-2 file:rounded file:border file:border-field file:bg-slate-50 file:px-2 file:py-1 file:text-xs file:font-medium hover:file:bg-slate-100" />
            {cte.file && (
              <>
                <Input value={cte.label} onChange={(e) => onCte({ ...cte, label: e.target.value })} aria-label={tr('Testo aggiuntivo (es. Offerta Fix 12 mesi)')} placeholder={tr('Testo aggiuntivo (es. Offerta Fix 12 mesi)')} maxLength={80} />
                <p className="text-slate-600">{tr('Nome archiviato:')} <code className="font-mono font-semibold">{formatStandardMediaName('CTE_PRECOMPILATA', cte.label, cte.file.name)}</code></p>
              </>
            )}
          </div>
        )}
        {v.cteModulisticaId != null && (
          <Checkbox className="col-span-2" checked={cte.copy} onChange={(e) => onCte({ ...cte, copy: e.target.checked })}>{tr('Allega una copia della CTE alla pratica, da compilare e far firmare')}</Checkbox>
        )}
        <Field className="col-span-2" label={tr('Nome dell\'offerta')} error={errorOf('offerName')}><Input placeholder={EXAMPLE.offerta} value={v.offerName || ''} onChange={(e) => onChange({ offerName: e.target.value || null })} /></Field>
      </Step>

      <Step n={3} title={tr('Controllo delle regole')}>
        <RuleCheck clientId={clientId} value={v} />
      </Step>

      <Step n={4} title={tr('Firma e stato')}>
        <Field className="col-span-2" label={tr('Stato')} error={errorOf('status')}>
          <Select value={v.status} onChange={(e) => onChange({ status: e.target.value })}>{CONTRACT_STATUSES.map((s) => <option key={s} value={s}>{statusLabel(s)}</option>)}</Select>
        </Field>
        {v.status === 'KO' && <Field className="col-span-2" label={tr('Motivo del KO')} error={errorOf('koReason')}><Input value={v.koReason || ''} onChange={(e) => onChange({ koReason: e.target.value || null })} /></Field>}
        {date('signDate', tr('Data firma'))}
        {date('activationDate', tr('Data attivazione'))}
        <Field label={<>{tr('Durata (mesi)')}<ValidationBadge value={String(v.durationMonths ?? '')} isValid={!v.durationMonths || Number(v.durationMonths) > 0} /></>} error={errorOf('durationMonths')}>
          <Input type="number" min={0} placeholder={EXAMPLE.durata} value={v.durationMonths ?? ''} onChange={(e) => onChange({ durationMonths: e.target.value ? Number(e.target.value) : null })} />
        </Field>
        {date('expiryDate', tr('Scadenza contratto'))}
        <Checkbox className="col-span-2" checked={Boolean(v.isIndefinite)} onChange={(e) => onChange({ isIndefinite: e.target.checked })}>{tr('A tempo indeterminato, senza scadenza')}</Checkbox>
        <Field
          className="col-span-2"
          label={tr('Tipo di contatto')}
          info={tr('Indica come è stato concluso il contratto: serve a calcolare i giorni di ripensamento per i clienti privati (14 o 30 giorni; nessuno in ufficio).')}
          hint={v.contactType && v.contactType in CONTACT_HINT ? CONTACT_HINT[v.contactType as keyof typeof CONTACT_HINT] : tr('Scegli dove o come è avvenuta la firma. Se resta da confermare, per i privati si contano 30 giorni per prudenza.')}
          error={errorOf('contactType')}
        >
          <Select value={v.contactType || ''} onChange={(e) => onChange({ contactType: e.target.value || null })}>
            <option value="">{tr('Da confermare (non indicato)')}</option>
            {CONTACT_TYPE_CODES.map((k) => <option key={k} value={k}>{CONTACT_LABEL[k]}</option>)}
          </Select>
        </Field>
        <Field className="col-span-2" label={tr('Richiesta di esecuzione anticipata')} error={errorOf('earlyExecution')}>
          <Select value={v.earlyExecution == null ? '' : v.earlyExecution ? '1' : '0'} onChange={(e) => onChange({ earlyExecution: e.target.value === '' ? null : e.target.value === '1' })}>
            <option value="">{tr('Non indicata: vale la scheda cliente')}</option>
            <option value="1">{tr('Sì')}</option>
            <option value="0">{tr('No')}</option>
          </Select>
        </Field>
        <WithdrawalNote className="col-span-2" clientType={clientType} contract={v} />
      </Step>

      <More title={tr('Provvigioni')} invalid={invalid('commissionExpected', 'commissionPaid', 'paymentDate', 'commissionReversed', 'reversalDate')}
        summary={[expected != null && tr('attesa {{v}}', { v: fmtEuro(expected) }), v.commissionPaid != null && tr('pagata {{v}}', { v: fmtEuro(v.commissionPaid) })].filter(Boolean).join(', ') || tr('nessun importo')}>
        {amount('commissionExpected', tr('Provvigione attesa €'), planHint)}
        {amount('commissionPaid', tr('Provvigione pagata €'))}
        {date('paymentDate', tr('Data pagamento'))}
        {!isNew && v.status !== 'PAGATO' && (v.status === 'KO' || hadReversal) && <>{amount('commissionReversed', tr('Provvigione stornata €'))}{date('reversalDate', tr('Data storno'))}</>}
      </More>

      <More title={tr('Documenti consegnati al cliente')} invalid={invalid('summarySheetDate', 'contractCopyDate')}
        summary={tr('{{n}} di 2 consegnati', { n: [v.summarySheetDate, v.contractCopyDate].filter(Boolean).length })}>
        {date('summarySheetDate', tr('Scheda sintetica consegnata il'))}
        {date('contractCopyDate', tr('Copia del contratto consegnata il'))}
        <p className="col-span-2 text-muted">{tr('Wattly registra le date di consegna richieste per legge.')} <SourceLink entry="scheda-sintetica" /></p>
      </More>

      <More title={tr('Penali di contratto')} invalid={invalid('hasPenalties', 'penaltiesNotes')} summary={v.hasPenalties == null ? tr('Da verificare') : v.hasPenalties ? tr('Sì, presenti') : tr('No')}>
        <Field label={tr('Ci sono penali?')} error={errorOf('hasPenalties')}>
          <Select value={v.hasPenalties == null ? '' : v.hasPenalties ? '1' : '0'} onChange={(e) => onChange({ hasPenalties: e.target.value === '' ? null : e.target.value === '1', ...(e.target.value === '1' ? {} : { penaltiesNotes: null }) })}>
            <option value="">{tr('Da verificare')}</option>
            <option value="0">{tr('No')}</option>
            <option value="1">{tr('Sì, presenti')}</option>
          </Select>
        </Field>
        <Field label={tr('Dettagli penali')} error={errorOf('penaltiesNotes')}>
          <Input disabled={!v.hasPenalties} placeholder={tr('Es. importo o vincolo mesi')} value={v.penaltiesNotes || ''} onChange={(e) => onChange({ penaltiesNotes: e.target.value || null })} />
        </Field>
      </More>

      <div className="grid grid-cols-2 gap-3">
        <Field className="col-span-2" label={tr('Codice pratica')}><Input value={v.crmContractCode || ''} onChange={(e) => onChange({ crmContractCode: e.target.value || null })} className="font-mono" /></Field>
        <Field className="campi-scritti col-span-2" label={tr('Note')}><Textarea rows={3} placeholder={EXAMPLE.note} value={v.notes || ''} onChange={(e) => onChange({ notes: e.target.value || null })} /></Field>
      </div>
    </div>
  );
}

interface Outcome { report: RuleReport; sources: RuleSourcesInfo; rulesOf: RulesOf; supplier: { name: string } }

/** Verifica delle regole del fornitore per la pratica com'è scritta adesso; l'esito vale solo per le scelte con cui è stato chiesto. */
function RuleCheck({ clientId, value: v }: { clientId: number; value: ContractDraft }) {
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [error, setError] = useState('');
  const start = useLatest();
  const drop = useCallback(() => { start(); setOutcome(null); setError(''); }, [start]);
  useEffect(drop, [drop, v.mandateId, v.supplierId, v.supplyPointId, v.commodity, v.operationType, v.priceType, v.contactType]);
  const run = async () => {
    const isLast = start();
    setError('');
    try {
      const r = await api<Outcome>('/api/contracts/validate-rules', {
        method: 'POST',
        // Regole e zone possono cambiare con l'agenzia: valgono quelle del mandato scelto
        body: JSON.stringify({ clientId, supplierId: v.supplierId, mandateId: v.mandateId, supplyPointId: v.supplyPointId, commodity: v.commodity, operationType: v.operationType, priceType: v.priceType, contactType: v.contactType })
      });
      if (isLast()) setOutcome(r);
    } catch (ex) {
      if (isLast()) setError(tr('Verifica non riuscita: {{message}}', { message: (ex as Error).message }));
    }
  };
  return (
    <div className="col-span-2 space-y-3">
      <div className="flex flex-wrap items-center gap-3">
        <Button onClick={() => void run()} disabled={!v.supplierId} icon={<ShieldCheck className="w-4 h-4" aria-hidden="true" />}>{tr('Verifica regole')}</Button>
        {!v.supplierId && <span className="min-w-0 flex-1 text-muted">{tr('Scegli prima il fornitore.')}</span>}
      </div>
      {error && <p role="alert" className="font-medium text-rose-700">{error}</p>}
      {outcome && <RuleChecklistPanel report={outcome.report} supplierName={outcome.supplier.name} rulesOf={outcome.rulesOf} sources={outcome.sources} />}
    </div>
  );
}
