import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, ChevronRight, Download, Paperclip, Pencil, Plus, Trash2, Upload } from 'lucide-react';
import { Link } from 'react-router-dom';
import { toAmount } from '@shared/amount';
import { api, apiDownloadBlob, can } from '../../api/client';
import { HubHeader } from '../../components/layout/TabHub';
import { useConfirm } from '../../components/ui/ConfirmDialog';
import { SourceLink } from '../../components/records/SourceLink';
import { FilePreview } from '../../components/files/FilePreview';
import {
  Button,
  CardHeader,
  cardClass,
  DataTable,
  EmptyState,
  Field,
  IconButton,
  Input,
  LoadError,
  Notice,
  PageSkeleton,
  Select,
  SidePanel,
  Stat,
  StatRow,
  Textarea,
  useDataTable,
  useFormSnapshot,
  usePanelClose,
  useToast,
  type DataColumn
} from '../../components/ui';
import { useAuth } from '../../context/AuthContext';
import { tr } from '../../i18n';
import { countEntries, fmtDate, fmtEuro } from '../../lib/format';
import { useLatest } from '../../lib/useLatest';

type EarningsDocType = 'FATTURA' | 'NOTA_CREDITO' | 'RICEVUTA' | 'CEDOLINO' | 'STORNO' | 'ALTRO';
type EarningsStatus = 'PROPOSTA' | 'EMESSA' | 'INCASSATA' | 'STORNO';

interface EarningsEntry {
  id: number;
  userId: number;
  mandateId: number | null;
  principalName: string;
  docType: EarningsDocType;
  docNumber: string | null;
  docDate: string | null;
  periodFrom: string | null;
  periodTo: string | null;
  taxableAmount: number;
  vatAmount: number;
  withholdingAmount: number;
  enasarcoAmount: number;
  otherDeductions: number;
  reversalsAmount: number;
  netAmount: number;
  collectionDate: string | null;
  quarter: number | null;
  status: EarningsStatus;
  attachmentName: string | null;
  attachmentPath: string | null;
  attachmentMime: string | null;
  attachmentSize: number | null;
  sourceKey: string | null;
  notes: string | null;
}

interface EarningsProposal {
  sourceKey: string;
  mandateId: number | null;
  origin: string;
  principalName: string;
  year: number;
  month: number;
  periodFrom: string;
  periodTo: string;
  suggestedCollectionDate: string;
  paidAmount: number;
  reversalsAmount: number;
  taxableAmount: number;
  netAmount: number;
  rowsCount: number;
}

interface EarningsTotals {
  count: number;
  taxableAmount: number;
  vatAmount: number;
  withholdingAmount: number;
  enasarcoAmount: number;
  otherDeductions: number;
  reversalsAmount: number;
  netAmount: number;
}

interface MissingItem {
  category: 'NON_INCASSATO' | 'DOCUMENTO' | 'ALLEGATO' | 'PROFILO';
  reference: string;
  missing: string;
  detail: string;
  entryId: number | null;
}

interface MandateOption {
  id: number;
  label: string;
  kind: string;
  status: string;
}

interface AgentOption {
  id: number;
  fullName: string;
  username: string | null;
  agentFigure: string | null;
}

interface EarningsResponse {
  year: number;
  availableYears: number[];
  userId: number;
  isEmployee: boolean;
  disclaimer: string;
  enasarcoThresholds: {
    year: number;
    multiMandate: { max: number; min: number };
    singleMandate: { max: number; min: number };
  };
  entries: EarningsEntry[];
  uncollectedEntries: EarningsEntry[];
  proposals: EarningsProposal[];
  totals: EarningsTotals;
  uncollectedTotals: EarningsTotals;
  byQuarter: Array<EarningsTotals & { quarter: number; label: string }>;
  byPrincipal: Array<EarningsTotals & { principalName: string }>;
  missingChecklist: MissingItem[];
  mandates: MandateOption[];
  agents?: AgentOption[];
}

interface ExplainingContract {
  contractId: number | null;
  clientId: number | null;
  clientName: string;
  supplierName: string;
  crmContractCode: string | null;
  status: string;
  expectedAmount: number;
  koAmount: number;
  paidAmount: number;
  reversedAmount: number;
  signDate: string | null;
  paymentDate: string | null;
  reversalDate: string | null;
  reason: string;
}

interface StatementRow {
  mandateId: number;
  mandateLabel: string;
  mandateKind: string;
  year: number;
  quarter: number;
  quarterLabel: string;
  periodFrom: string;
  periodTo: string;
  paymentDueDefault: string;
  expectedAmount: number;
  paidAmount: number;
  toInvoiceAmount: number;
  inProgressAmount: number;
  reversedAmount: number;
  koAmount: number;
  statement: {
    id: number;
    statementAmount: number;
    statementDate: string | null;
    paymentDueDate: string | null;
    notes: string | null;
    updatedAt: string;
  } | null;
  difference: number | null;
  hasDiff: boolean;
  explainingContracts: ExplainingContract[];
}

interface StatementsResponse {
  year: number;
  userId: number;
  isEmployee: boolean;
  mandates: MandateOption[];
  rows: StatementRow[];
}

interface EntryDraft {
  id?: number;
  mandateId: string;
  principalName: string;
  docType: EarningsDocType;
  docNumber: string;
  docDate: string;
  periodFrom: string;
  periodTo: string;
  taxableAmount: string;
  vatAmount: string;
  withholdingAmount: string;
  enasarcoAmount: string;
  otherDeductions: string;
  reversalsAmount: string;
  netAmount: string;
  collectionDate: string;
  status: EarningsStatus;
  sourceKey: string;
  notes: string;
  attachmentName: string | null;
}

