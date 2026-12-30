/**
 * "Da completare": dati sbagliati o mancanti di clienti, utenze e pratiche, in tre livelli. Solo regole: nessun testo e
 * nessun accesso al database. Riusa i controlli di `validators.ts` e i dati mancanti di `missing-data.ts`.
 */
import { missingClient, missingContract, missingSupply, type MissingKey } from './missing-data.js';
import {
  cfMismatches, isExtraEuCitizenship, isPastProvince, validateATECO, validateCAP, validateCAPForProv,
  validateCF, validateEmail, validateGasProfile, validateIBAN, validatePDR, validatePEC, validatePhone,
  validatePIVA, validatePOD, validateProv, validateREA, validateRemi, validateSDI, validateVisuraFreshness
} from './validators.js';

type Row = Record<string, any>;

export type IssueLevel = 'correggere' | 'completare' | 'facoltativi';
export type IssueArea = 'cliente' | 'utenza' | 'pratica';
export type WrongKey =
  | 'cfDiverso' | 'comuneProvincia' | 'comuneProvinciaFornitura' | 'dateDocumento' | 'cfErrato' | 'pivaErrata'
  | 'ibanErrato' | 'telefonoErrato' | 'emailErrata' | 'capErrato' | 'capFornituraErrato' | 'provinciaErrata'
  | 'codiceUtenzaErrato' | 'clienteDoppio' | 'utenzaDoppia' | 'praticaScaduta'
  | 'documentoScaduto' | 'pecNonValida' | 'reaErrato' | 'atecoErrato' | 'sdiErrato'
  | 'remiErrato' | 'profiloGasErrato' | 'visuraScaduta' | 'capProvincia' | 'capProvinciaFornitura' | 'potenzaIncoerente' | 'belfioreNonTrovato';
/** Indirizzo di fornitura cercato sulla mappa e non trovato con esattezza. */
export type MapKey = 'indirizzoNonTrovato' | 'indirizzoSoloVia';
/** File che mancano tra gli allegati obbligatori (solo dove necessario il documento). */
export type AttachmentKey =
  | 'consensoSenzaModulo' | 'contrattoFirmato' | 'copiaDocumento'
  | 'visuraCamerale' | 'docIntestatarioCc' | 'permessoSoggiorno' | 'delegaImmobile'
  | 'nominaAmministratore' | 'bollettaFornitura';
export type IssueCode = MissingKey | WrongKey | MapKey | AttachmentKey;

/** Che cosa c'è da fare: correggere un campo, scriverlo, allegare un file, o controllare una situazione. */
export type IssueKind = 'errato' | 'mancante' | 'allegato' | 'verificare';
export const ISSUE_KINDS: IssueKind[] = ['errato', 'mancante', 'allegato', 'verificare'];
const KIND: Record<WrongKey | MapKey | AttachmentKey, IssueKind> = {
  cfErrato: 'errato', pivaErrata: 'errato', ibanErrato: 'errato', telefonoErrato: 'errato', emailErrata: 'errato', capErrato: 'errato', capFornituraErrato: 'errato', provinciaErrata: 'errato',
  codiceUtenzaErrato: 'errato', cfDiverso: 'errato', comuneProvincia: 'errato', comuneProvinciaFornitura: 'errato', dateDocumento: 'errato',
  documentoScaduto: 'errato', pecNonValida: 'errato', reaErrato: 'errato', atecoErrato: 'errato', sdiErrato: 'errato',
  remiErrato: 'errato', profiloGasErrato: 'errato', visuraScaduta: 'errato', capProvincia: 'errato', capProvinciaFornitura: 'errato', potenzaIncoerente: 'errato',
  consensoSenzaModulo: 'allegato', contrattoFirmato: 'allegato', copiaDocumento: 'allegato',
  visuraCamerale: 'allegato', docIntestatarioCc: 'allegato', permessoSoggiorno: 'allegato', delegaImmobile: 'allegato',
  nominaAmministratore: 'allegato', bollettaFornitura: 'allegato',
  belfioreNonTrovato: 'verificare',
  clienteDoppio: 'verificare', utenzaDoppia: 'verificare', praticaScaduta: 'verificare', indirizzoNonTrovato: 'verificare', indirizzoSoloVia: 'verificare'
};
/** Un codice che non è tra gli altri è un dato di `missing-data.ts`: un campo vuoto. */
export const issueKind = (code: IssueCode): IssueKind => (code in KIND ? KIND[code as keyof typeof KIND] : 'mancante');

