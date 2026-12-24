// Estrazione dati anagrafici e tecnici dal testo di bollette / documenti PDF (5B.2 + 5B.3).
// Funzioni pure: nessun accesso a DB o file system. Il testo arriva da pdf-text.ts.
// Regola d'oro: si propone solo ciò che è scritto nel documento; la conferma è sempre umana.

import { findComuneByBelfiore, findComuneByName } from '../../../../shared/src/comuni-belfiore.js';
import { normIt, parseDateFlexible, validateCF, validateIBAN, validatePIVA } from '../../../../shared/src/validators.js';
import { localDay } from '../../../../shared/src/local-day.js';

export type ExtractTarget = 'CLIENT' | 'SUPPLY_POINT' | 'NEW_SUPPLY_POINT';

export interface ExtractCandidate {
  target: ExtractTarget;
  field: string; // chiave camelCase del DB (clients / supply_points)
  value: string;
  confidence: number; // 0-100
  snippet: string;
  code?: string | null; // POD/PDR a cui si riferisce (utenze)
  commodity?: 'LUCE' | 'GAS' | null;
  note?: string;
}

export interface DocAnalysis {
  textChars: number;
  isScan: boolean;
  docKind: 'BOLLETTA' | 'CARTA_IDENTITA' | 'ALTRO';
  supplier: string | null;
  docDate: string | null; // ISO
  holderName: string | null;
  codes: Array<{ commodity: 'LUCE' | 'GAS'; code: string }>;
  offerName: string | null;
  ceExpiry: string | null; // ISO, scadenza condizioni economiche se scritta
  candidates: ExtractCandidate[];
}

export interface ExtractContext {
  displayName?: string | null;
  clientType?: string | null;
  /** Fornitori da riconoscere sulle bollette (nome canonico + parole chiave). */
  supplierPatterns?: Array<{ name: string; re: RegExp }>;
  billHints?: BillHints;
  /** Testo letto da un'immagine: codici da ripulire e proposte sempre da verificare. */
  ocr?: boolean;
}

// ---------------------------------------------------------------------------
// Etichette leggibili (usate anche dal frontend tramite API)
export const FIELD_LABELS: Record<string, string> = {
  codiceFiscale: 'Codice fiscale',
  cognome: 'Cognome',
  nome: 'Nome',
  sesso: 'Sesso',
  birthDate: 'Data di nascita',
  birthPlace: 'Luogo di nascita',
  birthProv: 'Provincia di nascita',
  partitaIva: 'Partita IVA',
  cfAzienda: 'C.F. azienda',
  email: 'Email',
  pec: 'PEC',
  cellulare: 'Cellulare',
  iban: 'IBAN',
  residenzaVia: 'Residenza / recapito: via',
  residenzaCiv: 'Residenza / recapito: civico',
  residenzaCap: 'Residenza / recapito: CAP',
  residenzaComune: 'Residenza / recapito: comune',
  residenzaProv: 'Residenza / recapito: provincia',
  docTipo: 'Tipo documento',
  docNumero: 'Numero documento',
  docScadenza: 'Scadenza documento',
  docRilascio: 'Rilascio documento',
  code: 'Nuova fornitura (POD/PDR)',
  via: 'Fornitura: via',
  civico: 'Fornitura: civico',
  cap: 'Fornitura: CAP',
  comune: 'Fornitura: comune',
  provincia: 'Fornitura: provincia',
  potenzaImpegnataKw: 'Potenza impegnata (kW)',
  potenzaDisponibileKw: 'Potenza disponibile (kW)',
  consumoAnnuo: 'Consumo annuo (kWh/Smc)',
  fornitoreAttuale: 'Fornitore attuale',
  distributore: 'Distributore',
  mercatoAttuale: 'Mercato',
  tipologiaCliente: 'Tipologia cliente',
  gasRemi: 'Codice REMI',
  gasMatricola: 'Matricola contatore',
  gasClasseCalibro: 'Classe contatore gas',
  tensione: 'Tensione',
  fasi: 'Fasi',
  opzioneTariffaria: 'Opzione tariffaria',
  codiceUso: 'Categoria d\'uso'
};


// Dati delle società di vendita e dei distributori (forniti dai moduli privati dell'installazione): servono a
// riconoscere il distributore e a non proporre partita IVA o email della società come dati del cliente.
export interface BillHints {
  distributors?: Array<{ name: string; re: RegExp }>;
  issuerTaxIds?: Set<string>;
  issuerEmailDomain?: RegExp;
  issuerEmailLocal?: RegExp;
}
const NEVER = /$^/;
let DISTRIBUTORS: Array<{ name: string; re: RegExp }> = [];
let SUPPLIER_TAX_IDS = new Set<string>();
let SUPPLIER_EMAIL_DOMAINS = NEVER;
let SUPPLIER_EMAIL_LOCAL = NEVER;
function useHints(h: BillHints = {}): void {
  DISTRIBUTORS = h.distributors || [];
  SUPPLIER_TAX_IDS = h.issuerTaxIds || new Set();
  SUPPLIER_EMAIL_DOMAINS = h.issuerEmailDomain || NEVER;
  SUPPLIER_EMAIL_LOCAL = h.issuerEmailLocal || NEVER;
}
const PERSONAL_EMAIL_DOMAINS = /@(gmail|libero|hotmail|yahoo|alice|tiscali|virgilio|outlook|icloud|live|tin|fastwebnet|email|inwind|msn|me|aol|teletu|katamail)\./i;
const PEC_DOMAINS = /@([\w-]+\.)*(pec|legalmail|lamiapec|pecdotcom|arubapec|postacert|cert|registerpec|pecimprese|sicurezzapostale|gigapec)\./i;

// ---------------------------------------------------------------------------
// Utilità
const MONTHS: Record<string, number> = {
  gennaio: 1, febbraio: 2, marzo: 3, aprile: 4, maggio: 5, giugno: 6, luglio: 7, agosto: 8,
  settembre: 9, ottobre: 10, novembre: 11, dicembre: 12
};

