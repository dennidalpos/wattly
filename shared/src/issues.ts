/**
 * "Da sanare": dati sbagliati o mancanti di clienti, utenze e pratiche, in tre livelli. Solo regole: nessun testo e
 * nessun accesso al database. Riusa i controlli di `validators.ts` e i dati mancanti di `missing-data.ts`.
 */
import { missingClient, missingContract, missingSupply, type MissingKey } from './missing-data.js';
import { validateCAP, validateCF, validateEmail, validateIBAN, validatePDR, validatePhone, validatePIVA, validatePOD, validateProv } from './validators.js';

type Row = Record<string, any>;

export type IssueLevel = 'correggere' | 'completare' | 'facoltativi';
export type IssueArea = 'cliente' | 'utenza' | 'pratica';
export type WrongKey = 'cfErrato' | 'pivaErrata' | 'ibanErrato' | 'telefonoErrato' | 'emailErrata' | 'capErrato' | 'provinciaErrata' | 'codiceUtenzaErrato' | 'clienteDoppio' | 'utenzaDoppia' | 'praticaScaduta';
/** Indirizzo di fornitura cercato sulla mappa e non trovato con esattezza. */
export type MapKey = 'indirizzoNonTrovato' | 'indirizzoSoloVia';
export type IssueCode = MissingKey | WrongKey | MapKey;

export interface Issue {
  code: IssueCode;
  level: IssueLevel;
  area: IssueArea;
  /** Riga interessata: id del cliente, dell'utenza o della pratica. */
  ref: number;
  /** Valore sbagliato o riferimento da mostrare; fa parte della chiave, così un nuovo errore torna a vedersi. */
  detail: string;
}

/** Dati utili ma non indispensabili per seguire il cliente. */
const OPTIONAL = new Set<MissingKey>(['documento', 'iban', 'consumo', 'dataFirma', 'fornitoreAttuale', 'offerta']);
/** Pratiche finite: ciò che manca non serve più. */
const CLOSED = new Set(['KO', 'SUPERATO', 'CHIUSO']);

const text = (v: unknown) => String(v ?? '').trim();
const missing = (keys: MissingKey[], area: IssueArea, ref: number): Issue[] =>
  keys.map((code) => ({ code, level: OPTIONAL.has(code) ? 'facoltativi' : 'completare', area, ref, detail: '' }));

export function clientIssues(c: Row): Issue[] {
  const wrong = (code: WrongKey, ...values: Array<[unknown, (v: string) => boolean]>): Issue[] =>
    values.filter(([v, ok]) => text(v) && !ok(text(v))).map(([v]) => ({ code, level: 'correggere', area: 'cliente', ref: c.id, detail: text(v) }));
  const taxCode = (v: string) => (/^\d{11}$/.test(v) ? validatePIVA(v).ok : validateCF(v).ok);
  return [
    ...wrong('cfErrato', [c.codiceFiscale, taxCode], [c.cfAzienda, taxCode], [c.rappCf, taxCode]),
    ...wrong('pivaErrata', [c.partitaIva, (v) => validatePIVA(v).ok]),
    ...wrong('ibanErrato', [c.iban, (v) => validateIBAN(v).ok]),
    ...wrong('telefonoErrato', [c.cellulare, validatePhone], [c.rappCellulare, validatePhone]),
    ...wrong('emailErrata', [c.email, validateEmail], [c.emailAmm, validateEmail], [c.pec, validateEmail]),
    ...wrong('capErrato', [c.residenzaCap, validateCAP]),
    ...wrong('provinciaErrata', [c.residenzaProv, validateProv]),
    ...missing(missingClient(c), 'cliente', c.id)
  ];
}

export function supplyIssues(sp: Row, client: Row, followsMain: boolean): Issue[] {
  const code = text(sp.code);
  const bad = code && !(sp.commodity === 'GAS' ? validatePDR(code) : validatePOD(code));
  // L'indirizzo che manca nella scheda è già segnalato sul cliente
  const keys = missingSupply(sp, client, followsMain).filter((k) => !(k === 'indirizzoFornitura' && followsMain));
  return [
    ...(bad ? [{ code: 'codiceUtenzaErrato', level: 'correggere', area: 'utenza', ref: sp.id, detail: code } as Issue] : []),
    ...missing(keys, 'utenza', sp.id)
  ];
}

/** `precision`: null = il servizio non trova nulla. Non si chiama per gli indirizzi mai cercati: non sono un errore. */
export function mapIssues(supplyId: number, address: string, precision: 'civico' | 'via' | 'comune' | null): Issue[] {
  if (precision === 'civico') return [];
  const street = precision === 'via';
  return [{ code: street ? 'indirizzoSoloVia' : 'indirizzoNonTrovato', level: street ? 'facoltativi' : 'completare', area: 'utenza', ref: supplyId, detail: address }];
}

export function contractIssues(ct: Row, today: string): Issue[] {
  // Lo storico letto dalle bollette è la situazione di prima del cliente, non una pratica dell'agente: non ha mandato né firma
  const own = ct.operationType !== 'STORICO_BOLLETTA' && !CLOSED.has(ct.status);
  const expired = ['ATTIVO', 'SCADUTO'].includes(ct.status) && ct.expiryDate && ct.expiryDate < today;
  return [
    ...(expired ? [{ code: 'praticaScaduta', level: 'correggere', area: 'pratica', ref: ct.id, detail: ct.expiryDate } as Issue] : []),
    ...(own ? missing(missingContract(ct), 'pratica', ct.id) : [])
  ];
}

export const issueKey = (i: Pick<Issue, 'code' | 'ref' | 'detail'>): string => `${i.code}:${i.ref}:${i.detail}`;