interface StatementDraft {
  id?: number;
  mandateId: string;
  quarter: string;
  statementAmount: string;
  statementDate: string;
  paymentDueDate: string;
  notes: string;
}

const DOC_TYPE_OPTIONS: Array<{ value: EarningsDocType; label: string }> = [
  { value: 'FATTURA', label: 'Fattura' },
  { value: 'NOTA_CREDITO', label: 'Nota di credito' },
  { value: 'RICEVUTA', label: 'Ricevuta' },
  { value: 'CEDOLINO', label: 'Cedolino' },
  { value: 'STORNO', label: 'Storno' },
  { value: 'ALTRO', label: 'Altro' }
];

const STATUS_OPTIONS: Array<{ value: EarningsStatus; label: string }> = [
  { value: 'PROPOSTA', label: 'Proposta' },
  { value: 'EMESSA', label: 'Emessa' },
  { value: 'INCASSATA', label: 'Incassata' },
  { value: 'STORNO', label: 'Storno' }
];

function numText(v: number | null | undefined): string {
  if (v === null || v === undefined) return '0';
  return String(Math.round(v * 100) / 100);
}

/** Solo per il netto proposto mentre si scrive: un importo che non si legge lo rifiuta il server, che riceve il testo com'è. */
function parseNum(s: string): number {
  return toAmount(s) ?? 0;
}

function calcNet(d: EntryDraft): string {
  const cents = Math.round(parseNum(d.taxableAmount) * 100)
    + Math.round(parseNum(d.vatAmount) * 100)
    - Math.round(parseNum(d.withholdingAmount) * 100)
    - Math.round(parseNum(d.enasarcoAmount) * 100)
    - Math.round(parseNum(d.otherDeductions) * 100)
    - Math.round(parseNum(d.reversalsAmount) * 100);
  return String(cents / 100);
}

function emptyDraft(): EntryDraft {
  return {
    mandateId: '',
    principalName: '',
    docType: 'FATTURA',
    docNumber: '',
    docDate: '',
    periodFrom: '',
    periodTo: '',
    taxableAmount: '0',
    vatAmount: '0',
    withholdingAmount: '0',
    enasarcoAmount: '0',
    otherDeductions: '0',
    reversalsAmount: '0',
    netAmount: '0',
    collectionDate: '',
    status: 'PROPOSTA',
    sourceKey: '',
    notes: '',
    attachmentName: null
  };
}

function draftFromEntry(e: EarningsEntry): EntryDraft {
  return {
    id: e.id,
    mandateId: e.mandateId ? String(e.mandateId) : '',
    principalName: e.principalName,
    docType: e.docType,
    docNumber: e.docNumber || '',
    docDate: e.docDate || '',
    periodFrom: e.periodFrom || '',
    periodTo: e.periodTo || '',
    taxableAmount: numText(e.taxableAmount),
    vatAmount: numText(e.vatAmount),
    withholdingAmount: numText(e.withholdingAmount),
    enasarcoAmount: numText(e.enasarcoAmount),
    otherDeductions: numText(e.otherDeductions),
    reversalsAmount: numText(e.reversalsAmount),
    netAmount: numText(e.netAmount),
    collectionDate: e.collectionDate || '',
    status: e.status,
    sourceKey: e.sourceKey || '',
    notes: e.notes || '',
    attachmentName: e.attachmentName
  };
}

function draftFromProposal(p: EarningsProposal): EntryDraft {
  return {
    mandateId: p.mandateId ? String(p.mandateId) : '',
    principalName: p.principalName,
    docType: 'FATTURA',
    docNumber: '',
    docDate: p.suggestedCollectionDate,
    periodFrom: p.periodFrom,
    periodTo: p.periodTo,
    taxableAmount: numText(p.taxableAmount),
    vatAmount: '0',
    withholdingAmount: '0',
    enasarcoAmount: '0',
    otherDeductions: '0',
    reversalsAmount: numText(p.reversalsAmount),
    netAmount: numText(p.netAmount),
    collectionDate: p.suggestedCollectionDate,
    status: 'INCASSATA',
    sourceKey: p.sourceKey,
    notes: '',
    attachmentName: null
  };
}

function docTypeLabel(code: EarningsDocType): string {
  const found = DOC_TYPE_OPTIONS.find((o) => o.value === code);
  return found ? tr(found.label) : code;
}

function statusLabel(code: EarningsStatus): string {
  const found = STATUS_OPTIONS.find((o) => o.value === code);
  return found ? tr(found.label) : code;
}