/** Allegati che provano il consenso. La scheda raccolta dati no: Wattly la allega anche quando non è firmata. */
export const SIGNED_CATEGORIES = ['PDA_FIRMATA', 'PRIVACY_FIRMATA'] as const;
/** Allegati che valgono come copia del documento d'identità (la tessera sanitaria no). */
export const ID_COPY_CATEGORIES = ['CI_FRONTE_RETRO', 'PATENTE', 'PASSAPORTO', 'PERMESSO_SOGGIORNO'] as const;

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

/** Manca un file. `present` lo dice chi legge gli allegati: se non lo dice (undefined) non si giudica. */
const noFile = (code: AttachmentKey, level: IssueLevel, area: IssueArea, ref: number, present: unknown): Issue[] =>
  (present === undefined || present ? [] : [{ code, level, area, ref, detail: '' }]);
const text = (v: unknown) => String(v ?? '').trim();
const missing = (keys: MissingKey[], area: IssueArea, ref: number): Issue[] =>
  keys.map((code) => ({ code, level: OPTIONAL.has(code) ? 'facoltativi' : 'completare', area, ref, detail: '' }));

/** Province di un comune (elenco vuoto se non è noto): la passa chi ha l'elenco dei comuni, che è troppo grande per il browser. */
type ProvincesOf = (comune: string) => string[];
type BelfioreLookup = (belf: string) => { nome: string; prov: string } | null;

/** Comune in una provincia diversa da quella scritta. Un comune sconosciuto non è un errore. */
function wrongPlace(comune: unknown, prov: unknown, provincesOf?: ProvincesOf): string | null {
  const [c, p] = [text(comune), text(prov).toUpperCase()];
  if (!provincesOf || !c || !p || !validateProv(p) || isPastProvince(p)) return null;
  const real = provincesOf(c);
  return real.length > 0 && !real.includes(p) ? `${c} (${p})` : null;
}

/**
 * `signedForm`, `idCopy`, `hasVisura`, `hasCcHolderDoc`, `hasPermesso`, `hasDelega`, `hasNominaAmm`,
 * `hasActiveContract` li aggiunge chi legge gli allegati/pratiche.
 */
