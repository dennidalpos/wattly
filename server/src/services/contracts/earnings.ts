/**
 * Registro compensi, proposte dalle provvigioni pagate, confronto estratti conto trimestrali (#226)
 * ed esportazione Excel per il commercialista (#230).
 *
 * Wattly non calcola tasse o contributi: registra importi confermati dall'utente, confronta l'atteso con
 * l'estratto conto del preponente e mostra le soglie Enasarco solo come riferimento informativo.
 */
import ExcelJS from 'exceljs';
import {
  AGENT_FIGURE_LABELS,
  missingProfileFields,
  parseWorkMethods,
  profileFieldLabel,
  type AgentFigure,
  type AgentProfileData
} from '../../../../shared/src/agent-profile.js';
import { sqlite } from '../../db/connection.js';
import { HttpError } from '../../middleware/auth.js';
import { dayOrNull } from '../documents/form-dates.js';
import { commissionRows } from './commissions.js';
import { toAmount } from '../../../../shared/src/amount.js';

const EARNINGS_DOC_TYPES = ['FATTURA', 'NOTA_CREDITO', 'RICEVUTA', 'CEDOLINO', 'STORNO', 'ALTRO'] as const;
export type EarningsDocType = (typeof EARNINGS_DOC_TYPES)[number];

const EARNINGS_STATUSES = ['PROPOSTA', 'EMESSA', 'INCASSATA', 'STORNO'] as const;
export type EarningsStatus = (typeof EARNINGS_STATUSES)[number];

const EARNINGS_DISCLAIMER = 'Wattly registra i tuoi compensi senza calcolare tasse o contributi e non sostituisce il commercialista.';

interface EnasarcoThresholds { year: number; multiMandate: { max: number; min: number }; singleMandate: { max: number; min: number } }
/** Una riga per anno, dalla più recente. L'Enasarco li pubblica di solito a febbraio: fino ad allora valgono quelli dell'anno prima. */
const ENASARCO_THRESHOLDS: EnasarcoThresholds[] = [
  { year: 2026, multiMandate: { max: 30478, min: 515 }, singleMandate: { max: 45717, min: 1026 } }
];
/** Valori di quell'anno o, se non ci sono, i più vicini: `year` dice di quale anno sono. */
export const enasarcoThresholds = (year: number): EnasarcoThresholds => ENASARCO_THRESHOLDS.find((t) => t.year <= year) ?? ENASARCO_THRESHOLDS.at(-1)!;

const DOC_TYPE_LABELS: Record<EarningsDocType, string> = {
  FATTURA: 'Fattura',
  NOTA_CREDITO: 'Nota di credito',
  RICEVUTA: 'Ricevuta',
  CEDOLINO: 'Cedolino',
  STORNO: 'Storno',
  ALTRO: 'Altro'
};

const STATUS_LABELS: Record<EarningsStatus, string> = {
  PROPOSTA: 'Proposta',
  EMESSA: 'Emessa',
  INCASSATA: 'Incassata',
  STORNO: 'Storno'
};

export interface EarningsEntryDto {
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
  createdAt: string;
  updatedAt: string;
}