export function parseItDate(s: string): string | null {
  const t = s.trim().toLowerCase();
  let m = t.match(/(\d{1,2})[./-](\d{1,2})[./-](\d{4})/);
  if (m) return isoOf(+m[3], +m[2], +m[1]);
  m = t.match(/(\d{1,2})\s+(gennaio|febbraio|marzo|aprile|maggio|giugno|luglio|agosto|settembre|ottobre|novembre|dicembre)\s+(\d{4})/);
  if (m) return isoOf(+m[3], MONTHS[m[2]], +m[1]);
  return null;
}

function isoOf(y: number, mo: number, d: number): string | null {
  return y < 1900 || y > 2100 ? null : parseDateFlexible(`${d}/${mo}/${y}`)?.iso ?? null;
}

function parseNumberIt(s: string): number | null {
  let t = s.trim();
  if (!t) return null;
  if (/^\d{1,3}(\.\d{3})+(,\d+)?$/.test(t)) t = t.replace(/\./g, '').replace(',', '.');
  else t = t.replace(',', '.');
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
}

function clip(s: string, n = 140): string {
  const t = s.replace(/\s+/g, ' ').trim();
  return t.length > n ? t.slice(0, n - 1) + '…' : t;
}

function titleCase(s: string): string {
  return s
    .toLowerCase()
    .replace(/(^|[\s'’-])([a-zàèéìòù])/g, (_m, a, b) => a + b.toUpperCase());
}

function cfLetters(str: string, isName: boolean): string {
  const s = normIt(str).replace(/[^A-Z]/g, '');
  const cons = s.replace(/[AEIOU]/g, '');
  const vows = s.replace(/[^AEIOU]/g, '');
  if (isName && cons.length >= 4) return cons[0] + cons[2] + cons[3];
  return (cons + vows + 'XXX').slice(0, 3);
}

const NAME_NOISE = new Set([
  'CASA', 'RESID', 'RESIDENTE', 'MARE', 'GAS', 'LUCE', 'PIVA', 'P.IVA', 'IVA', 'P', 'SNC', 'SRL', 'SAS', 'SPA', 'DI',
  'VOLTURA', 'DA', 'CI', 'C', 'I', 'RIFARE', 'SCADE', 'NEGOZIO', 'UFFICIO', 'BOX', 'GARAGE', 'CANTINA', 'E', 'O.S.A.'
]);

/** Token "di persona" del nome cliente (senza note tra parentesi e parole di servizio). */
export function personTokens(displayName: string): string[] {
  return normIt(displayName.replace(/\(.*?\)/g, ' '))
    .split(/[\s/]+/)
    .map((t) => t.replace(/[^A-Z']/g, ''))
    .filter((t) => t.length >= 2 && !NAME_NOISE.has(t));
}

/** Se il CF corrisponde al nome del cliente restituisce la divisione cognome/nome. */
export function matchCfToName(cf: string, displayName: string): { cognome: string; nome: string } | null {
  const toks = personTokens(displayName);
  if (toks.length < 2) return null;
  const head = cf.slice(0, 6);
  // prova tutte le finestre contigue (il nome cliente può contenere 2 persone o parole extra)
  for (let start = 0; start < toks.length; start++) {
    for (let end = start + 2; end <= Math.min(toks.length, start + 5); end++) {
      const w = toks.slice(start, end);
      for (let k = 1; k < w.length; k++) {
        const a = w.slice(0, k).join(' ');
        const b = w.slice(k).join(' ');
        if (cfLetters(a, false) + cfLetters(b, true) === head) return { cognome: a, nome: b };
        if (cfLetters(b, false) + cfLetters(a, true) === head) return { cognome: b, nome: a };
      }
    }
  }
  return null;
}

// ---------------------------------------------------------------------------
// Indirizzi
const STREET_RE =
  "(?:VIA|V\\.LE|VIALE|PIAZZA|P\\.ZZA|PIAZZALE|P\\.LE|CORSO|C\\.SO|STRADA|STR\\.|VICOLO|V\\.LO|LARGO|LOCALITA'?|LOCALITÀ|LOC\\.|FRAZIONE|FRAZ\\.|BORGO|CONTRADA|C\\.DA|VIA\\s+LOTT\\.|STRADELLO|CORTE|VIALETTO|BORGATA|REGIONE|SALITA|LUNGO\\w*|RIONE|PODERE|CASCINA|CORTILE)";

export interface ParsedAddress {
  via: string;
  civico: string | null;
  cap: string;
  comune: string;
  prov: string;
  verified: boolean; // comune+provincia trovati nell'elenco ISTAT
}

export function parseAddress(raw: string): ParsedAddress | null {
  const s = raw.replace(/\s+/g, ' ').replace(/\s*-\s*$/, '').trim().toUpperCase();
  const re = new RegExp(
    `(${STREET_RE}\\s+[A-ZÀ-Ü0-9'’.\\s]+?)\\s*,?\\s*(\\d+\\s?[A-Z]?(?:\\s?/\\s?[A-Z0-9]+)?|SNC|S\\.N\\.C\\.?|SN)?\\s*[,\\-–]?\\s*(\\d{5})\\s*[,\\-–]?\\s+(.*)$`
  );
  const m = s.match(re);
  if (!m) return null;
  let via = m[1].trim().replace(/[,-]+$/, '').trim();
  let civico = (m[2] || '').replace(/\s+/g, '') || null;
  if (!civico) {
    const mv = via.match(/^(.*?\D)\s+(\d+[A-Z]?)$/);
    if (mv) { via = mv[1].trim(); civico = mv[2]; }
  }
  const cap = m[3];
  // dopo il CAP: "COMUNE PR" oppure "COMUNE (PR)"; si cerca la divisione confermata dall'elenco ISTAT
  const toks = m[4].replace(/[(),]/g, ' ').split(/\s+/).filter(Boolean);
  let best: { comune: string; prov: string; verified: boolean } | null = null;
  for (let j = 1; j <= Math.min(6, toks.length - 1); j++) {
    const prov = toks[j];
    if (!/^[A-Z]{2}$/.test(prov)) continue;
    const comune = toks.slice(0, j).join(' ').replace(/[.\-–]+$/, '');
    const c = findComuneByName(comune);
    if (c && c.prov === prov) { best = { comune: c.nome, prov, verified: true }; break; }
    if (!best && j <= 4) best = { comune, prov, verified: false };
  }
  if (!best) return null;
  if (via.length < 4 || via.length > 70) return null;
  return { via: titleCase(via), civico, cap, comune: titleCase(best.comune), prov: best.prov, verified: best.verified };
}

function findAddressAfter(lines: string[], idx: number, firstRest: string, maxLines = 4): { addr: ParsedAddress; snippet: string } | null {
  let acc = firstRest;
  for (let k = 0; k <= maxLines; k++) {
    if (k > 0) {
      const l = lines[idx + k];
      if (l === undefined) break;
      acc = acc ? `${acc} ${l}` : l;
    }
    const a = parseAddress(acc);
    if (a) return { addr: a, snippet: clip(acc) };
  }
  return null;
}

// ---------------------------------------------------------------------------
// Analisi principale

export function detectSupplier(text: string, patterns: Array<{ name: string; re: RegExp }> = []): string | null {
  const lower = text.toLowerCase();
  let best: { name: string; score: number } | null = null;
  for (const s of patterns) {
    const n = (lower.match(s.re) || []).length;
    if (n > 0 && (!best || n > best.score)) best = { name: s.name, score: n };
  }
  return best && best.score >= 2 ? best.name : null;
}

const CONSUMPTION = '(\\d{1,3}(?:\\.\\d{3})+(?:,\\d+)?|\\d+(?:,\\d+)?)\\s*(kWh|Smc|mc|Sm3)\\b';

/**
 * Consumo annuo scritto alla riga `idx` di una bolletta, null se non è di un anno intero.
 * Nei primi mesi alcune bollette chiamano "consumo annuo" quello dall'inizio della fornitura: con le date si accetta
 * solo un periodo di circa un anno; senza date la durata non si conosce e non si propone nulla.
 */
function annualConsumption(lines: string[], idx: number): { num: string; unit: string } | null {
  const win = lines.slice(idx, idx + 3).join(' ');
  const found = (m: RegExpMatchArray | null) => (m ? { num: m[1], unit: m[2] } : null);
  if (/consumo (gas|elettrico)\s+consumo annuo/i.test(lines[idx])) {
    // Due colonne: l'ordine dei due valori nel testo cambia da bolletta a bolletta, fa fede la riga con le date
    const DATE = '(\\d{2}/\\d{2}/\\d{4})';
    const rest = lines.slice(idx).join(' ');
    const start = rest.match(new RegExp(`consumo da inizio fornitura\\s+dal ${DATE} al ${DATE}`, 'i'));
    if (start) {
      const days = (Date.parse(parseItDate(start[2]) || '') - Date.parse(parseItDate(start[1]) || '')) / 86_400_000 + 1;
      if (!(days >= 360 && days <= 370)) return null;
      return found(rest.slice(start.index! + start[0].length).match(new RegExp(`^[:\\s]*${CONSUMPTION}`, 'i')));
    }
    // Mai il valore di una sola fascia (F1: …)
    const m = win.replace(new RegExp(`F\\d:?\\s*${CONSUMPTION}`, 'gi'), '').match(new RegExp(`consumo annuo[^\\n]{0,40}?${CONSUMPTION}[^\\n]{0,20}?${CONSUMPTION}`, 'i'));
    return m ? { num: m[3], unit: m[4] } : null;
  }
  if (/periodo:?\s*consumo da inizio fornitura/i.test(win)) return null;
  // "consumo annuo oltre 2.200 kWh": è una soglia dell'offerta, non il consumo del cliente
  const m = win.match(new RegExp(`consumo annu[oa]([^\\n]{0,90}?)${CONSUMPTION}`, 'i'));
  if (m && /\bF3\s+tot/i.test(m[1])) {
    // Riga con le fasce e il totale in fondo: vale il totale, se la somma torna
    const row = [...win.slice(m.index! + m[0].length - m[2].length - m[3].length - 1).matchAll(new RegExp(CONSUMPTION, 'gi'))].slice(0, 4);
    const [f1, f2, f3, tot] = row.map((x) => parseNumberIt(x[1]) ?? NaN);
    return Math.abs(f1 + f2 + f3 - tot) <= 2 ? { num: row[3][1], unit: row[3][2] } : null;
  }
  return m && !/\b(oltre|fino a|superior[ei]|inferior[ei]|maggior[ei]|minor[ei]|tra|entro)\b/i.test(m[1]) ? { num: m[2], unit: m[3] } : null;
}

/** Tensione e fasi scritte in bolletta. "BT" senza i volt non basta: 230 e 400 V sono scelte diverse. */
function supplyVoltage(lines: string[], idx: number): { tensione: string | null; fasi: string | null } {
  const l = lines[idx];
  if (!/^tensione(?: nominale| di fornitura| di alimentazione)*\s*(?::|$|BT\b|MT\b|\d)/i.test(l)) return { tensione: null, fasi: null };
  // Etichetta sola: il valore è sulla riga sotto
  const v = l.replace(/^tensione(?: nominale| di fornitura| di alimentazione)*\s*:?\s*/i, '') || lines[idx + 1] || '';
  const volt = v.match(/\b(220|230|380|400)\s*(?:V|Volt)?\b/i)?.[1];
  return {
    tensione: /^(MT\b|media tensione)/i.test(v) ? 'MT' : volt ? (Number(volt) < 300 ? 'BT_230' : 'BT_400') : null,
    fasi: /\bmonofase\b/i.test(v) ? 'MONOFASE' : /\btrifase\b/i.test(v) ? 'TRIFASE' : null
  };
}

/** Prezzo a una, due o più fasce dell'offerta luce in corso, null se la riga non lo dice (o parla del gas). */
function tariffOption(lines: string[], idx: number): string | null {
  const l = lines[idx];
  let v = '';
  if (/^tariffa (?:mono|bio|multio|trio)raria$/i.test(l)) v = l;
  else {
    const m = l.match(/^tipologia (?:di )?prezzo\s*:?\s*(.*)$/i);
    if (!m) return null;
    v = m[1] || lines[idx + 1] || '';
  }
  if (/\bgas\b/i.test(v)) return null;
  if (/\bmonoraria\b/i.test(v)) return 'MONORARIA';
  if (/\bbioraria\b/i.test(v)) return 'BIORARIA';
  return /\b(?:multi|tri)oraria\b|\bper fasce orarie\b/i.test(v) ? 'MULTIORARIA' : null;
}

/**
 * Categoria d'uso del gas (C1 riscaldamento, C2 cottura e/o acqua calda, C3 tutte e due, C4 e C5 condizionamento,
 * T1 e T2 tecnologico) dalla descrizione in bolletta; null se la descrizione è tagliata o lascia la scelta aperta.
 */
export function gasUseCategory(lines: string[], idx: number, ocr = false): string | null {
  const m = lines[idx].match(/(?:tipologia (?:d['’]|di )?\s?uso(?: del gas)?|tipo uso|^uso)\s*(?::|(?=\s|$))\s*(.*)$/i);
  if (!m) return null;
  let v = m[1].trim();
  for (let k = 1; k <= 2; k++) {
    const next = lines[idx + k] || '';
    // Il testo continua sotto se la riga è vuota, se riprende in minuscolo o se quella prima finisce a metà
    if (v && !/^[a-zàèéìòù]/.test(next)) break;
    v = /[a-z]-$/.test(v) ? v.slice(0, -1) + next : `${v} ${next}`.trim();
  }
  if (ocr) {
    // Letta da un'immagine, l'etichetta può finire a metà di una descrizione su due righe: l'inizio è sulla riga sopra
    const above = [lines[idx - 1], lines[idx - 2]].find((l) => /\brisc\w*\s*\+/i.test(l || ''));
    if (above) v = `${above.slice(above.search(/\brisc/i))} ${v}`;
    else if (!/^(?:uso\s+)?(?:risc|cott|prod|acqua|cond|tecn)/i.test(v)) return null; // inizio illeggibile: poteva dire altro
  }
  // Moduli con tutte le caselle C1…C5, oppure "riscaldamento e/o cottura": non dicono quale vale
  if (/\(C\d\)/.test(v) || /^(?:uso\s+)?risc[a-z.]*\s+e\/o/i.test(v)) return null;
  const risc = /\brisc/i.test(v);
  const cott = /\bcott|\bacqua\b/i.test(v);
  const cond = /\bcondiz/i.test(v);
  const tec = /\btecnol/i.test(v);
  if (tec) return cott || cond ? null : risc ? 'T2' : 'T1';
  if (cond) return cott ? null : risc ? 'C5' : 'C4';
  if (risc) return cott ? 'C3' : /[+,]\s*$|\be$/i.test(v) ? null : 'C1';
  // Descrizione tagliata ("…ACQUA CALDA SANI"): dopo poteva esserci il riscaldamento
  if (!cott || /[+,/]\s*$|\b(?:e|s|sa|san|sani|calda)$/i.test(v)) return null;
  return 'C2';
}

/** Affidabilità massima di un dato letto da un'immagine: sotto la soglia dei dati "sicuri", una cifra può essere sbagliata. */
const OCR_MAX_CONFIDENCE = 70;

/** Cifra al posto della lettera che le somiglia (O → 0, I → 1…). */
const ocrDigits = (s: string) => s.replace(/[OQD]/g, '0').replace(/[Il|]/g, '1').replace(/S/g, '5').replace(/B/g, '8');

/** POD letti da un'immagine ("1T001E…", "ITO01E…", spazi, carattere di controllo in coda) riportati alla forma normale. */
export function fixOcrCodes(text: string): string {
  return text.replace(
    /(?<![A-Za-z0-9])[I1l|]\s?[T7]7?\s?([0-9OQDIl|]{3})\s?E\s?([0-9OQDIl|SB]{7})([0-9A-Zl|])([0-9A-Z]?)(?![A-Za-z0-9])/g,
    (m, area: string, num: string, last: string, extra: string) => {
      const start = `IT${ocrDigits(area)}E${ocrDigits(num)}`;
      // Areti (002): l'ultimo carattere è davvero una lettera, anche se somiglia a una cifra
      if (start.startsWith('IT002E') && /[A-Z]/.test(last) && !extra) return start + last;
      return /[0-9OQDIl|SB]/.test(last) ? start + ocrDigits(last) : m;
    }
  );
}

export function analyzeText(textIn: string, ctx: ExtractContext = {}): DocAnalysis {
  useHints(ctx.billHints);
  const text = (ctx.ocr ? fixOcrCodes(textIn) : textIn).replace(/\r/g, '');
  const lines = text.split('\n').map((l) => l.trim()).filter((l) => l && !/^=== PAG \d+ ===$/.test(l));
  const textChars = text.replace(/=== PAG \d+ ===|\s/g, '').length;
  const out: DocAnalysis = {
    textChars,
    isScan: textChars < (ctx.ocr ? 60 : 200), // una tessera fotografata ha poco testo
    docKind: 'ALTRO',
    supplier: null,
    docDate: null,
    holderName: null,
    codes: [],
    offerName: null,
    ceExpiry: null,
    candidates: []
  };
  if (out.isScan) return out;

  const add = (c: ExtractCandidate) => {
    const v = c.value.trim();
    if (!v) return;
    if (ctx.ocr) c = { ...c, confidence: Math.min(c.confidence, OCR_MAX_CONFIDENCE) };
    const dup = out.candidates.find((x) => x.target === c.target && x.field === c.field && x.value === v && (x.code || null) === (c.code || null));
    if (dup) { dup.confidence = Math.max(dup.confidence, c.confidence); return; }
    out.candidates.push({ ...c, value: v });
  };

  const isCorporateLine = (l: string) =>
    /s\.?p\.?a\.?\b|sede legale|r\.?e\.?a\.?|capitale sociale|registro (delle )?imprese|gruppo iva|soggetta|societ[aà] (con socio|soggetta|partecipante)|direzione e coordinamento|cap\.? soc/i.test(l);

  // --- Tipo documento
  if (/carta d['’ ]?identit|identity card|repubblica italiana.{0,40}identit/i.test(text)) out.docKind = 'CARTA_IDENTITA';
  if (/bolletta|fattura|\bPOD\b|\bPDR\b|punto di (prelievo|riconsegna)|consumo annuo/i.test(text)) out.docKind = 'BOLLETTA';

  // --- Fornitore e data documento
  out.supplier = out.docKind === 'BOLLETTA' ? detectSupplier(text, ctx.supplierPatterns) : null;
  // Una data futura o della bolletta successiva ("La prossima bolletta sarà" / "emessa il 18/01/2027") non è quella del documento
  const today = localDay();
  const issued = (re: RegExp): string | null => {
    for (let i = 0; i < Math.min(lines.length, 400); i++) {
      const m = lines[i].match(re);
      if (!m) continue;
      const before = lines[i].slice(0, m.index);
      if (/prossim|previst/i.test(`${before.trim() ? before : lines[i - 1] || ''} ${m[0]}`)) continue;
      const d = parseItDate(m.at(-1)!);
      if (d && d <= today) return d;
    }
    return null;
  };
  out.docDate = issued(/(?:emess[ao]|emissione)[^\d]{0,25}(\d{1,2}[./-]\d{1,2}[./-]\d{4}|\d{1,2}\s+[a-z]+\s+\d{4})/i);
  if (!out.docDate) {
    // etichetta su una riga e data sulla successiva ("Emessa il" / "12 gennaio 2026")
    for (let i = 0; i < lines.length - 1; i++) {
      if (/^(emess[ao]( il| in data)?|data (di )?emissione):?$/i.test(lines[i])) {
        const d = parseItDate(lines[i + 1]);
        if (d && d <= today) { out.docDate = d; break; }
      }
    }
  }
  // "Bolletta n. 123 del 18/08/2026", "Fattura: 100/123 del 17/08/2026"
  out.docDate ??= issued(/\b(?:bolletta|fattura|documento)\b[^\d]{0,40}?(?:\bn\s*[°º.]|\bnumero\b|:).{0,40}?\bdel\s+(\d{1,2}[./-]\d{1,2}[./-]\d{4}|\d{1,2}\s+[a-z]+\s+\d{4})/i);

  // --- Offerta e scadenza condizioni economiche (solo informative)
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    if (!out.offerName) {
      const m = l.match(/^(?:nome (?:dell['’])?offerta|la tua offerta|offerta contrattuale attiva)[:\s]*(.*)$/i);
      if (m) {
        const v = (m[1] || lines[i + 1] || '').trim();
        if (v && v.length <= 70 && !/codice|tipologia/i.test(v)) out.offerName = v;
      }
    }
    if (!out.ceExpiry && /scadenza (delle )?condizioni economiche|data scadenza offerta|valide fino al|condizioni economiche dell['’]offerta/i.test(l)) {
      const d = parseItDate(l) || parseItDate(lines[i + 1] || '');
      if (d) out.ceExpiry = d;
    }
  }

  // --- Codici POD / PDR
  const codeLines: Array<{ idx: number; commodity: 'LUCE' | 'GAS'; code: string }> = [];
  lines.forEach((l, idx) => {
    for (const m of l.matchAll(/\b(?:(IT\d{3}E\d{8})[A-Z]?|(IT002E\d{7}[A-Z]))\b/g)) codeLines.push({ idx, commodity: 'LUCE', code: m[1] || m[2] });
  });
  lines.forEach((l, idx) => {
    if (!/\bPDR\b|punto di riconsegna|codice pdr/i.test(l)) return;
    for (let k = 0; k <= 2; k++) {
      const t = lines[idx + k] || '';
      const m = t.match(/(?<![\d])(\d{14})(?![\d])/);
      if (m) { codeLines.push({ idx: idx + k, commodity: 'GAS', code: m[1] }); break; }
    }
  });
  for (const c of codeLines) {
    if (!out.codes.find((x) => x.code === c.code)) out.codes.push({ commodity: c.commodity, code: c.code });
  }
  const nearestCode = (idx: number) => {
    if (out.codes.length === 1) return out.codes[0];
    let best: { d: number; c: { commodity: 'LUCE' | 'GAS'; code: string } } | null = null;
    for (const c of codeLines) {
      const d = Math.abs(c.idx - idx) + (c.idx < idx ? 0 : 0.5);
      if (!best || d < best.d) best = { d, c: { commodity: c.commodity, code: c.code } };
    }
    return best && best.d <= 40 ? best.c : null;
  };

  // --- Intestatario (nome sulla riga successiva a etichette tipiche)
  for (let i = 0; i < Math.min(lines.length, 120); i++) {
    const m = lines[i].match(/^(?:contratto intestato a|intestatario(?: del contratto| fornitura)?|titolare(?: del contratto)?|cliente|ragione sociale|nome e cognome)[:\s]*(.*)$/i);
    if (!m) continue;
    const v = (m[1] || lines[i + 1] || '').trim();
    if (v && /^[A-ZÀ-Ü'’. &-]{5,60}$/i.test(v) && !/\d/.test(v) && !/codice|fiscale|numero|dati|fornitura/i.test(v)) {
      out.holderName = v.toUpperCase().replace(/^CONTRATTO\s+/, '');
      break;
    }
  }

  const displayName = ctx.displayName || out.holderName || '';

  // --- Codici fiscali (persona)
  const cfSeen = new Map<string, { idx: number }>();
  lines.forEach((l, idx) => {
    for (const m of l.toUpperCase().matchAll(/\b([A-Z]{6}[0-9LMNPQRSTUV]{2}[ABCDEHLMPRST][0-9LMNPQRSTUV]{2}[A-Z][0-9LMNPQRSTUV]{3}[A-Z])\b/g)) {
      if (validateCF(m[1]).ok && !cfSeen.has(m[1])) cfSeen.set(m[1], { idx });
    }
  });
  const cfList = [...cfSeen.entries()];
  for (const [cf, info] of cfList) {
    const split = displayName ? matchCfToName(cf, displayName) : null;
    const dec = validateCF(cf);
    const snippet = clip(lines[info.idx]);
    if (split) {
      add({ target: 'CLIENT', field: 'codiceFiscale', value: cf, confidence: 97, snippet, note: 'Corrisponde al nome del cliente' });
      add({ target: 'CLIENT', field: 'cognome', value: split.cognome, confidence: 90, snippet: `Dal codice fiscale ${cf}` });
      add({ target: 'CLIENT', field: 'nome', value: split.nome, confidence: 90, snippet: `Dal codice fiscale ${cf}` });
    } else if (cfList.length === 1) {
      add({ target: 'CLIENT', field: 'codiceFiscale', value: cf, confidence: 55, snippet, note: 'Non corrisponde al nome del cliente: verificare l\'intestatario' });
    } else {
      continue;
    }
    if (dec.ok && dec.sex && dec.yyyy) {
      const conf = split ? 92 : 50;
      add({ target: 'CLIENT', field: 'sesso', value: dec.sex, confidence: conf, snippet: `Dal codice fiscale ${cf}` });
      add({ target: 'CLIENT', field: 'birthDate', value: isoOf(dec.yyyy, dec.mm!, dec.dd!) || '', confidence: conf, snippet: `Dal codice fiscale ${cf}` });
      const com = dec.belf ? findComuneByBelfiore(dec.belf) : null;
      if (com) {
        add({ target: 'CLIENT', field: 'birthPlace', value: titleCase(com.nome), confidence: conf, snippet: `Dal codice fiscale ${cf} (${dec.belf})` });
        add({ target: 'CLIENT', field: 'birthProv', value: com.prov, confidence: conf, snippet: `Dal codice fiscale ${cf} (${dec.belf})` });
      }
    }
  }

  // --- Partita IVA del cliente (con etichetta, esclusa la società emittente)
  lines.forEach((l, idx) => {
    const ctxText = `${lines[idx - 1] || ''} ${l}`;
    if (!/partita\s*iva|p\.?\s?iva|c\.f\.\s*\/\s*p\.?\s?iva|codice fiscale\s*\/\s*partita iva/i.test(ctxText)) return;
    if (isCorporateLine(l)) return;
    const window = [l, lines[idx + 1] || '', lines[idx + 2] || ''].join(' ');
    for (const m of window.matchAll(/(?:IT)?(?<!\d)(\d{11})(?!\d)/g)) {
      const p = m[1];
      if (SUPPLIER_TAX_IDS.has(p) || !validatePIVA(p).ok) continue;
      add({ target: 'CLIENT', field: 'partitaIva', value: p, confidence: 80, snippet: clip(window) });
    }
  });
  // "Codice fiscale 12345678903 - Partita IVA IT12345678903" → cf azienda
  for (const l of lines) {
    const m = l.match(/codice fiscale[:\s]*(\d{11})\b/i);
    if (m && !isCorporateLine(l) && !SUPPLIER_TAX_IDS.has(m[1]) && validatePIVA(m[1]).ok) {
      add({ target: 'CLIENT', field: 'cfAzienda', value: m[1], confidence: 75, snippet: clip(l) });
    }
  }

  // --- Email / PEC
  lines.forEach((l) => {
    for (const m of l.matchAll(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g)) {
      const e = m[0].toLowerCase().replace(/\.+$/, '');
      if (SUPPLIER_EMAIL_DOMAINS.test(e.split('@')[1] || '')) continue;
      // caselle delle società di vendita su domini generici (es. il nome del fornitore su una PEC comune)
      if (SUPPLIER_EMAIL_LOCAL.test(e.split('@')[0] || '')) continue;
      if (PEC_DOMAINS.test(e)) {
        add({ target: 'CLIENT', field: 'pec', value: e, confidence: 70, snippet: clip(l) });
      } else {
        const labelled = /e-?mail|posta elettronica|recapito/i.test(l);
        add({ target: 'CLIENT', field: 'email', value: e, confidence: PERSONAL_EMAIL_DOMAINS.test(e) ? (labelled ? 85 : 75) : 50, snippet: clip(l) });
      }
    }
  });

  // --- Cellulare (solo con etichetta esplicita)
  lines.forEach((l) => {
    for (const m of l.matchAll(/(cellulare|cell\.?|telefono|tel\.?|validat[oa](?: con)?|recapito telefonico)[^\d]{0,25}(?:\+39\s?)?(3[1-9]\d)[\s.]?(\d{3})[\s.]?(\d{3,4})\b/gi)) {
      if (/numero verde|servizio clienti|da rete|sms|distributore|guasti/i.test(l)) continue;
      const num = `${m[2]}${m[3]}${m[4]}`;
      if (num.length < 9 || num.length > 10) continue;
      add({ target: 'CLIENT', field: 'cellulare', value: num, confidence: 80, snippet: clip(l) });
    }
  });

  // --- IBAN del cliente (solo conto di addebito, mai IBAN per bonifici al fornitore)
  lines.forEach((l, idx) => {
    const ctxText = `${lines[idx - 1] || ''} ${l}`;
    if (!/addebit|domicilia|conto (corrente )?di addebito|sdd|rid\b/i.test(ctxText)) return;
    if (/bonifico|a favore|beneficiario|intestato a .*s\.?p\.?a/i.test(ctxText)) return;
    for (const m of l.matchAll(/\b(IT\s?\d{2}\s?[A-Z]\s?(?:\d\s?){10}(?:[A-Z0-9]\s?){12})/g)) {
      const v = validateIBAN(m[1]);
      if (v.ok && v.normalized) add({ target: 'CLIENT', field: 'iban', value: v.normalized, confidence: 85, snippet: clip(l) });
    }
  });

  // --- Indirizzo di fornitura (utenza)
  const supplyAddrIdx: number[] = [];
  lines.forEach((l, idx) => {
    const m = l.match(/(indirizzo (?:di |della )?fornitura|dati (?:della )?fornitura|luogo di fornitura|ubicazione (?:della )?fornitura|punto di fornitura|fornitura in)[:\s]*(.*)$/i);
    if (!m) return;
    const rest = (m[2] || '').replace(/^(PDR|POD|Matricola misuratore|\s)+/gi, '').trim();
    const found = findAddressAfter(lines, idx, rest, 3);
    if (!found) return;
    supplyAddrIdx.push(idx);
    const code = nearestCode(idx);
    const conf = found.addr.verified ? 85 : 60;
    const base = { snippet: found.snippet, code: code?.code || null, commodity: code?.commodity || null };
    const target: ExtractTarget = 'SUPPLY_POINT';
    if (!code) return;
    add({ ...base, target, field: 'via', value: found.addr.via, confidence: conf });
    if (found.addr.civico) add({ ...base, target, field: 'civico', value: found.addr.civico, confidence: conf });
    add({ ...base, target, field: 'cap', value: found.addr.cap, confidence: conf });
    add({ ...base, target, field: 'comune', value: found.addr.comune, confidence: conf });
    add({ ...base, target, field: 'provincia', value: found.addr.prov, confidence: conf });
  });

  // --- Indirizzo di recapito (intestazione della bolletta) → proposta come residenza
  if (out.docKind === 'BOLLETTA') {
    const nameToks = personTokens(displayName);
    let recapito: { addr: ParsedAddress; snippet: string; how: string } | null = null;
    for (let i = 0; i < Math.min(lines.length, 60) && !recapito; i++) {
      const l = lines[i];
      const lab = l.match(/^(indirizzo di (?:fatturazione|recapito|spedizione)|recapito(?: bolletta)?)[:\s]*(.*)$/i);
      if (lab) {
        // l'indirizzo può essere 1-3 righe dopo (talvolta dopo il C.F.)
        const f = findAddressAfter(lines, i, lab[2] || '', 3) || findAddressAfter(lines, i + 1, '', 3);
        if (f) recapito = { ...f, how: 'Indirizzo di fatturazione/recapito' };
        continue;
      }
      if (nameToks.length >= 2) {
        const lt = normIt(l).split(/\s+/);
        const hits = nameToks.filter((t) => lt.includes(t)).length;
        if (hits >= 2 && lt.length <= nameToks.length + 3 && !/\d/.test(l)) {
          const f = findAddressAfter(lines, i + 1, '', 2);
          if (f) recapito = { ...f, how: 'Intestazione della bolletta' };
        }
      }
    }
    if (recapito) {
      const sameAsSupply = out.candidates.some((c) => c.field === 'via' && c.value === recapito!.addr.via);
      const conf = (recapito.addr.verified ? 65 : 45) + (sameAsSupply ? 10 : 0);
      const note = `${recapito.how}${sameAsSupply ? ' (coincide con l\'indirizzo di fornitura)' : ''}`;
      const base = { target: 'CLIENT' as const, snippet: recapito.snippet, note };
      add({ ...base, field: 'residenzaVia', value: recapito.addr.via, confidence: conf });
      if (recapito.addr.civico) add({ ...base, field: 'residenzaCiv', value: recapito.addr.civico, confidence: conf });
      add({ ...base, field: 'residenzaCap', value: recapito.addr.cap, confidence: conf });
      add({ ...base, field: 'residenzaComune', value: recapito.addr.comune, confidence: conf });
      add({ ...base, field: 'residenzaProv', value: recapito.addr.prov, confidence: conf });
    }
  }

  // --- Dati tecnici per utenza
  const spAdd = (idx: number, field: string, value: string, confidence: number, snippet: string, wantCommodity?: 'LUCE' | 'GAS') => {
    let code = nearestCode(idx);
    if (wantCommodity && code && code.commodity !== wantCommodity) {
      const alt = out.codes.filter((c) => c.commodity === wantCommodity);
      code = alt.length === 1 ? alt[0] : null;
    }
    if (!code) return;
    add({ target: 'SUPPLY_POINT', field, value, confidence, snippet: clip(snippet), code: code.code, commodity: code.commodity });
  };

  lines.forEach((l, idx) => {
    const win = [l, lines[idx + 1] || '', lines[idx + 2] || ''].join(' ');
    let m = win.match(/potenza impegnata[:\s]*(\d+(?:[.,]\d+)?)\s*kW\b/i);
    if (m && /potenza impegnata/i.test(l)) {
      const n = parseNumberIt(m[1]);
      if (n && n > 0 && n < 1000) spAdd(idx, 'potenzaImpegnataKw', String(n), 85, win, 'LUCE');
    }
    m = win.match(/potenza disponibile[:\s]*(\d+(?:[.,]\d+)?)\s*kW\b/i);
    if (m && /potenza disponibile/i.test(l)) {
      const n = parseNumberIt(m[1]);
      if (n && n > 0 && n < 1000) spAdd(idx, 'potenzaDisponibileKw', String(n), 85, win, 'LUCE');
    }
    if (/consumo annuo|consumo annuale|il tuo consumo annuo/i.test(l) && !/per fascia/i.test(l)) {
      const mm = annualConsumption(lines, idx);
      const n = mm && parseNumberIt(mm.num);
      if (mm && n && n > 0 && n < 5_000_000) spAdd(idx, 'consumoAnnuo', String(Math.round(n)), 80, win, /kwh/i.test(mm.unit) ? 'LUCE' : 'GAS');
    }
    m = win.match(/(?:codice\s+)?re\.?\s?mi[:\s]*(?:n\.?\s*)?(\d{8})(?!\d)/i);
    if (m && /re\.?\s?mi/i.test(l)) spAdd(idx, 'gasRemi', m[1], 85, win, 'GAS');
    m = win.match(/matricola(?: del)?(?: contatore| misuratore)?[:\s]*([A-Z]{0,6}\d[A-Z0-9]{6,20})\b/i);
    if (m && /matricola/i.test(l) && !/^\d{14}$/.test(m[1])) {
      const near = nearestCode(idx);
      if (near?.commodity !== 'LUCE' || /\bgas\b|misuratore/i.test(l)) spAdd(idx, 'gasMatricola', m[1].toUpperCase(), 75, win, 'GAS');
    } else if (/matricola/i.test(l)) {
      // tabella: "Indirizzo di fornitura PDR Matricola misuratore" e valori sulla riga sotto
      const m2 = (lines[idx + 1] || '').match(/\b([A-Z]{2,5}\d{8,16})\b/);
      if (m2) spAdd(idx, 'gasMatricola', m2[1], 70, `${l} ${lines[idx + 1]}`, 'GAS');
    }
    const volt = supplyVoltage(lines, idx);
    if (volt.tensione) spAdd(idx, 'tensione', volt.tensione, 85, win, 'LUCE');
    if (volt.fasi) spAdd(idx, 'fasi', volt.fasi, 85, win, 'LUCE');
    const option = tariffOption(lines, idx);
    if (option && nearestCode(idx)?.commodity === 'LUCE') spAdd(idx, 'opzioneTariffaria', option, 75, win, 'LUCE');
    const use = gasUseCategory(lines, idx, ctx.ocr);
    if (use) spAdd(idx, 'codiceUso', use, 80, win, 'GAS');
    m = win.match(/classe (?:del )?(?:misuratore|contatore)[:\s]*(?:classe\s*)?G\s?0*(\d{1,4})\b/i);
    if (m && /classe/i.test(l)) spAdd(idx, 'gasClasseCalibro', `G${m[1]}`, 85, win, 'GAS');
    if (/tipologia (di )?cliente|tipologia d['’]uso|tipo cliente/i.test(l)) {
      const w = win.toLowerCase();
      let tip: string | null = null;
      if (/domestico\s+non\s+residente/.test(w)) tip = 'non_res';
      else if (/domestico\s+residente/.test(w)) tip = 'dom_res';
      else if (/condomini/.test(w)) tip = 'condominio';
      else if (/(usi|uso) non domestic|altri usi|non domestico|business/.test(w)) tip = 'NON_DOM';
      else if (/domestic/.test(w)) tip = null; // domestico senza residenza: non deducibile
      if (tip) {
        const near = nearestCode(idx);
        const val = tip === 'NON_DOM' ? (near?.commodity === 'GAS' ? 'comm' : 'bta') : tip;
        spAdd(idx, 'tipologiaCliente', val, 75, win);
      }
    }
  });

  // --- Mercato: le diciture di servizio (tutela, STG, vulnerabilità) contano solo se la
  // bolletta non dichiara "Mercato libero" (molte bollette citano i servizi a titolo informativo)
  {
    const short = lines.filter((l) => l.length <= 70);
    const libero = short.find((l) => /^mercato libero\b/i.test(l));
    let mercato: string | null = null;
    let snip = '';
    if (libero) { mercato = 'LIBERO'; snip = libero; }
    else {
      const serv = short.find((l) => /^(?:[\w .]+-\s*)?servizio (a |di |delle )?(tutele graduali|tutela della vulnerabilit|maggior tutela|tutela\b|salvaguardia)/i.test(l));
      if (serv) {
        snip = serv;
        if (/graduali/i.test(serv)) mercato = 'STG';
        else if (/vulnerabilit/i.test(serv)) mercato = 'VULNERABILE';
        else if (/salvaguardia/i.test(serv)) mercato = 'SALVAGUARDIA';
        else mercato = 'TUTELA';
      }
    }
    if (mercato) for (const c of out.codes) add({ target: 'SUPPLY_POINT', field: 'mercatoAttuale', value: mercato, confidence: 75, snippet: clip(snip), code: c.code, commodity: c.commodity });
  }

  // Fornitore e distributore valgono per tutte le utenze del documento
  if (out.supplier) {
    for (const c of out.codes) {
      add({ target: 'SUPPLY_POINT', field: 'fornitoreAttuale', value: out.supplier, confidence: 70, snippet: `Società emittente della bolletta${out.docDate ? ` del ${out.docDate}` : ''}`, code: c.code, commodity: c.commodity, note: 'Fornitore alla data della bolletta' });
    }
  }
  for (const c of out.codes) {
    const want = c.commodity;
    for (const d of DISTRIBUTORS) {
      const isGasDistr = /2i rete gas|italgas|retigas|tea sei|erogasmet|lereti|centria|inrete/i.test(d.name);
      const isLuceDistr = /e-distribuzione|areti|unareti|edyna/i.test(d.name);
      if ((want === 'GAS' && isLuceDistr && !isGasDistr) || (want === 'LUCE' && isGasDistr && !isLuceDistr)) continue;
      const li = lines.findIndex((l) => d.re.test(l));
      if (li >= 0) {
        add({ target: 'SUPPLY_POINT', field: 'distributore', value: d.name, confidence: out.codes.length === 1 ? 70 : 55, snippet: clip(lines[li]), code: c.code, commodity: c.commodity });
        break;
      }
    }
  }

  // --- Documento d'identità (solo PDF con testo, es. CIE esportata)
  if (out.docKind === 'CARTA_IDENTITA') {
    const m = text.toUpperCase().match(/\b(C[A-Z]\d{5}[A-Z]{2}|[A-Z]{2}\d{7})\b/);
    if (m) {
      add({ target: 'CLIENT', field: 'docTipo', value: 'CI', confidence: 70, snippet: 'Carta d\'identità' });
      add({ target: 'CLIENT', field: 'docNumero', value: m[1], confidence: 70, snippet: clip(m[0]) });
    }
    const sc = text.match(/(scadenza|expiry)[^\d]{0,30}(\d{2}[./]\d{2}[./]\d{4})/i);
    if (sc) add({ target: 'CLIENT', field: 'docScadenza', value: parseItDate(sc[2]) || '', confidence: 65, snippet: clip(sc[0]) });
    const em = text.match(/(emissione|rilascio|issuing)[^\d]{0,30}(\d{2}[./]\d{2}[./]\d{4})/i);
    if (em) add({ target: 'CLIENT', field: 'docRilascio', value: parseItDate(em[2]) || '', confidence: 65, snippet: clip(em[0]) });
  }

  // Utenze del documento: proposte come "nuova utenza" (il servizio le scarta se già presenti)
  for (const c of out.codes) {
    add({ target: 'NEW_SUPPLY_POINT', field: 'code', value: c.code, confidence: 90, snippet: `${c.commodity === 'LUCE' ? 'POD' : 'PDR'} ${c.code} nel documento`, code: c.code, commodity: c.commodity });
  }

  return out;
}