export function clientIssues(
  c: Row,
  provincesOf?: ProvincesOf,
  opts: { today?: string; belfioreLookup?: BelfioreLookup } = {}
): Issue[] {
  const one = (code: WrongKey, detail: string | null): Issue[] => (detail ? [{ code, level: 'correggere', area: 'cliente', ref: c.id, detail }] : []);
  const priv = c.clientType === 'PRIVATE';
  const condo = c.clientType === 'CONDOMINIUM';
  const biz = !priv && !condo;
  const today = opts.today || '';
  const personCfVal = priv ? c.codiceFiscale : c.rappCf;
  const mismatch = priv
    ? cfMismatches(c.codiceFiscale, { cognome: c.cognome, nome: c.nome, sesso: c.sesso, birthDate: c.birthDate, birthPlace: c.birthPlace, birthProv: c.birthProv }, opts.belfioreLookup)
    : cfMismatches(c.rappCf, { cognome: c.rappCognome, nome: c.rappNome, sesso: c.rappSesso, birthDate: c.rappBirthDate, birthPlace: c.rappBirthPlace, birthProv: c.rappBirthProv }, opts.belfioreLookup);
  const [issued, expires] = priv ? [c.docRilascio, c.docScadenza] : [c.rappDocRilascio, c.rappDocScadenza];
  const wrong = (code: WrongKey, ...values: Array<[unknown, (v: string) => boolean]>): Issue[] =>
    values.filter(([v, ok]) => text(v) && !ok(text(v))).map(([v]) => ({ code, level: 'correggere', area: 'cliente', ref: c.id, detail: text(v) }));
  const taxCode = (v: string) => (/^\d{11}$/.test(v) ? validatePIVA(v).ok : validateCF(v).ok);
  const personCf = (v: string) => validateCF(v).ok;
  const capOk = (cap: unknown, prov: unknown) => text(prov).toUpperCase() === 'EE' || !text(cap) || validateCAP(text(cap));
  const capProvBad = (cap: unknown, prov: unknown) =>
    text(cap) && text(prov) && text(prov).toUpperCase() !== 'EE' && validateCAP(text(cap)) && !validateCAPForProv(text(cap), text(prov));

  const cfParsed = validateCF(personCfVal);
  const belfUnknown = opts.belfioreLookup && !cfParsed.empty && cfParsed.ok && cfParsed.belf && !opts.belfioreLookup(cfParsed.belf)
    ? `${text(personCfVal)} (${cfParsed.belf})`
    : null;

  const expiredDates: Issue[] = [];
  if (today) {
    if (text(expires) && text(expires) < today) expiredDates.push({ code: 'documentoScaduto', level: 'correggere', area: 'cliente', ref: c.id, detail: text(expires) });
    if (priv && text(c.permessoSoggiornoScad) && text(c.permessoSoggiornoScad) < today) {
      expiredDates.push({ code: 'documentoScaduto', level: 'correggere', area: 'cliente', ref: c.id, detail: text(c.permessoSoggiornoScad) });
    }
    if (c.ccIntestatarioTipo === 'DIVERSO' && text(c.ccIntestatarioDocScadenza) && text(c.ccIntestatarioDocScadenza) < today) {
      expiredDates.push({ code: 'documentoScaduto', level: 'correggere', area: 'cliente', ref: c.id, detail: text(c.ccIntestatarioDocScadenza) });
    }
  }
  const visuraBad = biz && today && text(c.visuraDate) && !validateVisuraFreshness(text(c.visuraDate), today).ok ? text(c.visuraDate) : null;
  const pecNotPec = text(c.pec) && validateEmail(text(c.pec)) && !validatePEC(text(c.pec)) ? text(c.pec) : null;

  const hasDocData = Boolean(text(priv ? c.docNumero : c.rappDocNumero) || text(priv ? c.docTipo : c.rappDocTipo));
  const docRequired = hasDocData || Boolean(c.hasActiveContract);
  const permessoRequired = priv && (Boolean(text(c.permessoSoggiornoNum)) || isExtraEuCitizenship(c.cittadinanza));
  const ccHolderDocRequired = c.ccIntestatarioTipo === 'DIVERSO' && c.modalitaPagamento !== 'BOLLETTINO';
  const nominaRequired = condo && Boolean(c.condominioConAmm);

  return [
    ...wrong('cfErrato', [c.codiceFiscale, priv ? personCf : taxCode], [c.cfAzienda, taxCode], [c.rappCf, personCf], [c.delegatoCf, personCf], [c.ccIntestatarioCf, taxCode], [c.ccSecondoIntestatarioCf, personCf]),
    // L'elenco ha solo i comuni di oggi: chi è nato in un comune soppresso ha un codice giusto che non c'è. Si fa controllare, non è un errore
    ...one('belfioreNonTrovato', belfUnknown).map((i): Issue => ({ ...i, level: 'facoltativi' })),
    ...one('cfDiverso', mismatch.length ? `${text(personCfVal)} · ${mismatch.join(' · ')}` : null),
    ...one('comuneProvincia', wrongPlace(c.residenzaComune, c.residenzaProv, provincesOf)),
    ...one('dateDocumento', issued && expires && expires < issued ? `${issued} · ${expires}` : null),
    ...expiredDates,
    ...one('visuraScaduta', visuraBad),
    ...wrong('pivaErrata', [c.partitaIva, (v) => validatePIVA(v).ok], [c.studioAmmPiva, taxCode]),
    ...wrong('ibanErrato', [c.iban, (v) => validateIBAN(v).ok]),
    ...wrong('telefonoErrato', [c.cellulare, validatePhone], [c.rappCellulare, validatePhone], [c.telefonoFisso, validatePhone], [c.telAziendale, validatePhone]),
    ...wrong('emailErrata', [c.email, validateEmail], [c.emailAmm, validateEmail], [c.pec, validateEmail]),
    ...one('pecNonValida', pecNotPec),
    ...wrong('reaErrato', [c.reaNumber, validateREA]),
    ...wrong('atecoErrato', [c.ateco, validateATECO]),
    ...wrong('sdiErrato', [c.sdi, validateSDI]),
    ...(!capOk(c.residenzaCap, c.residenzaProv) ? [{ code: 'capErrato' as WrongKey, level: 'correggere' as const, area: 'cliente' as const, ref: c.id, detail: text(c.residenzaCap) }] : []),
    ...(!capOk(c.ccIntestatarioCap, c.ccIntestatarioProv) ? [{ code: 'capErrato' as WrongKey, level: 'correggere' as const, area: 'cliente' as const, ref: c.id, detail: text(c.ccIntestatarioCap) }] : []),
    ...(capProvBad(c.residenzaCap, c.residenzaProv) ? [{ code: 'capProvincia' as WrongKey, level: 'correggere' as const, area: 'cliente' as const, ref: c.id, detail: `${text(c.residenzaCap)} (${text(c.residenzaProv).toUpperCase()})` }] : []),
    ...(capProvBad(c.ccIntestatarioCap, c.ccIntestatarioProv) ? [{ code: 'capProvincia' as WrongKey, level: 'correggere' as const, area: 'cliente' as const, ref: c.id, detail: `${text(c.ccIntestatarioCap)} (${text(c.ccIntestatarioProv).toUpperCase()})` }] : []),
    ...wrong('provinciaErrata', [c.residenzaProv, validateProv], [c.ccIntestatarioProv, validateProv]),
    ...missing(missingClient(c), 'cliente', c.id),
    // Allegati obbligatori: SOLO dove il documento è necessario
    ...(c.consensoPrivacy ? noFile('consensoSenzaModulo', 'completare', 'cliente', c.id, c.signedForm) : []),
    ...(docRequired ? noFile('copiaDocumento', 'completare', 'cliente', c.id, c.idCopy) : []),
    ...(biz ? noFile('visuraCamerale', 'completare', 'cliente', c.id, c.hasVisura) : []),
    ...(nominaRequired ? noFile('nominaAmministratore', 'completare', 'cliente', c.id, c.hasNominaAmm) : []),
    ...(ccHolderDocRequired ? noFile('docIntestatarioCc', 'completare', 'cliente', c.id, c.hasCcHolderDoc) : []),
    ...(permessoRequired ? noFile('permessoSoggiorno', 'completare', 'cliente', c.id, c.hasPermesso) : []),
    ...(c.delegatoFlag ? noFile('delegaImmobile', 'completare', 'cliente', c.id, c.hasDelega) : [])
  ];
}