export interface EarningsProposalDto {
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

export interface EarningsTotals {
  count: number;
  taxableAmount: number;
  vatAmount: number;
  withholdingAmount: number;
  enasarcoAmount: number;
  otherDeductions: number;
  reversalsAmount: number;
  netAmount: number;
}

export interface MissingChecklistItem {
  category: 'NON_INCASSATO' | 'DOCUMENTO' | 'ALLEGATO' | 'PROFILO';
  reference: string;
  missing: string;
  detail: string;
  entryId: number | null;
}

export interface TargetUserProfile extends AgentProfileData {
  id: number;
  fullName: string;
  username: string | null;
  isEmployee: boolean;
  missingFields: string[];
}

export interface EarningsListResult {
  year: number;
  availableYears: number[];
  userId: number;
  isEmployee: boolean;
  disclaimer: string;
  enasarcoThresholds: EnasarcoThresholds;
  profile: TargetUserProfile;
  entries: EarningsEntryDto[];
  uncollectedEntries: EarningsEntryDto[];
  proposals: EarningsProposalDto[];
  totals: EarningsTotals;
  uncollectedTotals: EarningsTotals;
  byQuarter: Array<EarningsTotals & { quarter: number; label: string }>;
  byPrincipal: Array<EarningsTotals & { principalName: string }>;
  missingChecklist: MissingChecklistItem[];
  mandates: Array<{ id: number; label: string; kind: string; status: string }>;
}

export interface ExplainingContractDto {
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

export interface StatementComparisonRow {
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
  explainingContracts: ExplainingContractDto[];
}

export interface StatementsListResult {
  year: number;
  userId: number;
  isEmployee: boolean;
  enasarcoThresholds: EnasarcoThresholds;
  mandates: Array<{ id: number; label: string; kind: string; status: string }>;
  rows: StatementComparisonRow[];
}

const toCents = (v: number): number => Math.round((Number(v) || 0) * 100);
const fromCents = (c: number): number => Math.round(c) / 100;
const round2 = (v: number): number => fromCents(toCents(v));

export function quarterOfDate(dateStr: string | null | undefined): 1 | 2 | 3 | 4 | null {
  if (!dateStr || !/^\d{4}-\d{2}-\d{2}/.test(dateStr)) return null;
  const month = Number(dateStr.slice(5, 7));
  if (month < 1 || month > 12) return null;
  return (Math.floor((month - 1) / 3) + 1) as 1 | 2 | 3 | 4;
}

function quarterRange(year: number, quarter: number): { from: string; to: string; paymentDueDefault: string } {
  if (quarter === 1) return { from: `${year}-01-01`, to: `${year}-03-31`, paymentDueDefault: `${year}-04-30` };
  if (quarter === 2) return { from: `${year}-04-01`, to: `${year}-06-30`, paymentDueDefault: `${year}-07-31` };
  if (quarter === 3) return { from: `${year}-07-01`, to: `${year}-09-30`, paymentDueDefault: `${year}-10-31` };
  return { from: `${year}-10-01`, to: `${year}-12-31`, paymentDueDefault: `${year + 1}-01-31` };
}

function monthEnd(year: number, month: number): string {
  const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return `${year}-${String(month).padStart(2, '0')}-${String(last).padStart(2, '0')}`;
}

function parseFiniteAmount(raw: unknown, field: string, fallback = 0): number {
  if (raw === undefined || raw === null || (typeof raw === 'string' && !raw.trim())) return fallback;
  // Il testo arriva come l'ha scritto l'agente: «1.250,50» e «1.250» sono all'italiana
  const n = typeof raw === 'number' ? raw : toAmount(String(raw));
  if (n === null || !Number.isFinite(n)) throw new HttpError(400, `Importo non valido: ${String(raw)}`, { field });
  return round2(n);
}

function textOrNull(v: unknown, maxLen = 500): string | null {
  const s = String(v ?? '').trim();
  return s ? s.slice(0, maxLen) : null;
}

interface RawEarningsRow {
  id: number;
  user_id: number;
  mandate_id: number | null;
  principal_name: string;
  doc_type: string;
  doc_number: string | null;
  doc_date: string | null;
  period_from: string | null;
  period_to: string | null;
  taxable_amount: number;
  vat_amount: number;
  withholding_amount: number;
  enasarco_amount: number;
  other_deductions: number;
  reversals_amount: number;
  net_amount: number;
  collection_date: string | null;
  status: string;
  attachment_name: string | null;
  attachment_path: string | null;
  attachment_mime: string | null;
  attachment_size: number | null;
  source_key: string | null;
  notes: string | null;
  created_at: string;
  updated_at: string;
}

function mapEntry(r: RawEarningsRow): EarningsEntryDto {
  return {
    id: r.id,
    userId: r.user_id,
    mandateId: r.mandate_id,
    principalName: r.principal_name,
    docType: (EARNINGS_DOC_TYPES as readonly string[]).includes(r.doc_type) ? (r.doc_type as EarningsDocType) : 'ALTRO',
    docNumber: r.doc_number,
    docDate: r.doc_date,
    periodFrom: r.period_from,
    periodTo: r.period_to,
    taxableAmount: round2(r.taxable_amount),
    vatAmount: round2(r.vat_amount),
    withholdingAmount: round2(r.withholding_amount),
    enasarcoAmount: round2(r.enasarco_amount),
    otherDeductions: round2(r.other_deductions),
    reversalsAmount: round2(r.reversals_amount),
    netAmount: round2(r.net_amount),
    collectionDate: r.collection_date,
    quarter: quarterOfDate(r.collection_date),
    status: (EARNINGS_STATUSES as readonly string[]).includes(r.status) ? (r.status as EarningsStatus) : 'PROPOSTA',
    attachmentName: r.attachment_name,
    attachmentPath: r.attachment_path,
    attachmentMime: r.attachment_mime,
    attachmentSize: r.attachment_size,
    sourceKey: r.source_key,
    notes: r.notes,
    createdAt: r.created_at,
    updatedAt: r.updated_at
  };
}

function sumTotals(rows: EarningsEntryDto[]): EarningsTotals {
  let taxable = 0;
  let vat = 0;
  let withholding = 0;
  let enasarco = 0;
  let other = 0;
  let reversals = 0;
  let net = 0;
  for (const r of rows) {
    taxable += toCents(r.taxableAmount);
    vat += toCents(r.vatAmount);
    withholding += toCents(r.withholdingAmount);
    enasarco += toCents(r.enasarcoAmount);
    other += toCents(r.otherDeductions);
    reversals += toCents(r.reversalsAmount);
    net += toCents(r.netAmount);
  }
  return {
    count: rows.length,
    taxableAmount: fromCents(taxable),
    vatAmount: fromCents(vat),
    withholdingAmount: fromCents(withholding),
    enasarcoAmount: fromCents(enasarco),
    otherDeductions: fromCents(other),
    reversalsAmount: fromCents(reversals),
    netAmount: fromCents(net)
  };
}

export function getTargetUserProfile(userId: number): TargetUserProfile {
  const u = sqlite
    .prepare(
      `SELECT id, full_name, username, email, phone, cellulare, nome, cognome, ragione_sociale, codice_fiscale,
              vat_number, pec, birth_date, birth_place, birth_prov, indirizzo_via, indirizzo_civ, indirizzo_cap,
              indirizzo_comune, indirizzo_prov, iban, enasarco, agent_figure, subject_type, has_vat, tax_regime,
              sdi, ateco, mandate_scope, rea_number, rea_prov, scia_date, has_collaborators, legal_form,
              legal_rep, company_kind, incarico_date, badge_number, badge_expiry, incaricato_mode, work_methods_json
       FROM users WHERE id = ?`
    )
    .get(userId) as Record<string, unknown> | undefined;
  if (!u) throw new HttpError(404, 'Utente non trovato');
  const profile: AgentProfileData = {
    agentFigure: (u.agent_figure as string | null) ?? null,
    subjectType: (u.subject_type as string | null) ?? null,
    hasVat: (u.has_vat as number | null) ?? null,
    taxRegime: (u.tax_regime as string | null) ?? null,
    sdi: (u.sdi as string | null) ?? null,
    ateco: (u.ateco as string | null) ?? null,
    mandateScope: (u.mandate_scope as string | null) ?? null,
    reaNumber: (u.rea_number as string | null) ?? null,
    reaProv: (u.rea_prov as string | null) ?? null,
    sciaDate: (u.scia_date as string | null) ?? null,
    hasCollaborators: (u.has_collaborators as number | null) ?? null,
    legalForm: (u.legal_form as string | null) ?? null,
    legalRep: (u.legal_rep as string | null) ?? null,
    companyKind: (u.company_kind as string | null) ?? null,
    incaricoDate: (u.incarico_date as string | null) ?? null,
    badgeNumber: (u.badge_number as string | null) ?? null,
    badgeExpiry: (u.badge_expiry as string | null) ?? null,
    incaricatoMode: (u.incaricato_mode as string | null) ?? null,
    workMethods: parseWorkMethods(u.work_methods_json),
    nome: (u.nome as string | null) ?? null,
    cognome: (u.cognome as string | null) ?? null,
    ragioneSociale: (u.ragione_sociale as string | null) ?? null,
    codiceFiscale: (u.codice_fiscale as string | null) ?? null,
    vatNumber: (u.vat_number as string | null) ?? null,
    email: (u.email as string | null) ?? null,
    pec: (u.pec as string | null) ?? null,
    phone: (u.phone as string | null) ?? null,
    cellulare: (u.cellulare as string | null) ?? null,
    birthDate: (u.birth_date as string | null) ?? null,
    birthPlace: (u.birth_place as string | null) ?? null,
    birthProv: (u.birth_prov as string | null) ?? null,
    indirizzoVia: (u.indirizzo_via as string | null) ?? null,
    indirizzoCiv: (u.indirizzo_civ as string | null) ?? null,
    indirizzoCap: (u.indirizzo_cap as string | null) ?? null,
    indirizzoComune: (u.indirizzo_comune as string | null) ?? null,
    indirizzoProv: (u.indirizzo_prov as string | null) ?? null,
    iban: (u.iban as string | null) ?? null,
    enasarco: (u.enasarco as string | null) ?? null
  };
  return {
    id: Number(u.id),
    fullName: String(u.full_name || u.username || ''),
    username: (u.username as string | null) ?? null,
    isEmployee: profile.agentFigure === 'DIPENDENTE',
    missingFields: missingProfileFields(profile),
    ...profile
  };
}

function userMandates(userId: number): Array<{ id: number; label: string; kind: string; status: string }> {
  const rows = sqlite
    .prepare(
      `SELECT m.id, m.kind, m.status, a.name AS agency_name, s.name AS supplier_name
       FROM agent_mandates m
       LEFT JOIN agencies a ON a.id = m.agency_id
       LEFT JOIN suppliers s ON s.id = m.supplier_id
       WHERE m.user_id = ?
       ORDER BY m.status = 'ATTIVO' DESC, m.id`
    )
    .all(userId) as Array<{ id: number; kind: string; status: string; agency_name: string | null; supplier_name: string | null }>;
  return rows.map((r) => ({
    id: r.id,
    kind: r.kind,
    status: r.status,
    label: r.kind === 'AGENZIA' ? (r.agency_name || 'Agenzia') : (r.supplier_name || 'Mandato diretto')
  }));
}

function originLabelMap(userId: number): Map<string, string> {
  const map = new Map<string, string>();
  const portals = sqlite.prepare('SELECT id, name FROM portals').all() as Array<{ id: number; name: string }>;
  for (const p of portals) map.set(`p:${p.id}`, p.name);
  const agencies = sqlite.prepare('SELECT id, name FROM agencies').all() as Array<{ id: number; name: string }>;
  for (const a of agencies) map.set(`a:${a.id}`, a.name);
  const mandates = userMandates(userId);
  for (const m of mandates) map.set(`m:${m.id}`, m.label);
  return map;
}

/** Proposte ricavate da commissionRows(userId) senza modificare commissionRows. */
function computeEarningsProposals(userId: number, year: number): EarningsProposalDto[] {
  const existingKeys = new Set(
    (sqlite
      .prepare('SELECT source_key FROM earnings_entries WHERE user_id = ? AND source_key IS NOT NULL')
      .all(userId) as Array<{ source_key: string }>).map((r) => r.source_key)
  );
  const mandates = new Map(userMandates(userId).map((m) => [m.id, m.label]));
  const origins = originLabelMap(userId);
  const rows = sqlite
    .prepare(
      `${commissionRows(userId)}
       SELECT mandato, origine, gestore, gruppo, importo, data_pagamento
       FROM righe
       WHERE gruppo IN ('pagato', 'storno')
         AND data_pagamento IS NOT NULL
         AND substr(data_pagamento, 1, 4) = ?`
    )
    .all(String(year)) as Array<{
      mandato: number | null;
      origine: string | null;
      gestore: string | null;
      gruppo: 'pagato' | 'storno';
      importo: number | null;
      data_pagamento: string;
    }>;

  interface Bucket {
    sourceKey: string;
    mandateId: number | null;
    origin: string;
    principalName: string;
    month: number;
    paidCents: number;
    revCents: number;
    rowsCount: number;
    lastDate: string;
    suppliers: Set<string>;
  }
  const buckets = new Map<string, Bucket>();
  for (const r of rows) {
    if (!/^\d{4}-\d{2}-\d{2}/.test(r.data_pagamento)) continue;
    const month = Number(r.data_pagamento.slice(5, 7));
    if (month < 1 || month > 12) continue;
    const ym = `${year}-${String(month).padStart(2, '0')}`;
    const mandateId = r.mandato && mandates.has(r.mandato) ? r.mandato : null;
    const origin = String(r.origine || 'none');
    const sourceKey = mandateId ? `m:${mandateId}:${ym}` : `o:${origin}:${ym}`;
    if (existingKeys.has(sourceKey)) continue;
    let b = buckets.get(sourceKey);
    if (!b) {
      const principalName = (mandateId ? mandates.get(mandateId) : origins.get(origin)) || r.gestore || 'Mandante non indicato';
      b = {
        sourceKey,
        mandateId,
        origin,
        principalName,
        month,
        paidCents: 0,
        revCents: 0,
        rowsCount: 0,
        lastDate: r.data_pagamento.slice(0, 10),
        suppliers: new Set()
      };
      buckets.set(sourceKey, b);
    }
    const cents = toCents(Number(r.importo || 0));
    if (r.gruppo === 'pagato') b.paidCents += cents;
    else b.revCents += Math.abs(cents);
    b.rowsCount++;
    if (r.gestore) b.suppliers.add(r.gestore);
    const day = r.data_pagamento.slice(0, 10);
    if (day > b.lastDate) b.lastDate = day;
  }

  return [...buckets.values()]
    .map((b) => {
      const paidAmount = fromCents(b.paidCents);
      const reversalsAmount = fromCents(b.revCents);
      const principalName = b.origin === 'diretto' && b.suppliers.size === 1 ? [...b.suppliers][0] : b.principalName;
      return {
        sourceKey: b.sourceKey,
        mandateId: b.mandateId,
        origin: b.origin,
        principalName,
        year,
        month: b.month,
        periodFrom: `${year}-${String(b.month).padStart(2, '0')}-01`,
        periodTo: monthEnd(year, b.month),
        suggestedCollectionDate: b.lastDate,
        paidAmount,
        reversalsAmount,
        taxableAmount: paidAmount,
        netAmount: fromCents(b.paidCents - b.revCents),
        rowsCount: b.rowsCount
      };
    })
    .sort((a, b) => b.month - a.month || a.principalName.localeCompare(b.principalName, 'it'));
}

export function getEarningsEntry(id: number): RawEarningsRow | undefined {
  return sqlite.prepare('SELECT * FROM earnings_entries WHERE id = ?').get(id) as RawEarningsRow | undefined;
}

export function listEarnings(userId: number, year: number): EarningsListResult {
  const profile = getTargetUserProfile(userId);
  const allRows = (sqlite
    .prepare('SELECT * FROM earnings_entries WHERE user_id = ? ORDER BY COALESCE(collection_date, doc_date, created_at) DESC, id DESC')
    .all(userId) as unknown as RawEarningsRow[]).map(mapEntry);

  const yearStr = `${year}-`;
  const entries = allRows.filter((e) => e.collectionDate && e.collectionDate.startsWith(yearStr));
  const uncollectedEntries = allRows.filter((e) => !e.collectionDate);

  const years = new Set<number>([new Date().getFullYear(), year]);
  for (const e of allRows) {
    if (e.collectionDate && /^\d{4}/.test(e.collectionDate)) years.add(Number(e.collectionDate.slice(0, 4)));
    else if (e.docDate && /^\d{4}/.test(e.docDate)) years.add(Number(e.docDate.slice(0, 4)));
  }
  const stmtYears = sqlite.prepare('SELECT DISTINCT year FROM commission_statements WHERE user_id = ?').all(userId) as Array<{ year: number }>;
  for (const r of stmtYears) years.add(r.year);

  const byQuarter = ([1, 2, 3, 4] as const).map((q) => ({
    quarter: q,
    label: `T${q}`,
    ...sumTotals(entries.filter((e) => e.quarter === q))
  }));

  const byPrincipalMap = new Map<string, EarningsEntryDto[]>();
  for (const e of entries) {
    const k = e.principalName.trim() || 'Non indicato';
    const list = byPrincipalMap.get(k) ?? [];
    list.push(e);
    byPrincipalMap.set(k, list);
  }
  const byPrincipal = [...byPrincipalMap.entries()]
    .map(([principalName, list]) => ({ principalName, ...sumTotals(list) }))
    .sort((a, b) => b.netAmount - a.netAmount || a.principalName.localeCompare(b.principalName, 'it'));

  const missingChecklist: MissingChecklistItem[] = [];
  for (const e of uncollectedEntries) {
    missingChecklist.push({
      category: 'NON_INCASSATO',
      reference: e.docNumber ? `${e.principalName} · ${e.docNumber}` : e.principalName,
      missing: 'Data di incasso mancante',
      detail: `Voce #${e.id} non incassata: non rientra nei totali fiscali del ${year}`,
      entryId: e.id
    });
  }
  for (const e of entries) {
    const ref = e.docNumber ? `${e.principalName} · ${e.docNumber}` : `${e.principalName} (#${e.id})`;
    if (!e.docNumber) {
      missingChecklist.push({
        category: 'DOCUMENTO',
        reference: ref,
        missing: 'Numero documento mancante',
        detail: `Incassato il ${e.collectionDate}`,
        entryId: e.id
      });
    }
    if (!e.docDate) {
      missingChecklist.push({
        category: 'DOCUMENTO',
        reference: ref,
        missing: 'Data documento mancante',
        detail: `Incassato il ${e.collectionDate}`,
        entryId: e.id
      });
    }
    if (!e.attachmentPath) {
      missingChecklist.push({
        category: 'ALLEGATO',
        reference: ref,
        missing: 'Allegato mancante',
        detail: `Nessun file caricato per questa voce`,
        entryId: e.id
      });
    }
  }
  for (const field of profile.missingFields) {
    missingChecklist.push({
      category: 'PROFILO',
      reference: profile.fullName,
      missing: profileFieldLabel(field),
      detail: 'Campo del profilo fiscale agente da completare',
      entryId: null
    });
  }

  return {
    year,
    availableYears: [...years].sort((a, b) => b - a),
    userId,
    isEmployee: profile.isEmployee,
    disclaimer: EARNINGS_DISCLAIMER,
    enasarcoThresholds: enasarcoThresholds(year),
    profile,
    entries,
    uncollectedEntries,
    proposals: computeEarningsProposals(userId, year),
    totals: sumTotals(entries),
    uncollectedTotals: sumTotals(uncollectedEntries),
    byQuarter,
    byPrincipal,
    missingChecklist,
    mandates: userMandates(userId)
  };
}

interface EarningsInput {
  mandateId?: unknown;
  principalName?: unknown;
  docType?: unknown;
  docNumber?: unknown;
  docDate?: unknown;
  periodFrom?: unknown;
  periodTo?: unknown;
  taxableAmount?: unknown;
  vatAmount?: unknown;
  withholdingAmount?: unknown;
  enasarcoAmount?: unknown;
  otherDeductions?: unknown;
  reversalsAmount?: unknown;
  netAmount?: unknown;
  collectionDate?: unknown;
  status?: unknown;
  sourceKey?: unknown;
  notes?: unknown;
}

function assertOwnedMandate(userId: number, mandateId: number | null): void {
  if (mandateId === null) return;
  const row = sqlite.prepare('SELECT user_id FROM agent_mandates WHERE id = ?').get(mandateId) as { user_id: number } | undefined;
  if (!row || row.user_id !== userId) throw new HttpError(400, 'Mandato non valido per questo utente', { field: 'mandateId' });
}

function normalizeEntryInput(userId: number, input: EarningsInput, existing?: RawEarningsRow) {
  const principalName = input.principalName !== undefined
    ? String(input.principalName ?? '').trim().slice(0, 200)
    : (existing?.principal_name ?? '');
  if (!principalName) throw new HttpError(400, 'Indica il mandante o preponente', { field: 'principalName' });

  let mandateId: number | null = existing?.mandate_id ?? null;
  if (input.mandateId !== undefined) {
    if (input.mandateId === null || input.mandateId === '') mandateId = null;
    else {
      const n = Number(input.mandateId);
      if (!Number.isInteger(n) || n < 1) throw new HttpError(400, 'Mandato non valido', { field: 'mandateId' });
      mandateId = n;
    }
  }
  // Dopo un passaggio il mandato di prima è di un altro utente: la voce già registrata si deve poter correggere lo stesso
  if (!existing || mandateId !== existing.mandate_id) assertOwnedMandate(userId, mandateId);

  const docTypeRaw = input.docType !== undefined ? String(input.docType || 'FATTURA') : (existing?.doc_type ?? 'FATTURA');
  if (!(EARNINGS_DOC_TYPES as readonly string[]).includes(docTypeRaw)) {
    throw new HttpError(400, 'Tipo documento non valido', { field: 'docType' });
  }

  const docDate = input.docDate !== undefined ? dayOrNull(input.docDate, 'docDate') : (existing?.doc_date ?? null);
  const periodFrom = input.periodFrom !== undefined ? dayOrNull(input.periodFrom, 'periodFrom') : (existing?.period_from ?? null);
  const periodTo = input.periodTo !== undefined ? dayOrNull(input.periodTo, 'periodTo') : (existing?.period_to ?? null);
  if (periodFrom && periodTo && periodFrom > periodTo) {
    throw new HttpError(400, 'La data di inizio periodo deve precedere quella di fine', { field: 'periodTo' });
  }
  const collectionDate = input.collectionDate !== undefined ? dayOrNull(input.collectionDate, 'collectionDate') : (existing?.collection_date ?? null);

  const taxableAmount = input.taxableAmount !== undefined ? parseFiniteAmount(input.taxableAmount, 'taxableAmount') : round2(existing?.taxable_amount ?? 0);
  const vatAmount = input.vatAmount !== undefined ? parseFiniteAmount(input.vatAmount, 'vatAmount') : round2(existing?.vat_amount ?? 0);
  const withholdingAmount = input.withholdingAmount !== undefined ? parseFiniteAmount(input.withholdingAmount, 'withholdingAmount') : round2(existing?.withholding_amount ?? 0);
  const enasarcoAmount = input.enasarcoAmount !== undefined ? parseFiniteAmount(input.enasarcoAmount, 'enasarcoAmount') : round2(existing?.enasarco_amount ?? 0);
  const otherDeductions = input.otherDeductions !== undefined ? parseFiniteAmount(input.otherDeductions, 'otherDeductions') : round2(existing?.other_deductions ?? 0);
  const reversalsAmount = input.reversalsAmount !== undefined ? parseFiniteAmount(input.reversalsAmount, 'reversalsAmount') : round2(existing?.reversals_amount ?? 0);

  const computedNet = fromCents(
    toCents(taxableAmount) + toCents(vatAmount) - toCents(withholdingAmount) - toCents(enasarcoAmount) - toCents(otherDeductions) - toCents(reversalsAmount)
  );
  const netAmount = input.netAmount !== undefined && input.netAmount !== null && input.netAmount !== ''
    ? parseFiniteAmount(input.netAmount, 'netAmount')
    : existing && input.taxableAmount === undefined && input.vatAmount === undefined && input.withholdingAmount === undefined
      && input.enasarcoAmount === undefined && input.otherDeductions === undefined && input.reversalsAmount === undefined
      ? round2(existing.net_amount)
      : computedNet;

  let statusRaw = input.status !== undefined ? String(input.status || '') : (existing?.status ?? '');
  if (!statusRaw) statusRaw = collectionDate ? 'INCASSATA' : 'PROPOSTA';
  if (!(EARNINGS_STATUSES as readonly string[]).includes(statusRaw)) {
    throw new HttpError(400, 'Stato non valido', { field: 'status' });
  }

  return {
    mandateId,
    principalName,
    docType: docTypeRaw,
    docNumber: input.docNumber !== undefined ? textOrNull(input.docNumber, 100) : (existing?.doc_number ?? null),
    docDate,
    periodFrom,
    periodTo,
    taxableAmount,
    vatAmount,
    withholdingAmount,
    enasarcoAmount,
    otherDeductions,
    reversalsAmount,
    netAmount,
    collectionDate,
    status: statusRaw,
    sourceKey: input.sourceKey !== undefined ? textOrNull(input.sourceKey, 150) : (existing?.source_key ?? null),
    notes: input.notes !== undefined ? textOrNull(input.notes, 2000) : (existing?.notes ?? null)
  };
}

export function createEarningsEntry(userId: number, input: EarningsInput): EarningsEntryDto {
  const f = normalizeEntryInput(userId, input);
  // Un secondo clic, o la stessa proposta aperta in due finestre, conterebbe due volte lo stesso compenso
  if (f.sourceKey && sqlite.prepare('SELECT 1 FROM earnings_entries WHERE user_id = ? AND source_key = ?').get(userId, f.sourceKey)) {
    throw new HttpError(409, 'Questa proposta è già stata registrata: ricarica la pagina per vederla');
  }
  const now = new Date().toISOString();
  const id = Number(
    sqlite
      .prepare(
        `INSERT INTO earnings_entries (
           user_id, mandate_id, principal_name, doc_type, doc_number, doc_date, period_from, period_to,
           taxable_amount, vat_amount, withholding_amount, enasarco_amount, other_deductions, reversals_amount, net_amount,
           collection_date, status, source_key, notes, created_at, updated_at
         ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`
      )
      .run(
        userId, f.mandateId, f.principalName, f.docType, f.docNumber, f.docDate, f.periodFrom, f.periodTo,
        f.taxableAmount, f.vatAmount, f.withholdingAmount, f.enasarcoAmount, f.otherDeductions, f.reversalsAmount, f.netAmount,
        f.collectionDate, f.status, f.sourceKey, f.notes, now, now
      ).lastInsertRowid
  );
  return mapEntry(getEarningsEntry(id)!);
}

export function updateEarningsEntry(id: number, input: EarningsInput): EarningsEntryDto {
  const existing = getEarningsEntry(id);
  if (!existing) throw new HttpError(404, 'Voce di compenso non trovata');
  const f = normalizeEntryInput(existing.user_id, input, existing);
  const now = new Date().toISOString();
  sqlite
    .prepare(
      `UPDATE earnings_entries
       SET mandate_id = ?, principal_name = ?, doc_type = ?, doc_number = ?, doc_date = ?, period_from = ?, period_to = ?,
           taxable_amount = ?, vat_amount = ?, withholding_amount = ?, enasarco_amount = ?, other_deductions = ?, reversals_amount = ?, net_amount = ?,
           collection_date = ?, status = ?, source_key = ?, notes = ?, updated_at = ?
       WHERE id = ?`
    )
    .run(
      f.mandateId, f.principalName, f.docType, f.docNumber, f.docDate, f.periodFrom, f.periodTo,
      f.taxableAmount, f.vatAmount, f.withholdingAmount, f.enasarcoAmount, f.otherDeductions, f.reversalsAmount, f.netAmount,
      f.collectionDate, f.status, f.sourceKey, f.notes, now, id
    );
  return mapEntry(getEarningsEntry(id)!);
}

export function deleteEarningsEntry(id: number): { attachmentPath: string | null } {
  const existing = getEarningsEntry(id);
  if (!existing) throw new HttpError(404, 'Voce di compenso non trovata');
  sqlite.prepare('DELETE FROM earnings_entries WHERE id = ?').run(id);
  return { attachmentPath: existing.attachment_path };
}

/** Confronto estratti conto trimestrali (#226) con i contratti che spiegano eventuali differenze. */
export function listStatementsComparison(userId: number, year: number): StatementsListResult {
  const profile = getTargetUserProfile(userId);
  const mandates = userMandates(userId);
  const mandateById = new Map(mandates.map((m) => [m.id, m]));

  interface SavedStatement {
    id: number;
    mandate_id: number;
    year: number;
    quarter: number;
    statement_amount: number;
    statement_date: string | null;
    payment_due_date: string | null;
    notes: string | null;
    updated_at: string;
  }
  const savedRows = sqlite
    .prepare('SELECT * FROM commission_statements WHERE user_id = ? AND year = ? ORDER BY mandate_id, quarter')
    .all(userId, year) as unknown as SavedStatement[];
  const savedByKey = new Map<string, SavedStatement>();
  for (const s of savedRows) savedByKey.set(`${s.mandate_id}|${s.quarter}`, s);

  interface CommissionJoinedRow {
    mandato: number | null;
    pratica: number | null;
    gestore: string | null;
    cliente: string | null;
    gruppo: string | null;
    importo: number | null;
    data_pagamento: string | null;
    stato_pratica: string | null;
    client_id: number | null;
    display_name: string | null;
    supplier_name: string | null;
    crm_contract_code: string | null;
    sign_date: string | null;
    payment_date: string | null;
    reversal_date: string | null;
    activation_date: string | null;
    created_at: string | null;
    stato: string | null;
  }
  const rawRows = sqlite
    .prepare(
      `${commissionRows(userId)}
       SELECT r.mandato, r.pratica, r.gestore, r.cliente, r.gruppo, r.importo, r.data_pagamento, r.stato,
              c.status AS stato_pratica, c.client_id, cl.display_name, c.supplier_name, c.crm_contract_code,
              c.sign_date, c.payment_date, c.reversal_date, c.activation_date, c.created_at
       FROM righe r
       LEFT JOIN contracts c ON c.id = r.pratica
       LEFT JOIN clients cl ON cl.id = c.client_id
       WHERE r.mandato IS NOT NULL`
    )
    .all() as unknown as CommissionJoinedRow[];

  interface ContractAgg {
    contractId: number | null;
    clientId: number | null;
    clientName: string;
    supplierName: string;
    crmContractCode: string | null;
    status: string;
    paidCents: number;
    toInvoiceCents: number;
    inProgressCents: number;
    reversedCents: number;
    koCents: number;
    signDate: string | null;
    paymentDate: string | null;
    reversalDate: string | null;
  }
  interface QuarterBucket {
    mandateId: number;
    quarter: 1 | 2 | 3 | 4;
    paidCents: number;
    toInvoiceCents: number;
    inProgressCents: number;
    reversedCents: number;
    koCents: number;
    contracts: Map<string, ContractAgg>;
  }
  const buckets = new Map<string, QuarterBucket>();
  const ensureBucket = (mandateId: number, quarter: 1 | 2 | 3 | 4): QuarterBucket => {
    const key = `${mandateId}|${quarter}`;
    let b = buckets.get(key);
    if (!b) {
      b = { mandateId, quarter, paidCents: 0, toInvoiceCents: 0, inProgressCents: 0, reversedCents: 0, koCents: 0, contracts: new Map() };
      buckets.set(key, b);
    }
    return b;
  };

  for (const s of savedRows) {
    if (mandateById.has(s.mandate_id)) ensureBucket(s.mandate_id, s.quarter as 1 | 2 | 3 | 4);
  }

  for (const r of rawRows) {
    if (!r.mandato || !mandateById.has(r.mandato)) continue;
    const refDate = r.data_pagamento || r.payment_date || r.reversal_date || r.activation_date || r.sign_date || (r.created_at ? r.created_at.slice(0, 10) : null);
    if (!refDate || !refDate.startsWith(`${year}-`)) continue;
    const q = quarterOfDate(refDate);
    if (!q) continue;
    const b = ensureBucket(r.mandato, q);
    const cents = toCents(Number(r.importo || 0));
    const g = r.gruppo || 'lavorazione';
    if (g === 'pagato') b.paidCents += cents;
    else if (g === 'fatturare') b.toInvoiceCents += cents;
    else if (g === 'storno') b.reversedCents += Math.abs(cents);
    else if (g === 'ko') b.koCents += cents;
    else b.inProgressCents += cents;

    const cKey = r.pratica ? `c:${r.pratica}` : `p:${r.gestore || ''}|${r.cliente || ''}|${refDate}`;
    let agg = b.contracts.get(cKey);
    if (!agg) {
      agg = {
        contractId: r.pratica,
        clientId: r.client_id,
        clientName: r.display_name || r.cliente || 'Cliente non indicato',
        supplierName: r.supplier_name || r.gestore || '',
        crmContractCode: r.crm_contract_code,
        status: r.stato_pratica || r.stato || g.toUpperCase(),
        paidCents: 0,
        toInvoiceCents: 0,
        inProgressCents: 0,
        reversedCents: 0,
        koCents: 0,
        signDate: r.sign_date,
        paymentDate: r.data_pagamento || r.payment_date,
        reversalDate: r.reversal_date
      };
      b.contracts.set(cKey, agg);
    }
    if (g === 'pagato') agg.paidCents += cents;
    else if (g === 'fatturare') agg.toInvoiceCents += cents;
    else if (g === 'storno') agg.reversedCents += Math.abs(cents);
    else if (g === 'ko') agg.koCents += cents;
    else agg.inProgressCents += cents;
    if (r.data_pagamento && (!agg.paymentDate || r.data_pagamento > agg.paymentDate)) agg.paymentDate = r.data_pagamento;
  }

  const rows: StatementComparisonRow[] = [...buckets.values()]
    .map((b) => {
      const m = mandateById.get(b.mandateId)!;
      const range = quarterRange(year, b.quarter);
      const saved = savedByKey.get(`${b.mandateId}|${b.quarter}`) ?? null;
      const expectedCents = b.paidCents + b.toInvoiceCents + b.inProgressCents - b.reversedCents;
      const expectedAmount = fromCents(expectedCents);
      const difference = saved ? fromCents(toCents(saved.statement_amount) - expectedCents) : null;
      const explainingContracts: ExplainingContractDto[] = [...b.contracts.values()]
        .map((c) => {
          const reason = c.reversedCents > 0
            ? 'Storno'
            : c.koCents > 0 && c.paidCents === 0
              ? 'KO / non maturata'
              : c.inProgressCents > 0 && c.paidCents === 0
                ? 'In lavorazione'
                : c.toInvoiceCents > 0 && c.paidCents === 0
                  ? 'Da fatturare'
                  : 'Pagata';
          const priority = c.reversedCents > 0 ? 0 : c.koCents > 0 ? 1 : c.inProgressCents > 0 ? 2 : c.toInvoiceCents > 0 ? 3 : 4;
          return {
            priority,
            dto: {
              contractId: c.contractId,
              clientId: c.clientId,
              clientName: c.clientName,
              supplierName: c.supplierName,
              crmContractCode: c.crmContractCode,
              status: c.status,
              // Senza le KO, come il totale del trimestre: la somma delle righe meno gli storni è l'atteso
              expectedAmount: fromCents(c.paidCents + c.toInvoiceCents + c.inProgressCents),
              koAmount: fromCents(c.koCents),
              paidAmount: fromCents(c.paidCents),
              reversedAmount: fromCents(c.reversedCents),
              signDate: c.signDate,
              paymentDate: c.paymentDate,
              reversalDate: c.reversalDate,
              reason
            }
          };
        })
        .sort((a, b2) => a.priority - b2.priority || a.dto.clientName.localeCompare(b2.dto.clientName, 'it'))
        .map((x) => x.dto);

      return {
        mandateId: b.mandateId,
        mandateLabel: m.label,
        mandateKind: m.kind,
        year,
        quarter: b.quarter,
        quarterLabel: `T${b.quarter}`,
        periodFrom: range.from,
        periodTo: range.to,
        paymentDueDefault: range.paymentDueDefault,
        expectedAmount,
        paidAmount: fromCents(b.paidCents),
        toInvoiceAmount: fromCents(b.toInvoiceCents),
        inProgressAmount: fromCents(b.inProgressCents),
        reversedAmount: fromCents(b.reversedCents),
        koAmount: fromCents(b.koCents),
        statement: saved
          ? {
            id: saved.id,
            statementAmount: round2(saved.statement_amount),
            statementDate: saved.statement_date,
            paymentDueDate: saved.payment_due_date,
            notes: saved.notes,
            updatedAt: saved.updated_at
          }
          : null,
        difference,
        hasDiff: difference !== null && Math.abs(difference) > 0.009,
        explainingContracts
      };
    })
    .sort((a, b) => a.mandateLabel.localeCompare(b.mandateLabel, 'it') || a.quarter - b.quarter);

  return {
    year,
    userId,
    isEmployee: profile.isEmployee,
    enasarcoThresholds: enasarcoThresholds(year),
    mandates,
    rows
  };
}

export function upsertStatement(userId: number, input: Record<string, unknown>) {
  const mandateId = Number(input.mandateId);
  if (!Number.isInteger(mandateId) || mandateId < 1) throw new HttpError(400, 'Scegli il mandato', { field: 'mandateId' });
  assertOwnedMandate(userId, mandateId);
  const year = Number(input.year);
  if (!Number.isInteger(year) || year < 2000 || year > 2100) throw new HttpError(400, 'Anno non valido', { field: 'year' });
  const quarter = Number(input.quarter);
  if (!Number.isInteger(quarter) || quarter < 1 || quarter > 4) throw new HttpError(400, 'Trimestre non valido', { field: 'quarter' });
  const statementAmount = parseFiniteAmount(input.statementAmount, 'statementAmount', NaN);
  if (!Number.isFinite(statementAmount)) throw new HttpError(400, 'Inserisci l\'importo dell\'estratto conto', { field: 'statementAmount' });
  const statementDate = dayOrNull(input.statementDate, 'statementDate');
  const paymentDueDate = dayOrNull(input.paymentDueDate, 'paymentDueDate') ?? quarterRange(year, quarter).paymentDueDefault;
  const notes = textOrNull(input.notes, 2000);
  const now = new Date().toISOString();

  sqlite
    .prepare(
      `INSERT INTO commission_statements (user_id, mandate_id, year, quarter, statement_amount, statement_date, payment_due_date, notes, created_at, updated_at)
       VALUES (?,?,?,?,?,?,?,?,?,?)
       ON CONFLICT(user_id, mandate_id, year, quarter) DO UPDATE SET
         statement_amount = excluded.statement_amount,
         statement_date = excluded.statement_date,
         payment_due_date = excluded.payment_due_date,
         notes = excluded.notes,
         updated_at = excluded.updated_at`
    )
    .run(userId, mandateId, year, quarter, statementAmount, statementDate, paymentDueDate, notes, now, now);

  const saved = sqlite
    .prepare('SELECT id, user_id AS userId, mandate_id AS mandateId, year, quarter, statement_amount AS statementAmount, statement_date AS statementDate, payment_due_date AS paymentDueDate, notes, updated_at AS updatedAt FROM commission_statements WHERE user_id = ? AND mandate_id = ? AND year = ? AND quarter = ?')
    .get(userId, mandateId, year, quarter);
  return saved;
}

export function deleteStatement(id: number): { userId: number } {
  const row = sqlite.prepare('SELECT user_id FROM commission_statements WHERE id = ?').get(id) as { user_id: number } | undefined;
  if (!row) throw new HttpError(404, 'Estratto conto non trovato');
  sqlite.prepare('DELETE FROM commission_statements WHERE id = ?').run(id);
  return { userId: row.user_id };
}

/** Excel per il commercialista: 4 fogli in italiano con totali esatti e senza calcolo automatico di tasse. */
export async function buildEarningsWorkbook(userId: number, year: number): Promise<Buffer> {
  const data = listEarnings(userId, year);
  const statements = listStatementsComparison(userId, year);
  const p = data.profile;

  const wb = new ExcelJS.Workbook();
  wb.creator = 'Wattly';
  wb.created = new Date();
  const eurFmt = '#,##0.00';

  // Foglio 1: Riepilogo e dati fiscali
  const wsSummary = wb.addWorksheet('Riepilogo e dati fiscali');
  wsSummary.columns = [
    { width: 32 },
    { width: 22 },
    { width: 16 },
    { width: 16 },
    { width: 16 },
    { width: 16 },
    { width: 16 },
    { width: 16 }
  ];
  const noteRow = wsSummary.addRow([EARNINGS_DISCLAIMER]);
  noteRow.font = { bold: true, color: { argb: 'FF92400E' } };
  noteRow.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFFBEB' } };
  wsSummary.mergeCells('A1:H1');

  wsSummary.addRow([]);
  const titleRow = wsSummary.addRow([`Riepilogo fiscale compensi — Anno ${year} (criterio di cassa: data di incasso)`]);
  titleRow.font = { bold: true, size: 13 };
  wsSummary.addRow([]);

  const secProfile = wsSummary.addRow(['Dati anagrafici e fiscali']);
  secProfile.font = { bold: true };
  const figureLabel = p.agentFigure && p.agentFigure in AGENT_FIGURE_LABELS ? AGENT_FIGURE_LABELS[p.agentFigure as AgentFigure] : 'Non indicato';
  const profileRows: Array<[string, string]> = [
    ['Nome / Ragione sociale', p.ragioneSociale || p.fullName],
    ['Inquadramento', figureLabel],
    ['Forma del soggetto', p.subjectType || ''],
    ['Codice fiscale', p.codiceFiscale || ''],
    ['Partita IVA', p.vatNumber || ''],
    ['Regime fiscale', p.taxRegime || ''],
    ['Codice destinatario SDI', p.sdi || ''],
    ['Codice ATECO', p.ateco || ''],
    ['Posizione Enasarco', p.enasarco || ''],
    ['Mono / plurimandatario', p.mandateScope || ''],
    ['Numero REA', [p.reaNumber, p.reaProv].filter(Boolean).join(' ')],
    ['IBAN', p.iban || ''],
    ['Email', p.email || ''],
    ['PEC', p.pec || '']
  ];
  for (const [k, v] of profileRows) wsSummary.addRow([k, v]);

  wsSummary.addRow([]);
  const secQuarters = wsSummary.addRow(['Totali per trimestre (per data di incasso)']);
  secQuarters.font = { bold: true };
  const qHeader = wsSummary.addRow(['Trimestre', 'Voci', 'Imponibile (€)', 'IVA (€)', 'Ritenuta (€)', 'Enasarco (€)', 'Altre trattenute (€)', 'Storni (€)', 'Netto (€)']);
  qHeader.font = { bold: true };
  for (const q of data.byQuarter) {
    const r = wsSummary.addRow([q.label, q.count, q.taxableAmount, q.vatAmount, q.withholdingAmount, q.enasarcoAmount, q.otherDeductions, q.reversalsAmount, q.netAmount]);
    for (let i = 3; i <= 9; i++) r.getCell(i).numFmt = eurFmt;
  }
  const qTotal = wsSummary.addRow([
    'Totale anno',
    data.totals.count,
    data.totals.taxableAmount,
    data.totals.vatAmount,
    data.totals.withholdingAmount,
    data.totals.enasarcoAmount,
    data.totals.otherDeductions,
    data.totals.reversalsAmount,
    data.totals.netAmount
  ]);
  qTotal.font = { bold: true };
  for (let i = 3; i <= 9; i++) qTotal.getCell(i).numFmt = eurFmt;

  wsSummary.addRow([]);
  const secUncollected = wsSummary.addRow(['Voci senza data di incasso (escluse dal totale fiscale)', data.uncollectedTotals.count, data.uncollectedTotals.netAmount]);
  secUncollected.font = { italic: true };
  secUncollected.getCell(3).numFmt = eurFmt;

  wsSummary.addRow([]);
  const secPrincipal = wsSummary.addRow(['Totali per mandante / preponente']);
  secPrincipal.font = { bold: true };
  const pHeader = wsSummary.addRow(['Mandante / Preponente', 'Voci', 'Imponibile (€)', 'IVA (€)', 'Ritenuta (€)', 'Enasarco (€)', 'Altre trattenute (€)', 'Storni (€)', 'Netto (€)']);
  pHeader.font = { bold: true };
  for (const pr of data.byPrincipal) {
    const r = wsSummary.addRow([pr.principalName, pr.count, pr.taxableAmount, pr.vatAmount, pr.withholdingAmount, pr.enasarcoAmount, pr.otherDeductions, pr.reversalsAmount, pr.netAmount]);
    for (let i = 3; i <= 9; i++) r.getCell(i).numFmt = eurFmt;
  }

  wsSummary.addRow([]);
  const enas = enasarcoThresholds(year);
  const whole = (n: number) => String(n).replace(/\B(?=(\d{3})+$)/g, '.');
  const enasInfo = wsSummary.addRow([
    `Riferimento informativo massimali/minimali Enasarco ${enas.year}${enas.year < year ? ` (quelli del ${year} non sono ancora in Wattly)` : ''}: Plurimandatario max € ${whole(enas.multiMandate.max)} / min € ${whole(enas.multiMandate.min)} — Monomandatario max € ${whole(enas.singleMandate.max)} / min € ${whole(enas.singleMandate.min)} (nessun calcolo eseguito da Wattly)`
  ]);
  enasInfo.font = { italic: true, color: { argb: 'FF475569' } };
  wsSummary.mergeCells(`A${enasInfo.number}:H${enasInfo.number}`);

  // Foglio 2: Registro compensi
  const wsReg = wb.addWorksheet('Registro compensi');
  const regColumns = [
    { header: 'ID', width: 8 },
    { header: 'Data incasso', width: 14 },
    { header: 'Trimestre', width: 10 },
    { header: 'Tipo documento', width: 16 },
    { header: 'N. documento', width: 16 },
    { header: 'Data documento', width: 14 },
    { header: 'Mandante / Preponente', width: 26 },
    { header: 'Periodo dal', width: 13 },
    { header: 'Periodo al', width: 13 },
    { header: 'Imponibile (€)', width: 15 },
    { header: 'IVA (€)', width: 12 },
    { header: 'Ritenuta (€)', width: 13 },
    { header: 'Enasarco (€)', width: 13 },
    { header: 'Altre trattenute (€)', width: 18 },
    { header: 'Storni (€)', width: 12 },
    { header: 'Netto (€)', width: 15 },
    { header: 'Stato', width: 12 },
    { header: 'Allegato', width: 24 },
    { header: 'Note', width: 32 }
  ];
  wsReg.columns = regColumns;
  wsReg.getRow(1).font = { bold: true };
  wsReg.views = [{ state: 'frozen', ySplit: 1 }];

  const sortedEntries = [...data.entries].sort((a, b) => (a.collectionDate || '').localeCompare(b.collectionDate || '') || a.id - b.id);
  const amountCols = [10, 11, 12, 13, 14, 15, 16];
  for (const e of sortedEntries) {
    const r = wsReg.addRow([
      e.id,
      e.collectionDate || '',
      e.quarter ? `T${e.quarter}` : '',
      DOC_TYPE_LABELS[e.docType] || e.docType,
      e.docNumber || '',
      e.docDate || '',
      e.principalName,
      e.periodFrom || '',
      e.periodTo || '',
      e.taxableAmount,
      e.vatAmount,
      e.withholdingAmount,
      e.enasarcoAmount,
      e.otherDeductions,
      e.reversalsAmount,
      e.netAmount,
      STATUS_LABELS[e.status] || e.status,
      e.attachmentName || '',
      e.notes || ''
    ]);
    for (const ci of amountCols) r.getCell(ci).numFmt = eurFmt;
  }

  const totalRow = wsReg.addRow([
    '',
    'TOTALE',
    String(year),
    '',
    '',
    '',
    `${sortedEntries.length} voci incassate`,
    '',
    '',
    data.totals.taxableAmount,
    data.totals.vatAmount,
    data.totals.withholdingAmount,
    data.totals.enasarcoAmount,
    data.totals.otherDeductions,
    data.totals.reversalsAmount,
    data.totals.netAmount,
    '',
    '',
    ''
  ]);
  totalRow.font = { bold: true };
  for (const ci of amountCols) totalRow.getCell(ci).numFmt = eurFmt;

  if (data.uncollectedEntries.length > 0) {
    wsReg.addRow([]);
    const uncHeader = wsReg.addRow([`Voci non ancora incassate (escluse dai totali dell'anno ${year})`]);
    uncHeader.font = { bold: true, italic: true };
    for (const e of data.uncollectedEntries) {
      const r = wsReg.addRow([
        e.id,
        'Non incassato',
        '',
        DOC_TYPE_LABELS[e.docType] || e.docType,
        e.docNumber || '',
        e.docDate || '',
        e.principalName,
        e.periodFrom || '',
        e.periodTo || '',
        e.taxableAmount,
        e.vatAmount,
        e.withholdingAmount,
        e.enasarcoAmount,
        e.otherDeductions,
        e.reversalsAmount,
        e.netAmount,
        STATUS_LABELS[e.status] || e.status,
        e.attachmentName || '',
        e.notes || ''
      ]);
      for (const ci of amountCols) r.getCell(ci).numFmt = eurFmt;
    }
  }

  // Foglio 3: Estratti conto trimestrali
  const wsStmt = wb.addWorksheet('Estratti conto trimestrali');
  wsStmt.columns = [
    { header: 'Mandato', width: 26 },
    { header: 'Trimestre', width: 11 },
    { header: 'Periodo', width: 24 },
    { header: 'Atteso Wattly (€)', width: 16 },
    { header: 'Pagato (€)', width: 14 },
    { header: 'Da fatturare (€)', width: 15 },
    { header: 'In lavorazione (€)', width: 16 },
    { header: 'Stornato (€)', width: 14 },
    { header: 'Estratto conto (€)', width: 17 },
    { header: 'Differenza (€)', width: 15 },
    { header: 'Data estratto', width: 14 },
    { header: 'Scadenza pagamento', width: 17 },
    { header: 'Pratiche collegate', width: 18 },
    { header: 'Note', width: 32 }
  ];
  wsStmt.getRow(1).font = { bold: true };
  wsStmt.views = [{ state: 'frozen', ySplit: 1 }];
  for (const s of statements.rows) {
    const r = wsStmt.addRow([
      s.mandateLabel,
      s.quarterLabel,
      `${s.periodFrom} → ${s.periodTo}`,
      s.expectedAmount,
      s.paidAmount,
      s.toInvoiceAmount,
      s.inProgressAmount,
      s.reversedAmount,
      s.statement ? s.statement.statementAmount : null,
      s.difference,
      s.statement?.statementDate || '',
      s.statement?.paymentDueDate || s.paymentDueDefault,
      s.explainingContracts.length,
      s.statement?.notes || ''
    ]);
    for (const ci of [4, 5, 6, 7, 8, 9, 10]) r.getCell(ci).numFmt = eurFmt;
  }

  // Foglio 4: Elementi mancanti
  const wsMiss = wb.addWorksheet('Elementi mancanti');
  wsMiss.columns = [
    { header: 'Categoria', width: 18 },
    { header: 'Riferimento', width: 30 },
    { header: 'Elemento mancante', width: 28 },
    { header: 'Dettaglio', width: 48 }
  ];
  wsMiss.getRow(1).font = { bold: true };
  wsMiss.views = [{ state: 'frozen', ySplit: 1 }];
  const catLabels: Record<MissingChecklistItem['category'], string> = {
    NON_INCASSATO: 'Non incassato',
    DOCUMENTO: 'Documento',
    ALLEGATO: 'Allegato',
    PROFILO: 'Profilo fiscale'
  };
  for (const item of data.missingChecklist) {
    wsMiss.addRow([catLabels[item.category], item.reference, item.missing, item.detail]);
  }

  return Buffer.from(await wb.xlsx.writeBuffer());
}
