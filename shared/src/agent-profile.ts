/**
 * Inquadramento fiscale, metodo di lavoro e campi richiesti del profilo agente (#228).
 * Solo controlli di forma e completezza: le regole di legge non confermate sono sempre avvisi, mai blocchi.
 */
import { CONTACT_TYPE_CODES, type ContactType } from './contract-values.js';
import { cfMismatches, type CfMismatch } from './validators.js';

export const AGENT_FIGURES = ['AGENTE', 'PROCACCIATORE', 'INCARICATO', 'DIPENDENTE'] as const;
export type AgentFigure = (typeof AGENT_FIGURES)[number];

export const SUBJECT_TYPES = ['PERSONA_FISICA', 'SOCIETA'] as const;
export type SubjectType = (typeof SUBJECT_TYPES)[number];

export const TAX_REGIMES = ['ORDINARIO', 'FORFETTARIO'] as const;
export type TaxRegime = (typeof TAX_REGIMES)[number];

export const MANDATE_SCOPES = ['MONOMANDATARIO', 'PLURIMANDATARIO'] as const;
export type MandateScope = (typeof MANDATE_SCOPES)[number];

export const COMPANY_KINDS = ['CAPITALI', 'PERSONE'] as const;
export type CompanyKind = (typeof COMPANY_KINDS)[number];

export const INCARICATO_MODES = ['ABITUALE', 'OCCASIONALE'] as const;
export type IncaricatoMode = (typeof INCARICATO_MODES)[number];

export const WORK_METHOD_CODES = CONTACT_TYPE_CODES;
export type WorkMethod = ContactType;

export const AGENT_FIGURE_LABELS: Record<AgentFigure, string> = {
  AGENTE: 'Agente di commercio',
  PROCACCIATORE: 'Procacciatore d\'affari',
  INCARICATO: 'Incaricato alla vendita a domicilio',
  DIPENDENTE: 'Dipendente o interno'
};

export const WORK_METHOD_LABELS: Record<WorkMethod, string> = {
  VISITA_RICHIESTA: 'Visita richiesta dal cliente',
  VISITA_NON_RICHIESTA: 'Visita non richiesta',
  UFFICIO: 'Ufficio o negozio',
  A_DISTANZA: 'A distanza'
};

const PROFILE_FIELD_LABELS: Record<string, string> = {
  agentFigure: 'Inquadramento',
  subjectType: 'Forma del soggetto',
  nome: 'Nome',
  cognome: 'Cognome',
  codiceFiscale: 'Codice fiscale',
  birthDate: 'Data di nascita',
  birthPlace: 'Luogo di nascita',
  birthProv: 'Provincia di nascita',
  indirizzoVia: 'Via / piazza',
  indirizzoCiv: 'Civico',
  indirizzoCap: 'CAP',
  indirizzoComune: 'Comune',
  indirizzoProv: 'Provincia di residenza',
  cellulare: 'Cellulare',
  email: 'Email',
  workMethods: 'Metodo di lavoro',
  hasVat: 'Partita IVA sì/no',
  vatNumber: 'Partita IVA',
  pec: 'PEC',
  sdi: 'Codice destinatario SDI',
  ateco: 'Codice ATECO',
  taxRegime: 'Regime fiscale',
  iban: 'IBAN',
  mandateScope: 'Mono o plurimandatario',
  reaNumber: 'Numero REA',
  reaProv: 'Provincia REA',
  sciaDate: 'Data SCIA',
  enasarco: 'Posizione Enasarco',
  hasCollaborators: 'Collaboratori sì/no',
  ragioneSociale: 'Ragione sociale',
  legalForm: 'Forma giuridica',
  legalRep: 'Legale rappresentante',
  companyKind: 'Tipo di società',
  incaricoDate: 'Data dell\'incarico',
  badgeNumber: 'Numero tesserino',
  badgeExpiry: 'Scadenza tesserino',
  incaricatoMode: 'Incaricato abituale o occasionale'
};

export function profileFieldLabel(field: string): string {
  return PROFILE_FIELD_LABELS[field] ?? field;
}

export interface AgentProfileData {
  agentFigure?: string | null;
  subjectType?: string | null;
  hasVat?: boolean | number | null;
  taxRegime?: string | null;
  sdi?: string | null;
  ateco?: string | null;
  mandateScope?: string | null;
  reaNumber?: string | null;
  reaProv?: string | null;
  sciaDate?: string | null;
  hasCollaborators?: boolean | number | null;
  legalForm?: string | null;
  legalRep?: string | null;
  companyKind?: string | null;
  incaricoDate?: string | null;
  badgeNumber?: string | null;
  badgeExpiry?: string | null;
  incaricatoMode?: string | null;
  workMethods?: string[] | null;
  nome?: string | null;
  cognome?: string | null;
  ragioneSociale?: string | null;
  codiceFiscale?: string | null;
  vatNumber?: string | null;
  email?: string | null;
  pec?: string | null;
  phone?: string | null;
  cellulare?: string | null;
  birthDate?: string | null;
  birthPlace?: string | null;
  birthProv?: string | null;
  indirizzoVia?: string | null;
  indirizzoCiv?: string | null;
  indirizzoCap?: string | null;
  indirizzoComune?: string | null;
  indirizzoProv?: string | null;
  iban?: string | null;
  enasarco?: string | null;
}