export function supplyIssues(sp: Row, client: Row, followsMain: boolean, provincesOf?: ProvincesOf): Issue[] {
  const place = followsMain ? null : wrongPlace(sp.comune, sp.provincia, provincesOf);
  const code = text(sp.code);
  const isGas = sp.commodity === 'GAS';
  // Se vale l'indirizzo della scheda, il suo CAP è già controllato sul cliente
  const cap = followsMain ? '' : text(sp.cap);
  const bad = code && !(isGas ? validatePDR(code) : validatePOD(code));
  const capBad = cap && text(sp.provincia).toUpperCase() !== 'EE' && !validateCAP(cap);
  const capProvBad = cap && !capBad && text(sp.provincia).toUpperCase() !== 'EE' && !validateCAPForProv(cap, text(sp.provincia));
  const remiBad = isGas && text(sp.gasRemi) && !validateRemi(text(sp.gasRemi));
  const profiloBad = isGas && text(sp.gasProfiloPrelievo) && !validateGasProfile(text(sp.gasProfiloPrelievo));
  const pImp = Number(sp.potenzaImpegnataKw);
  const pDisp = Number(sp.potenzaDisponibileKw);
  const powerBad = !isGas && sp.potenzaImpegnataKw != null && sp.potenzaDisponibileKw != null && String(sp.potenzaImpegnataKw).trim() !== '' && String(sp.potenzaDisponibileKw).trim() !== ''
    && Number.isFinite(pImp) && Number.isFinite(pDisp) && pImp > 0 && pDisp > 0 && pDisp < pImp;
  // L'indirizzo che manca nella scheda è già segnalato sul cliente
  const keys = missingSupply(sp, client, followsMain).filter((k) => !(k === 'indirizzoFornitura' && followsMain));
  return [
    ...(bad ? [{ code: 'codiceUtenzaErrato', level: 'correggere', area: 'utenza', ref: sp.id, detail: code } as Issue] : []),
    ...(place ? [{ code: 'comuneProvinciaFornitura', level: 'correggere', area: 'utenza', ref: sp.id, detail: place } as Issue] : []),
    ...(capBad ? [{ code: 'capFornituraErrato', level: 'correggere', area: 'utenza', ref: sp.id, detail: cap } as Issue] : []),
    ...(capProvBad ? [{ code: 'capProvinciaFornitura', level: 'correggere', area: 'utenza', ref: sp.id, detail: `${cap} (${text(sp.provincia).toUpperCase()})` } as Issue] : []),
    ...(remiBad ? [{ code: 'remiErrato', level: 'correggere', area: 'utenza', ref: sp.id, detail: text(sp.gasRemi) } as Issue] : []),
    ...(profiloBad ? [{ code: 'profiloGasErrato', level: 'correggere', area: 'utenza', ref: sp.id, detail: text(sp.gasProfiloPrelievo) } as Issue] : []),
    ...(powerBad ? [{ code: 'potenzaIncoerente', level: 'correggere', area: 'utenza', ref: sp.id, detail: `${pImp} / ${pDisp} kW` } as Issue] : []),
    ...missing(keys, 'utenza', sp.id),
    ...(code && sp.requiresBill !== false ? noFile('bollettaFornitura', 'completare', 'utenza', sp.id, sp.hasBill) : [])
  ];
}