function ProposalsSection({
  proposals,
  onConfirm
}: {
  proposals: EarningsProposal[];
  onConfirm: (p: EarningsProposal) => void;
}) {
  if (proposals.length === 0) return null;
  return (
    <section className={cardClass}>
      <CardHeader title={tr('Proposte dalle provvigioni pagate')} count={proposals.length} />
      <div className="divide-y divide-line">
        {proposals.map((p) => (
          <div key={p.sourceKey} className="px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="min-w-0">
              <div className="font-semibold text-slate-900">{p.principalName}</div>
              <div className="text-muted">
                {fmtDate(p.periodFrom)} – {fmtDate(p.periodTo)} · {p.rowsCount === 1 ? tr('1 riga') : tr('{{n}} righe', { n: p.rowsCount })}
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-4">
              <div className="text-right tabular-nums">
                <div>{tr('Pagato')}: <strong>{fmtEuro(p.paidAmount)}</strong></div>
                {p.reversalsAmount > 0 && <div className="text-rose-700">{tr('Storni')}: {fmtEuro(p.reversalsAmount)}</div>}
              </div>
              <Button size="sm" variant="primary" onClick={() => onConfirm(p)}>
                {tr('Conferma / correggi')}
              </Button>
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}

function StatementsSection({
  statements,
  onEdit,
  onAddNew,
  onDelete
}: {
  statements: StatementsResponse;
  onEdit: (row: StatementRow) => void;
  onAddNew: () => void;
  onDelete: (id: number) => void;
}) {
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());
  const toggle = (key: string) => {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (!next.delete(key)) next.add(key);
      return next;
    });
  };

  return (
    <section className={cardClass}>
      <CardHeader
        title={tr('Confronto estratti conto trimestrali')}
        count={statements.rows.length}
        actions={
          <>
            <SourceLink entry="estratto-conto-provvigioni" />
            {statements.mandates.length > 0 && (
              <Button size="sm" onClick={onAddNew}>
                <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                {tr('Inserisci estratto conto')}
              </Button>
            )}
          </>
        }
      />
      {statements.rows.length === 0 ? (
        <div className="p-4">
          <EmptyState
            title={tr('Nessun estratto conto per questo anno')}
            description={tr('Quando ricevi un estratto conto trimestrale dal preponente, registralo qui per confrontarlo con le provvigioni di Wattly.')}
          />
        </div>
      ) : (
        <div className="divide-y divide-line">
          {statements.rows.map((row) => {
            const key = `${row.mandateId}-${row.quarter}`;
            const isOpen = expanded.has(key);
            return (
              <div key={key} className="px-4 py-3 space-y-2 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-start gap-2 min-w-0">
                    <IconButton
                      label={isOpen ? tr('Chiudi dettaglio') : tr('Apri dettaglio')}
                      aria-expanded={isOpen}
                      onClick={() => toggle(key)}
                    >
                      {isOpen ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
                    </IconButton>
                    <div className="min-w-0">
                      <div className="font-semibold text-slate-900">
                        {row.mandateLabel} · {row.quarterLabel} {row.year}
                      </div>
                      <div className="text-muted">
                        {fmtDate(row.periodFrom)} – {fmtDate(row.periodTo)} · {tr('Scadenza art. 1749')}: {fmtDate(row.statement?.paymentDueDate || row.paymentDueDefault)}
                      </div>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-4">
                    <div className="text-right tabular-nums">
                      <div className="text-muted">{tr('Atteso Wattly')}: <span className="text-slate-900 font-medium">{fmtEuro(row.expectedAmount)}</span></div>
                      <div className="text-muted">
                        {tr('Estratto conto')}:{' '}
                        <span className="text-slate-900 font-medium">{row.statement ? fmtEuro(row.statement.statementAmount) : '—'}</span>
                      </div>
                    </div>
                    {row.difference !== null && (
                      <div className={`px-2 py-1 rounded text-xs font-semibold tabular-nums ${row.hasDiff ? 'bg-amber-50 text-amber-800 border border-amber-200' : 'bg-emerald-50 text-emerald-800 border border-emerald-200'}`}>
                        {tr('Differenza')}: {fmtEuro(row.difference)}
                      </div>
                    )}
                    <div className="flex items-center gap-1">
                      <Button size="sm" onClick={() => onEdit(row)}>
                        {row.statement ? tr('Modifica estratto') : tr('Registra estratto')}
                      </Button>
                      {row.statement && (
                        <IconButton label={tr('Elimina estratto conto')} onClick={() => onDelete(row.statement!.id)}>
                          <Trash2 className="w-3.5 h-3.5 text-rose-700" />
                        </IconButton>
                      )}
                    </div>
                  </div>
                </div>
                {isOpen && (
                  <div className="ml-8 rounded-md border border-line bg-slate-50/70 p-3 space-y-2">
                    <div className="flex flex-wrap gap-4 text-xs text-muted tabular-nums">
                      <span>{tr('Pagato')}: <strong className="text-slate-800">{fmtEuro(row.paidAmount)}</strong></span>
                      <span>{tr('Da fatturare')}: <strong className="text-slate-800">{fmtEuro(row.toInvoiceAmount)}</strong></span>
                      <span>{tr('In lavorazione')}: <strong className="text-slate-800">{fmtEuro(row.inProgressAmount)}</strong></span>
                      <span>{tr('Storni')}: <strong className="text-rose-700">{fmtEuro(row.reversedAmount)}</strong></span>
                      {row.koAmount > 0 && <span>{tr('Perse per KO')}: <strong className="text-slate-800">{fmtEuro(row.koAmount)}</strong></span>}
                    </div>
                    {row.explainingContracts.length === 0 ? (
                      <p className="text-muted">{tr('Nessuna pratica collegata a questo trimestre.')}</p>
                    ) : (
                      <div className="overflow-x-auto">
                        <table className="w-full text-xs">
                          <thead>
                            <tr className="text-left text-muted border-b border-line">
                              <th className="py-1 pr-2">{tr('Cliente')}</th>
                              <th className="py-1 pr-2">{tr('Fornitore')}</th>
                              <th className="py-1 pr-2">{tr('Stato')}</th>
                              <th className="py-1 pr-2">{tr('Motivo')}</th>
                              <th className="py-1 pr-2">{tr('Data')}</th>
                              <th className="py-1 pr-2 text-right">{tr('Atteso')}</th>
                              <th className="py-1 pr-2 text-right">{tr('Pagato')}</th>
                              <th className="py-1 text-right">{tr('Storni')}</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-line">
                            {row.explainingContracts.map((ec, idx) => (
                              <tr key={`${ec.contractId ?? 'p'}-${idx}`}>
                                <td className="py-1.5 pr-2">
                                  {ec.clientId ? (
                                    <Link to={`/clienti/${ec.clientId}/pratiche`} className="font-medium text-brand hover:underline">
                                      {ec.clientName}
                                    </Link>
                                  ) : ec.clientName}
                                </td>
                                <td className="py-1.5 pr-2">{ec.supplierName || '—'}</td>
                                <td className="py-1.5 pr-2">{ec.status}</td>
                                <td className="py-1.5 pr-2">{ec.reason}{ec.koAmount > 0 && tr(' ({{amount}} non contati)', { amount: fmtEuro(ec.koAmount) })}</td>
                                <td className="py-1.5 pr-2">{fmtDate(ec.paymentDate || ec.reversalDate || ec.signDate)}</td>
                                <td className="py-1.5 pr-2 text-right tabular-nums">{fmtEuro(ec.expectedAmount)}</td>
                                <td className="py-1.5 pr-2 text-right tabular-nums">{fmtEuro(ec.paidAmount)}</td>
                                <td className="py-1.5 text-right tabular-nums text-rose-700">{ec.reversedAmount > 0 ? fmtEuro(ec.reversedAmount) : '—'}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}

function MissingChecklistSection({ items }: { items: MissingItem[] }) {
  if (items.length === 0) return null;
  return (
    <section className={cardClass}>
      <CardHeader title={tr('Elementi mancanti')} count={items.length} />
      <div className="divide-y divide-line text-xs">
        {items.slice(0, 30).map((m, i) => (
          <div key={`${m.category}-${m.entryId ?? 'p'}-${i}`} className="px-4 py-2.5 flex flex-wrap justify-between gap-2">
            <div>
              <span className="font-medium text-slate-900">{m.missing}</span>
              <span className="text-muted"> · {m.reference}</span>
            </div>
            <span className="text-muted">{m.detail}</span>
          </div>
        ))}
      </div>
    </section>
  );
}

/** Provvigioni → Registro compensi: registro per data di incasso, proposte da provvigioni pagate, estratti conto (#226) ed Excel per il commercialista (#230). */
export function EarningsRegisterPage() {
  const { user } = useAuth();
  const toast = useToast();
  const confirm = useConfirm();
  const canManageUsers = can(user, 'users.manage');
  const [year, setYear] = useState<number>(() => new Date().getFullYear());
  const [selectedUserId, setSelectedUserId] = useState<string>('');
  const [data, setData] = useState<EarningsResponse | null>(null);
  const [statements, setStatements] = useState<StatementsResponse | null>(null);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  const [panelOpen, setPanelOpen] = useState(false);
  const [draft, setDraft] = useState<EntryDraft>(emptyDraft);
  const [formError, setFormError] = useState('');
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [previewFile, setPreviewFile] = useState<{ id: number; name: string } | null>(null);

  const [stmtOpen, setStmtOpen] = useState(false);
  const [stmtDraft, setStmtDraft] = useState<StatementDraft>({ mandateId: '', quarter: '1', statementAmount: '', statementDate: '', paymentDueDate: '', notes: '' });
  const [stmtError, setStmtError] = useState('');

  // L'allegato si salva da solo appena caricato: non è una modifica da salvare
  const entrySnap = useFormSnapshot('earnings-entry', { ...draft, attachmentName: null }, { enabled: panelOpen });
  const stmtSnap = useFormSnapshot('earnings-statement', stmtDraft, { enabled: stmtOpen });
  const closeEntry = usePanelClose(entrySnap.dirty, () => setPanelOpen(false));
  const closeStatement = usePanelClose(stmtSnap.dirty, () => setStmtOpen(false));
  const openEntry = (d: EntryDraft) => {
    setDraft(d);
    entrySnap.markSaved({ ...d, attachmentName: null });
    setFormError('');
    setPanelOpen(true);
  };
  const openStatement = (d: StatementDraft) => {
    setStmtDraft(d);
    stmtSnap.markSaved(d);
    setStmtError('');
    setStmtOpen(true);
  };

  const query = useMemo(() => {
    const params = new URLSearchParams({ year: String(year) });
    if (canManageUsers && selectedUserId) params.set('userId', selectedUserId);
    return params.toString();
  }, [year, selectedUserId, canManageUsers]);

  const startLoad = useLatest();
  const load = useCallback(async () => {
    const isLast = startLoad();
    try {
      const [e, s] = await Promise.all([
        api<EarningsResponse>(`/api/earnings?${query}`),
        api<StatementsResponse>(`/api/earnings/statements?${query}`)
      ]);
      if (!isLast()) return;
      setData(e);
      setStatements(s);
      setError('');
    } catch (err) {
      if (isLast()) setError((err as Error).message);
    }
  }, [query, startLoad]);

  useEffect(() => { void load(); }, [load]);

  const openNew = () => openEntry(emptyDraft());
  const openEdit = (e: EarningsEntry) => openEntry(draftFromEntry(e));
  const openFromProposal = (p: EarningsProposal) => openEntry(draftFromProposal(p));

  const handleDeleteEntry = async (e: EarningsEntry) => {
    const what = [e.principalName, e.docNumber, fmtEuro(e.netAmount)].filter(Boolean).join(' · ');
    if (!(await confirm({ title: tr('Eliminare questo compenso?'), message: e.attachmentName ? tr('{{what}}\nViene eliminato anche il suo allegato.', { what }) : what, confirmLabel: tr('Elimina'), danger: true }))) return;
    try {
      await api(`/api/earnings/${e.id}`, { method: 'DELETE' });
      toast.success(tr('Voce eliminata'));
      await load();
    } catch (err) {
      toast.error((err as Error).message);
    }
  };

  const handleSaveEntry = async () => {
    setSaving(true);
    setFormError('');
    try {
      const payload = {
        userId: canManageUsers && selectedUserId ? Number(selectedUserId) : undefined,
        mandateId: draft.mandateId ? Number(draft.mandateId) : null,
        principalName: draft.principalName.trim(),
        docType: draft.docType,
        docNumber: draft.docNumber.trim() || null,
        docDate: draft.docDate || null,
        periodFrom: draft.periodFrom || null,
        periodTo: draft.periodTo || null,
        taxableAmount: draft.taxableAmount,
        vatAmount: draft.vatAmount,
        withholdingAmount: draft.withholdingAmount,
        enasarcoAmount: draft.enasarcoAmount,
        otherDeductions: draft.otherDeductions,
        reversalsAmount: draft.reversalsAmount,
        netAmount: draft.netAmount,
        collectionDate: draft.collectionDate || null,
        status: draft.status,
        sourceKey: draft.sourceKey || null,
        notes: draft.notes.trim() || null
      };
      if (draft.id) {
        await api(`/api/earnings/${draft.id}`, { method: 'PUT', body: JSON.stringify(payload) });
        toast.success(tr('Compenso aggiornato'));
      } else {
        await api('/api/earnings', { method: 'POST', body: JSON.stringify(payload) });
        toast.success(tr('Compenso registrato'));
      }
      setPanelOpen(false);
      await load();
    } catch (err) {
      setFormError((err as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const handleUploadAttachment = async (file: File) => {
    if (!draft.id) return;
    const fd = new FormData();
    fd.append('file', file);
    try {
      const { attachment } = await api<{ attachment: { name: string } }>(`/api/earnings/${draft.id}/attachment`, { method: 'POST', body: fd });
      setDraft((d) => ({ ...d, attachmentName: attachment.name }));
      toast.success(tr('Allegato caricato'));
      await load();
    } catch (err) {
      setFormError((err as Error).message);
    }
  };

  const handleRemoveAttachment = async () => {
    if (!draft.id) return;
    if (!(await confirm({ title: tr('Eliminare l\'allegato?'), message: draft.attachmentName || '', confirmLabel: tr('Elimina'), danger: true }))) return;
    try {
      await api(`/api/earnings/${draft.id}/attachment`, { method: 'DELETE' });
      setDraft((d) => ({ ...d, attachmentName: null }));
      toast.success(tr('Allegato rimosso'));
      await load();
    } catch (err) {
      setFormError((err as Error).message);
    }
  };

  const handleExportXlsx = async () => {
    try {
      await apiDownloadBlob(`/api/earnings/export/xlsx?${query}`, {}, `compensi_${year}.xlsx`);
    } catch (err) {
      toast.error((err as Error).message);
    }
  };

  const openEditStatement = (row: StatementRow) => {
    openStatement({
      id: row.statement?.id,
      mandateId: String(row.mandateId),
      quarter: String(row.quarter),
      statementAmount: row.statement ? numText(row.statement.statementAmount) : '',
      statementDate: row.statement?.statementDate || '',
      paymentDueDate: row.statement?.paymentDueDate || row.paymentDueDefault,
      notes: row.statement?.notes || ''
    });
  };

  const openNewStatement = () => {
    const firstMandate = statements?.mandates[0]?.id ? String(statements.mandates[0].id) : '';
    openStatement({ mandateId: firstMandate, quarter: '1', statementAmount: '', statementDate: '', paymentDueDate: '', notes: '' });
  };

  const handleSaveStatement = async () => {
    // Per ogni mandato e trimestre ce n'è uno solo: quello nuovo prenderebbe il posto di quello registrato
    const there = stmtDraft.id ? null : statements?.rows.find((r) => String(r.mandateId) === stmtDraft.mandateId && String(r.quarter) === stmtDraft.quarter)?.statement;
    if (there && !(await confirm({
      title: tr('Estratto conto già registrato'),
      message: tr('Per questo mandato e trimestre c\'è già un estratto conto di {{amount}}. Salvando, quello nuovo prende il suo posto.', { amount: fmtEuro(there.statementAmount) }),
      confirmLabel: tr('Sostituisci'), danger: true
    }))) return;
    setSaving(true);
    setStmtError('');
    try {
      await api('/api/earnings/statements', {
        method: 'PUT',
        body: JSON.stringify({
          userId: canManageUsers && selectedUserId ? Number(selectedUserId) : undefined,
          mandateId: Number(stmtDraft.mandateId),
          year,
          quarter: Number(stmtDraft.quarter),
          statementAmount: stmtDraft.statementAmount,
          statementDate: stmtDraft.statementDate || null,
          paymentDueDate: stmtDraft.paymentDueDate || null,
          notes: stmtDraft.notes.trim() || null
        })
      });
      toast.success(tr('Estratto conto salvato'));
      setStmtOpen(false);
      await load();
    } catch (err) {
      setStmtError((err as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteStatement = async (id: number) => {
    if (!(await confirm({ title: tr('Eliminare questo estratto conto?'), message: tr('L\'importo scritto si perde. Le pratiche e i compensi restano.'), confirmLabel: tr('Elimina'), danger: true }))) return;
    try {
      await api(`/api/earnings/statements/${id}`, { method: 'DELETE' });
      toast.success(tr('Estratto conto eliminato'));
      await load();
    } catch (err) {
      toast.error((err as Error).message);
    }
  };

  const updateAmountField = (field: 'taxableAmount' | 'vatAmount' | 'withholdingAmount' | 'enasarcoAmount' | 'otherDeductions' | 'reversalsAmount', val: string) => {
    setDraft((prev) => {
      const next = { ...prev, [field]: val };
      next.netAmount = calcNet(next);
      return next;
    });
  };

  const columns = useMemo<DataColumn<EarningsEntry, 'collectionDate' | 'principal' | 'doc' | 'taxable' | 'vat' | 'deductions' | 'reversals' | 'net' | 'status' | 'attachment'>[]>(() => [
    {
      key: 'collectionDate',
      label: tr('Data incasso'),
      sortValue: (e) => e.collectionDate || '',
      render: (e) => (
        <div>
          <div className="tabular-nums">{e.collectionDate ? fmtDate(e.collectionDate) : <span className="text-amber-700 font-medium">{tr('Non incassato')}</span>}</div>
          {e.quarter && <div className="text-[11px] text-muted">T{e.quarter}</div>}
        </div>
      )
    },
    {
      key: 'principal',
      label: tr('Mandante'),
      primary: true,
      required: true,
      sortValue: (e) => e.principalName,
      render: (e) => <span className="font-medium text-slate-900">{e.principalName}</span>
    },
    {
      key: 'doc',
      label: tr('Documento'),
      sortValue: (e) => e.docNumber || '',
      render: (e) => (
        <div>
          <div>{docTypeLabel(e.docType)}{e.docNumber ? ` · ${e.docNumber}` : ''}</div>
          {e.docDate && <div className="text-[11px] text-muted">{fmtDate(e.docDate)}</div>}
        </div>
      )
    },
    {
      key: 'taxable',
      label: tr('Imponibile'),
      align: 'right',
      sortValue: (e) => e.taxableAmount,
      render: (e) => <span className="tabular-nums">{fmtEuro(e.taxableAmount)}</span>
    },
    {
      key: 'vat',
      label: tr('IVA'),
      align: 'right',
      defaultVisible: false,
      sortValue: (e) => e.vatAmount,
      render: (e) => <span className="tabular-nums">{fmtEuro(e.vatAmount)}</span>
    },
    {
      key: 'deductions',
      label: tr('Ritenute / Enasarco'),
      align: 'right',
      sortValue: (e) => e.withholdingAmount + e.enasarcoAmount + e.otherDeductions,
      render: (e) => <span className="tabular-nums">{fmtEuro(e.withholdingAmount + e.enasarcoAmount + e.otherDeductions)}</span>
    },
    {
      key: 'reversals',
      label: tr('Storni'),
      align: 'right',
      sortValue: (e) => e.reversalsAmount,
      render: (e) => <span className={`tabular-nums ${e.reversalsAmount > 0 ? 'text-rose-700' : 'text-muted'}`}>{e.reversalsAmount > 0 ? fmtEuro(e.reversalsAmount) : '—'}</span>
    },
    {
      key: 'net',
      label: tr('Netto'),
      align: 'right',
      required: true,
      sortValue: (e) => e.netAmount,
      render: (e) => <span className="tabular-nums font-semibold text-slate-900">{fmtEuro(e.netAmount)}</span>
    },
    {
      key: 'status',
      label: tr('Stato'),
      sortValue: (e) => e.status,
      render: (e) => statusLabel(e.status)
    },
    {
      key: 'attachment',
      label: tr('Allegato'),
      hideOnCard: true,
      render: (e) => e.attachmentName ? (
        <button
          type="button"
          onClick={(ev) => { ev.stopPropagation(); setPreviewFile({ id: e.id, name: e.attachmentName! }); }}
          className="inline-flex items-center gap-1 text-brand hover:underline cursor-pointer"
          title={tr('Apri anteprima {{name}}', { name: e.attachmentName })}
        >
          <Paperclip className="w-3.5 h-3.5" aria-hidden="true" />
          <span className="truncate max-w-28">{e.attachmentName}</span>
        </button>
      ) : <span className="text-muted">—</span>
    }
  ], []);

  const allTableRows = useMemo(
    () => (data ? [...data.entries, ...data.uncollectedEntries] : []),
    [data]
  );

  const table = useDataTable({
    rows: allTableRows,
    columns,
    rowKey: (e) => e.id,
    persistKey: 'earnings-register',
    defaultSort: { key: 'collectionDate', dir: 'desc' }
  });

  if (error) return <LoadError message={error} onRetry={load} />;
  if (!data || !statements) return <PageSkeleton />;

  const years = data.availableYears.length > 0 ? data.availableYears : [year];

  return (
    <div className="space-y-5">
      <HubHeader info={tr('Wattly registra i tuoi compensi senza calcolare tasse o contributi e non sostituisce il commercialista.')} />

      {data.isEmployee && (
        <Notice tone="warning">
          {tr('Per la figura Dipendente o interno non è disponibile l\'esportazione fiscale autonoma dei compensi.')}
        </Notice>
      )}

      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex flex-wrap items-end gap-3">
          <Field label={tr('Anno fiscale')} className="w-32">
            <Select value={String(year)} onChange={(e) => setYear(Number(e.target.value))}>
              {years.map((y) => <option key={y} value={y}>{y}</option>)}
            </Select>
          </Field>
          {canManageUsers && data.agents && data.agents.length > 1 && (
            <Field label={tr('Agente')} className="w-56">
              <Select value={selectedUserId || String(data.userId)} onChange={(e) => setSelectedUserId(e.target.value)}>
                {data.agents.map((a) => (
                  <option key={a.id} value={a.id}>{a.fullName}{a.username ? ` (${a.username})` : ''}</option>
                ))}
              </Select>
            </Field>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button onClick={openNew}>
            <Plus className="w-3.5 h-3.5" aria-hidden="true" />
            {tr('Nuovo compenso')}
          </Button>
          {!data.isEmployee && (
            <Button variant="primary" onClick={handleExportXlsx}>
              <Download className="w-3.5 h-3.5" aria-hidden="true" />
              {tr('Esporta Excel per il commercialista')}
            </Button>
          )}
        </div>
      </div>

      <StatRow>
        <Stat label={tr('Imponibile {{year}}', { year: data.year })} value={fmtEuro(data.totals.taxableAmount)} />
        <Stat label={tr('IVA {{year}}', { year: data.year })} value={fmtEuro(data.totals.vatAmount)} />
        <Stat label={tr('Ritenute / Enasarco')} value={fmtEuro(data.totals.withholdingAmount + data.totals.enasarcoAmount + data.totals.otherDeductions)} />
        <Stat label={tr('Storni')} value={fmtEuro(data.totals.reversalsAmount)} alert={data.totals.reversalsAmount > 0 && 'red'} />
        <Stat label={tr('Netto incassato')} value={fmtEuro(data.totals.netAmount)} detail={countEntries(data.totals.count)} />
        <Stat label={tr('Da incassare')} value={fmtEuro(data.uncollectedTotals.netAmount)} detail={countEntries(data.uncollectedTotals.count)} />
      </StatRow>

      <ProposalsSection proposals={data.proposals} onConfirm={openFromProposal} />

      <section className={`${cardClass} overflow-hidden`}>
        <CardHeader title={tr('Registro compensi')} count={allTableRows.length} />
        <DataTable
          table={table}
          caption={tr('Registro compensi')}
          empty={
            <EmptyState
              title={tr('Ancora nessun compenso registrato')}
              description={tr('Conferma una proposta dalle provvigioni pagate oppure aggiungi manualmente fatture, ricevute o note di credito.')}
            />
          }
          rowActions={(e) => (
            <div className="flex items-center justify-end gap-1">
              <IconButton label={tr('Modifica')} onClick={() => openEdit(e)}>
                <Pencil className="w-3.5 h-3.5" />
              </IconButton>
              <IconButton label={tr('Elimina')} onClick={() => void handleDeleteEntry(e)}>
                <Trash2 className="w-3.5 h-3.5 text-rose-700" />
              </IconButton>
            </div>
          )}
        />
      </section>

      <StatementsSection
        statements={statements}
        onEdit={openEditStatement}
        onAddNew={openNewStatement}
        onDelete={(id) => void handleDeleteStatement(id)}
      />

      <MissingChecklistSection items={data.missingChecklist} />

      {!data.isEmployee && (!data.agents || (() => {
        const current = data.agents.find((a) => a.id === data.userId);
        return !current?.agentFigure || current.agentFigure === 'AGENTE';
      })()) && (
        <Notice tone="info">
          {tr('Riferimento informativo Enasarco {{year}} (nessun calcolo automatico): plurimandatario max {{multiMax}} / min {{multiMin}}; monomandatario max {{singleMax}} / min {{singleMin}}.{{older}}', {
            older: data.enasarcoThresholds.year < data.year ? tr(' I valori del {{year}} non sono ancora in Wattly.', { year: data.year }) : '',
            year: data.enasarcoThresholds.year,
            multiMax: fmtEuro(data.enasarcoThresholds.multiMandate.max),
            multiMin: fmtEuro(data.enasarcoThresholds.multiMandate.min),
            singleMax: fmtEuro(data.enasarcoThresholds.singleMandate.max),
            singleMin: fmtEuro(data.enasarcoThresholds.singleMandate.min)
          })}
        </Notice>
      )}

      <SidePanel
        open={panelOpen}
        title={draft.id ? tr('Modifica compenso') : tr('Nuovo compenso')}
        onClose={closeEntry}
        footer={
          <>
            <Button onClick={closeEntry}>{tr('Annulla')}</Button>
            <Button variant="primary" disabled={saving} onClick={() => void handleSaveEntry()}>
              {saving ? tr('Salvataggio…') : tr('Salva')}
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          {formError && <Notice tone="error">{formError}</Notice>}
          <Field label={tr('Mandante / Preponente')}>
            <Input value={draft.principalName} onChange={(e) => setDraft({ ...draft, principalName: e.target.value })} />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label={tr('Mandato')}>
              <Select value={draft.mandateId} onChange={(e) => setDraft({ ...draft, mandateId: e.target.value })}>
                <option value="">{tr('Nessuno')}</option>
                {data.mandates.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
              </Select>
            </Field>
            <Field label={tr('Stato')}>
              <Select value={draft.status} onChange={(e) => setDraft({ ...draft, status: e.target.value as EarningsStatus })}>
                {STATUS_OPTIONS.map((o) => <option key={o.value} value={o.value}>{tr(o.label)}</option>)}
              </Select>
            </Field>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Field label={tr('Tipo documento')}>
              <Select value={draft.docType} onChange={(e) => setDraft({ ...draft, docType: e.target.value as EarningsDocType })}>
                {DOC_TYPE_OPTIONS.map((o) => <option key={o.value} value={o.value}>{tr(o.label)}</option>)}
              </Select>
            </Field>
            <Field label={tr('Numero documento')}>
              <Input value={draft.docNumber} onChange={(e) => setDraft({ ...draft, docNumber: e.target.value })} />
            </Field>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Field label={tr('Data documento')}>
              <Input type="date" value={draft.docDate} onChange={(e) => setDraft({ ...draft, docDate: e.target.value })} />
            </Field>
            <Field label={tr('Data incasso')} hint={tr('Determina anno e trimestre fiscale')}>
              <Input type="date" value={draft.collectionDate} onChange={(e) => setDraft({ ...draft, collectionDate: e.target.value })} />
            </Field>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Field label={tr('Periodo dal')}>
              <Input type="date" value={draft.periodFrom} onChange={(e) => setDraft({ ...draft, periodFrom: e.target.value })} />
            </Field>
            <Field label={tr('Periodo al')}>
              <Input type="date" value={draft.periodTo} onChange={(e) => setDraft({ ...draft, periodTo: e.target.value })} />
            </Field>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Field label={tr('Imponibile (€)')}>
              <Input value={draft.taxableAmount} onChange={(e) => updateAmountField('taxableAmount', e.target.value)} />
            </Field>
            <Field label={tr('IVA (€)')}>
              <Input value={draft.vatAmount} onChange={(e) => updateAmountField('vatAmount', e.target.value)} />
            </Field>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Field label={tr('Ritenuta d\'acconto (€)')}>
              <Input value={draft.withholdingAmount} onChange={(e) => updateAmountField('withholdingAmount', e.target.value)} />
            </Field>
            <Field label={tr('Enasarco (€)')}>
              <Input value={draft.enasarcoAmount} onChange={(e) => updateAmountField('enasarcoAmount', e.target.value)} />
            </Field>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Field label={tr('Altre trattenute (€)')}>
              <Input value={draft.otherDeductions} onChange={(e) => updateAmountField('otherDeductions', e.target.value)} />
            </Field>
            <Field label={tr('Storni (€)')}>
              <Input value={draft.reversalsAmount} onChange={(e) => updateAmountField('reversalsAmount', e.target.value)} />
            </Field>
          </div>
          <Field label={tr('Netto (€)')}>
            <Input value={draft.netAmount} onChange={(e) => setDraft({ ...draft, netAmount: e.target.value })} />
          </Field>
          <Field label={tr('Note')}>
            <Textarea rows={2} value={draft.notes} onChange={(e) => setDraft({ ...draft, notes: e.target.value })} />
          </Field>
          {draft.id && (
            <div className="border-t border-line pt-3 space-y-2">
              <div className="font-medium text-slate-700">{tr('Allegato')}</div>
              {draft.attachmentName ? (
                <div className="flex items-center justify-between gap-2 rounded border border-line px-2.5 py-2">
                  <button
                    type="button"
                    onClick={() => setPreviewFile({ id: draft.id!, name: draft.attachmentName! })}
                    className="text-left text-brand hover:underline truncate cursor-pointer"
                  >
                    {draft.attachmentName}
                  </button>
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => setPreviewFile({ id: draft.id!, name: draft.attachmentName! })}
                      className="text-xs text-brand hover:underline px-1 cursor-pointer"
                    >
                      {tr('Apri')}
                    </button>
                    <a href={`/api/earnings/${draft.id}/attachment/download`} className="text-xs text-brand hover:underline px-1">{tr('Scarica')}</a>
                    <IconButton label={tr('Rimuovi allegato')} onClick={() => void handleRemoveAttachment()}>
                      <Trash2 className="w-3.5 h-3.5 text-rose-700" />
                    </IconButton>
                  </div>
                </div>
              ) : (
                <p className="text-muted">{tr('Nessun file allegato.')}</p>
              )}
              <input
                ref={fileInputRef}
                type="file"
                className="hidden"
                accept=".pdf,.jpg,.jpeg,.png,.webp,.doc,.docx,.xlsx,.xml"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  e.target.value = '';
                  if (file) void handleUploadAttachment(file);
                }}
              />
              <Button size="sm" onClick={() => fileInputRef.current?.click()}>
                <Upload className="w-3.5 h-3.5" aria-hidden="true" />
                {draft.attachmentName ? tr('Sostituisci allegato') : tr('Carica allegato')}
              </Button>
            </div>
          )}
        </div>
      </SidePanel>

      <SidePanel
        open={stmtOpen}
        title={tr('Estratto conto trimestrale')}
        onClose={closeStatement}
        footer={
          <>
            <Button onClick={closeStatement}>{tr('Annulla')}</Button>
            <Button variant="primary" disabled={saving} onClick={() => void handleSaveStatement()}>
              {saving ? tr('Salvataggio…') : tr('Salva')}
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          {stmtError && <Notice tone="error">{stmtError}</Notice>}
          <Field label={tr('Mandato')}>
            <Select value={stmtDraft.mandateId} disabled={Boolean(stmtDraft.id)} onChange={(e) => setStmtDraft({ ...stmtDraft, mandateId: e.target.value })}>
              {statements.mandates.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
            </Select>
          </Field>
          <Field label={tr('Trimestre')}>
            <Select value={stmtDraft.quarter} disabled={Boolean(stmtDraft.id)} onChange={(e) => setStmtDraft({ ...stmtDraft, quarter: e.target.value })}>
              <option value="1">T1 ({year})</option>
              <option value="2">T2 ({year})</option>
              <option value="3">T3 ({year})</option>
              <option value="4">T4 ({year})</option>
            </Select>
          </Field>
          <Field label={tr('Importo estratto conto (€)')}>
            <Input value={stmtDraft.statementAmount} onChange={(e) => setStmtDraft({ ...stmtDraft, statementAmount: e.target.value })} />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label={tr('Data estratto')}>
              <Input type="date" value={stmtDraft.statementDate} onChange={(e) => setStmtDraft({ ...stmtDraft, statementDate: e.target.value })} />
            </Field>
            <Field label={tr('Scadenza pagamento')}>
              <Input type="date" value={stmtDraft.paymentDueDate} onChange={(e) => setStmtDraft({ ...stmtDraft, paymentDueDate: e.target.value })} />
            </Field>
          </div>
          <Field label={tr('Note')}>
            <Textarea rows={2} value={stmtDraft.notes} onChange={(e) => setStmtDraft({ ...stmtDraft, notes: e.target.value })} />
          </Field>
        </div>
      </SidePanel>
      {previewFile && (
        <FilePreview
          name={previewFile.name}
          viewUrl={`/api/earnings/${previewFile.id}/attachment/view`}
          downloadUrl={`/api/earnings/${previewFile.id}/attachment/download`}
          onClose={() => setPreviewFile(null)}
        />
      )}
    </div>
  );
}