const isTrue = (v: boolean | number | null | undefined): boolean => v === true || v === 1;
const isFalse = (v: boolean | number | null | undefined): boolean => v === false || v === 0;
const hasValue = (v: unknown): boolean => {
  if (Array.isArray(v)) return v.length > 0;
  if (typeof v === 'boolean') return true;
  if (typeof v === 'number') return v === 0 || v === 1;
  return typeof v === 'string' && v.trim() !== '';
};

export function parseWorkMethods(jsonOrList: unknown): WorkMethod[] {
  let raw: unknown = jsonOrList;
  if (typeof jsonOrList === 'string') {
    if (!jsonOrList.trim()) return [];
    try { raw = JSON.parse(jsonOrList); } catch { return []; }
  }
  if (!Array.isArray(raw)) return [];
  const allowed = new Set<string>(WORK_METHOD_CODES);
  return [...new Set(raw.map((x) => String(x)).filter((x): x is WorkMethod => allowed.has(x)))];
}

function isAgentFigure(v: unknown): v is AgentFigure {
  return typeof v === 'string' && (AGENT_FIGURES as readonly string[]).includes(v);
}

/** Vero se la figura e le scelte del profilo prevedono la partita IVA e i suoi campi fiscali. */
export function needsVatForProfile(p: AgentProfileData): boolean {
  if (p.agentFigure === 'AGENTE') return true;
  if (p.agentFigure === 'PROCACCIATORE') return isTrue(p.hasVat);
  if (p.agentFigure === 'INCARICATO') return p.incaricatoMode === 'ABITUALE' || isTrue(p.hasVat);
  return false;
}

/** Vero se si devono chiedere i dati della società. */
export function showsCompanyFields(p: AgentProfileData): boolean {
  return p.subjectType === 'SOCIETA' && (p.agentFigure === 'AGENTE' || (p.agentFigure === 'PROCACCIATORE' && isTrue(p.hasVat)));
}

const COMMON_FIELDS = [
  'nome', 'cognome', 'codiceFiscale', 'birthDate', 'birthPlace', 'birthProv',
  'indirizzoVia', 'indirizzoCiv', 'indirizzoCap', 'indirizzoComune', 'indirizzoProv',
  'cellulare', 'email', 'workMethods'
] as const;

const VAT_FIELDS = ['vatNumber', 'pec', 'sdi', 'ateco', 'taxRegime', 'iban'] as const;
const COMPANY_FIELDS = ['ragioneSociale', 'legalForm', 'legalRep', 'companyKind'] as const;

/** Campi obbligatori per completare il profilo della figura scelta. Senza figura si chiede prima `agentFigure`. */
export function requiredFieldsForProfile(p: AgentProfileData): string[] {
  if (!isAgentFigure(p.agentFigure)) return ['agentFigure'];
  const fields: string[] = [...COMMON_FIELDS];
  if (p.agentFigure === 'DIPENDENTE') return fields;

  if (p.agentFigure === 'AGENTE') {
    fields.push(...VAT_FIELDS, 'mandateScope', 'reaNumber', 'reaProv', 'sciaDate', 'enasarco', 'hasCollaborators');
    if (p.subjectType === 'SOCIETA') fields.push(...COMPANY_FIELDS);
    return fields;
  }

  if (p.agentFigure === 'PROCACCIATORE') {
    fields.push('hasVat');
    if (isTrue(p.hasVat)) {
      fields.push(...VAT_FIELDS);
      if (p.subjectType === 'SOCIETA') fields.push(...COMPANY_FIELDS);
    }
    return fields;
  }

  // INCARICATO
  fields.push('incaricoDate', 'badgeNumber', 'badgeExpiry', 'incaricatoMode');
  if (needsVatForProfile(p)) fields.push(...VAT_FIELDS);
  return fields;
}

/** Elenco dei campi obbligatori ancora vuoti o non scelti. */
export function missingProfileFields(p: AgentProfileData): string[] {
  const req = requiredFieldsForProfile(p);
  const record = p as Record<string, unknown>;
  return req.filter((field) => {
    if (field === 'hasVat' || field === 'hasCollaborators') {
      return !isTrue(record[field] as boolean | number | null | undefined) && !isFalse(record[field] as boolean | number | null | undefined);
    }
    return !hasValue(record[field]);
  });
}

/** Dati d'identità: solo questi, se mancano, bloccano nuove pratiche e PDA (#426). Gli altri danno un avviso. */
const BLOCKING_FIELDS: ReadonlySet<string> = new Set(['agentFigure', 'nome', 'cognome', 'codiceFiscale', 'ragioneSociale']);

export const isBlockingProfileField = (field: string): boolean => BLOCKING_FIELDS.has(field);

/** Eventuali incoerenze tra codice fiscale e dati anagrafici (solo avviso, mai blocco). */
export function profileCfMismatches(p: AgentProfileData): CfMismatch[] {
  return cfMismatches(p.codiceFiscale, {
    cognome: p.cognome,
    nome: p.nome,
    birthDate: p.birthDate
  });
}