/** `precision`: null = il servizio non trova nulla. Non si chiama per gli indirizzi mai cercati: non sono un errore. */
export function mapIssues(supplyId: number, address: string, precision: 'civico' | 'via' | 'comune' | null): Issue[] {
  if (precision === 'civico') return [];
  const street = precision === 'via';
  return [{ code: street ? 'indirizzoSoloVia' : 'indirizzoNonTrovato', level: street ? 'facoltativi' : 'completare', area: 'utenza', ref: supplyId, detail: address }];
}

/** `signedForm`: c'è il contratto firmato tra gli allegati della pratica. In bozza non è ancora firmato. */
export function contractIssues(ct: Row, today: string): Issue[] {
  // Lo storico letto dalle bollette è la situazione di prima del cliente, non una pratica dell'agente: non ha mandato né firma
  const own = ct.operationType !== 'STORICO_BOLLETTA' && !CLOSED.has(ct.status);
  const expired = ['ATTIVO', 'SCADUTO'].includes(ct.status) && ct.expiryDate && ct.expiryDate < today;
  return [
    ...(expired ? [{ code: 'praticaScaduta', level: 'correggere', area: 'pratica', ref: ct.id, detail: ct.expiryDate } as Issue] : []),
    ...(own ? missing(missingContract(ct), 'pratica', ct.id) : []),
    ...(own && ct.status !== 'BOZZA' ? noFile('contrattoFirmato', 'completare', 'pratica', ct.id, ct.signedForm) : [])
  ];
}

export const issueKey = (i: Pick<Issue, 'code' | 'ref' | 'detail'>): string => `${i.code}:${i.ref}:${i.detail}`;

const AREAS: Record<Exclude<IssueArea, 'cliente'>, Set<string>> = {
  utenza: new Set<IssueCode>([
    'codiceUtenzaErrato', 'comuneProvinciaFornitura', 'capFornituraErrato', 'capProvinciaFornitura', 'utenzaDoppia',
    'indirizzoNonTrovato', 'indirizzoSoloVia', 'codiceUtenza', 'indirizzoFornitura',
    'fornitoreAttuale', 'consumo', 'remiErrato', 'profiloGasErrato', 'potenzaIncoerente', 'bollettaFornitura'
  ]),
  pratica: new Set<IssueCode>(['praticaScaduta', 'contrattoFirmato', 'mandato', 'utenza', 'stato', 'offerta', 'dataFirma'])
};
/** Le parti di una chiave, con che cosa è `ref`: chi copia i dati altrove deve scriverci l'id nuovo. */
export function issueKeyParts(key: string): { code: string; ref: number; detail: string; area: IssueArea } | null {
  const [, code, ref, detail] = /^(\w+):(\d+):(.*)$/s.exec(key) ?? [];
  return code ? { code, ref: Number(ref), detail, area: AREAS.utenza.has(code) ? 'utenza' : AREAS.pratica.has(code) ? 'pratica' : 'cliente' } : null;
}
