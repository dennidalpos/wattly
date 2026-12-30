// Validatori condivisi (client + server) coerenti con backup-v2.0 e normative Italia ARERA/SII
// Nessun import esterno: importabile direttamente anche da Node nei test E2E.

/** Principali prefissi ARERA del codice POD (prime 3 cifre dopo "IT"). */
export const POD_DISTRIBUTOR_PREFIX: Record<string, string> = {
  '001': 'e-distribuzione',
  '002': 'Areti',
  '003': 'Unareti',
  '004': 'Ireti',
  '005': 'Inrete Distribuzione Energia',
  '006': 'AcegasApsAmga',
  '007': 'Megareti',
  '008': 'V-Reti',
  '010': 'Deval',
  '012': 'Edyna',
  '013': 'Set Distribuzione',
  '014': 'ASM Terni',
  '015': 'RetiPiù',
  '016': 'LD Reti'
};

/** Estrae il distributore noto dal prefisso del codice POD (es. IT001E... -> e-distribuzione). */
export function distributorFromPod(pod?: string | null): string | null {
  const s = String(pod ?? '').trim().toUpperCase().replace(/\s+/g, '');
  const m = /^IT(\d{3})E/.exec(s);
  if (!m) return null;
  return POD_DISTRIBUTOR_PREFIX[m[1]] || null;
}

interface CfResult {
  empty: boolean;
  ok: boolean;
  cf?: string;
  dd?: number;
  mm?: number;
  yyyy?: number;
  sex?: 'M' | 'F';
  belf?: string;
  reason?: 'format' | 'checkdigit' | 'date';
}

const CF_ODD: Record<string, number> = {
  '0': 1, '1': 0, '2': 5, '3': 7, '4': 9, '5': 13, '6': 15, '7': 17, '8': 19, '9': 21,
  'A': 1, 'B': 0, 'C': 5, 'D': 7, 'E': 9, 'F': 13, 'G': 15, 'H': 17, 'I': 19, 'J': 21,
  'K': 2, 'L': 4, 'M': 18, 'N': 20, 'O': 11, 'P': 3, 'Q': 6, 'R': 8, 'S': 12, 'T': 14,
  'U': 16, 'V': 10, 'W': 22, 'X': 25, 'Y': 24, 'Z': 23
};

const CF_EVEN: Record<string, number> = {
  '0': 0, '1': 1, '2': 2, '3': 3, '4': 4, '5': 5, '6': 6, '7': 7, '8': 8, '9': 9,
  'A': 0, 'B': 1, 'C': 2, 'D': 3, 'E': 4, 'F': 5, 'G': 6, 'H': 7, 'I': 8, 'J': 9,
  'K': 10, 'L': 11, 'M': 12, 'N': 13, 'O': 14, 'P': 15, 'Q': 16, 'R': 17, 'S': 18, 'T': 19,
  'U': 20, 'V': 21, 'W': 22, 'X': 23, 'Y': 24, 'Z': 25
};

const CF_MONTHS_LIST = ['A', 'B', 'C', 'D', 'E', 'H', 'L', 'M', 'P', 'R', 'S', 'T'];
const CF_MONTHS_MAP: Record<string, number> = { A: 1, B: 2, C: 3, D: 4, E: 5, H: 6, L: 7, M: 8, P: 9, R: 10, S: 11, T: 12 };
const OMO_MAP: Record<string, string> = { L: '0', M: '1', N: '2', P: '3', Q: '4', R: 5 as unknown as string, S: '6', T: '7', U: '8', V: '9' };
OMO_MAP['R'] = '5';

export function normIt(s: string): string {
  return String(s || '')
    .trim()
    .toUpperCase()
    .replace(/[ÀÁÂÃÄ]/g, 'A')
    .replace(/[ÈÉÊË]/g, 'E')
    .replace(/[ÌÍÎÏ]/g, 'I')
    .replace(/[ÒÓÔÕÖ]/g, 'O')
    .replace(/[ÙÚÛÜ]/g, 'U')
    .replace(/['’]/g, '');
}

function cfLetters(str: string, isName: boolean): string {
  const s = normIt(str).replace(/[^A-Z]/g, '');
  const cons = s.replace(/[AEIOU]/g, '');
  const vows = s.replace(/[^AEIOU]/g, '');
  if (isName && cons.length >= 4) {
    return cons[0] + cons[2] + cons[3];
  }
  return (cons + vows + 'XXX').slice(0, 3);
}

export function cfCheckDigit(cf15: string): string {
  let sum = 0;
  for (let i = 0; i < 15; i++) {
    const ch = cf15[i];
    sum += (i % 2 === 0) ? (CF_ODD[ch] ?? 0) : (CF_EVEN[ch] ?? 0);
  }
  return String.fromCharCode(65 + (sum % 26));
}

export function computeCF(
  cognome: string,
  nome: string,
  sex: 'M' | 'F' | '',
  birthDateIsoOrIt: string,
  belfioreCode: string
): string | null {
  if (!cognome || !nome || !sex || !birthDateIsoOrIt || !belfioreCode || belfioreCode.length !== 4) {
    return null;
  }
  const dt = parseDateFlexible(birthDateIsoOrIt);
  if (!dt) return null;
  const yy = String(dt.yyyy).slice(-2).padStart(2, '0');
  const mmChar = CF_MONTHS_LIST[dt.mm - 1];
  const ddNum = dt.dd + (sex === 'F' ? 40 : 0);
  const ddStr = String(ddNum).padStart(2, '0');
  const base = cfLetters(cognome, false) + cfLetters(nome, true) + yy + mmChar + ddStr + belfioreCode.toUpperCase();
  if (base.length !== 15) return null;
  return base + cfCheckDigit(base);
}

/** Company name without the "(P.IVA)" mark that lists use to tell a business row from the private one. */
export function cleanCompanyName(name: string): string {
  return name.replace(/\s*\(\s*P\.?\s*IVA\.?\s*\)/gi, ' ').replace(/\s+/g, ' ').trim() || name.trim();
}

/** True when the name contains a company form (SRL, SNC, SOC. AGRICOLA...): its tax code is not the owner's. */
export function hasCompanyForm(name?: string | null): boolean {
  const n = ` ${normIt(name || '').replace(/\./g, '').replace(/[^A-Z0-9]+/g, ' ')} `;
  return / (S ?R ?L ?S?|S ?P ?A|S ?N ?C|S ?A ?S|S S|SS|SAPA|SCARL|SCRL|SOC|SOCIETA|COOP|COOPERATIVA|ASSOCIAZIONE|CONSORZIO) /.test(n);
}

/**
 * Surname and first name of the owner, read in a business name such as "BAR SPORT DI ROSSI MARIO": the words that give
 * the first six letters of the tax code. Null when none or more than one reading fits.
 */
export function ownerFromBusinessName(name: string, cf: string): { cognome: string; nome: string } | null {
  if (!cf || !validateCF(cf).ok) return null;
  const letters = cf.trim().toUpperCase().slice(0, 6);
  const words = cleanCompanyName(name).toUpperCase().split(' ').filter((w) => /[A-ZÀ-Ü]/.test(w));
  const found = new Map<string, { cognome: string; nome: string; words: number }>();
  for (let i = 0; i < words.length; i++) for (let j = i + 1; j < words.length; j++) for (let k = j + 1; k <= words.length; k++) {
    const [a, b] = [words.slice(i, j).join(' '), words.slice(j, k).join(' ')];
    for (const [cognome, nome] of [[a, b], [b, a]]) {
      if (cfLetters(cognome, false) + cfLetters(nome, true) === letters) found.set(`${cognome}|${nome}`, { cognome, nome, words: k - i });
    }
  }
  const all = [...found.values()];
  const whole = all.filter((x) => x.words === words.length);
  const pick = whole.length ? whole : all;
  return pick.length === 1 ? { cognome: pick[0].cognome, nome: pick[0].nome } : null;
}

/** Province nate dopo altre: chi è nato prima ha sui documenti la sigla di allora (Monza, oggi MB, era MI). */
const EARLIER_PROVINCES: Record<string, string[]> = {
  PN: ['UD'], IS: ['CB'], OR: ['CA', 'NU'], BI: ['VC'], KR: ['CZ'], VV: ['CZ'], LC: ['CO', 'BG'], LO: ['MI'], PO: ['FI'], RN: ['FC', 'PU'], VB: ['NO'],
  MB: ['MI'], FM: ['AP'], BT: ['BA', 'FG'], SU: ['CA', 'NU', 'OR'], SS: ['NU'], NU: ['SS', 'OR']
};

/** Vera se `prov` è la provincia di nascita di oggi o quella di allora: le sigle di ieri non si giudicano. */
export function birthProvinceOk(prov: string, today: string[]): boolean {
  const p = prov.trim().toUpperCase();
  return !p || isPastProvince(p) || today.some((t) => t === p || EARLIER_PROVINCES[t]?.includes(p));
}

/** Stesso luogo anche se scritto in breve o con la provincia: "Reggio Emilia" e "Reggio nell'Emilia", "Roma (RM)" e "Roma". */
function samePlace(a: string, b: string): boolean {
  const words = (s: string) => normIt(s.replace(/['’]/g, ' ')).split(/[^A-Z0-9]+/).filter(Boolean);
  const [x, y] = [words(a), words(b)];
  return x.every((w) => y.includes(w)) || y.every((w) => x.includes(w));
}

/** Dato della scheda che non torna con il codice fiscale. */
export type CfMismatch = 'cognome' | 'nome' | 'sesso' | 'nascita' | 'luogoNascita';

/**
 * Dati della persona che non corrispondono a un codice fiscale valido; quelli vuoti non si confrontano. Quale dei due
 * sia giusto lo sa solo chi ha il documento in mano: si segnala, non si blocca.
 */
export function cfMismatches(
  cf: string | null | undefined,
  p: {
    cognome?: string | null;
    nome?: string | null;
    sesso?: string | null;
    birthDate?: string | null;
    birthPlace?: string | null;
    birthProv?: string | null;
  },
  belfioreLookup?: (belf: string) => { nome: string; prov: string } | null
): CfMismatch[] {
  const r = validateCF(cf);
  if (!r.ok || r.empty || !r.cf) return [];
  const out: CfMismatch[] = [];
  const has = (v?: string | null) => /[A-Z]/.test(normIt(v || ''));
  if (has(p.cognome) && cfLetters(p.cognome!, false) !== r.cf.slice(0, 3)) out.push('cognome');
  if (has(p.nome) && cfLetters(p.nome!, true) !== r.cf.slice(3, 6)) out.push('nome');
  if ((p.sesso === 'M' || p.sesso === 'F') && p.sesso !== r.sex) out.push('sesso');
  const b = parseDateFlexible(p.birthDate);
  // Nel codice ci sono solo le ultime due cifre dell'anno
  if (b && (b.dd !== r.dd || b.mm !== r.mm || b.yyyy % 100 !== r.yyyy! % 100)) out.push('nascita');
  if (belfioreLookup && r.belf && (has(p.birthPlace) || has(p.birthProv))) {
    const found = belfioreLookup(r.belf);
    if (found) {
      const provNorm = String(p.birthProv || '').trim().toUpperCase();
      // Chi è nato all'estero può avere scritta la città: il codice fiscale dice solo lo Stato
      const abroad = found.prov === 'EE' && provNorm === 'EE';
      const placeMismatch = !abroad && has(p.birthPlace) && !samePlace(p.birthPlace!, found.nome);
      const provMismatch = !placeMismatch && !birthProvinceOk(provNorm, [found.prov.toUpperCase()]);
      if (placeMismatch || provMismatch) out.push('luogoNascita');
    }
  }
  return out;
}

export function validateCF(v?: string | null): CfResult {
  const cf = String(v || '').trim().toUpperCase().replace(/\s+/g, '');
  if (!cf) return { empty: true, ok: true };
  if (!/^[A-Z]{6}[0-9LMNPQRSTUV]{2}[ABCDEHLMPRST][0-9LMNPQRSTUV]{2}[A-Z][0-9LMNPQRSTUV]{3}[A-Z]$/.test(cf)) {
    return { empty: false, ok: false, reason: 'format' };
  }
  if (cf[15] !== cfCheckDigit(cf.slice(0, 15))) {
    return { empty: false, ok: false, reason: 'checkdigit' };
  }
  const dec = (c: string) => OMO_MAP[c] || c;
  const yy = parseInt(dec(cf[6]) + dec(cf[7]), 10);
  const mm = CF_MONTHS_MAP[cf[8]];
  let dd = parseInt(dec(cf[9]) + dec(cf[10]), 10);
  const sex: 'M' | 'F' = dd > 40 ? 'F' : 'M';
  if (dd > 40) dd -= 40;
  if (dd < 1 || dd > 31) return { empty: false, ok: false, reason: 'date' };
  // Il codice fiscale ha solo due cifre dell'anno: chi nel 2000 sarebbe minorenne è nato nel 1900
  const yyyy = new Date(2018 + yy, mm - 1, dd) > new Date() ? 1900 + yy : 2000 + yy;
  const dt = new Date(yyyy, mm - 1, dd);
  // Controllo data reale di calendario (29/02 ammesso negli anni bisestili per le due cifre dell'anno)
  const validCalendarDate = dt.getFullYear() === yyyy && dt.getMonth() === mm - 1 && dt.getDate() === dd;
  const leapEdge = mm === 2 && dd === 29 && yy % 4 === 0;
  if (!validCalendarDate && !leapEdge) return { empty: false, ok: false, reason: 'date' };
  return { empty: false, ok: true, cf, dd, mm, yyyy, sex, belf: cf.slice(11, 15) };
}

export function validatePIVA(v?: string | null): { empty: boolean; ok: boolean } {
  const p = String(v || '').replace(/\s+/g, '');
  if (!p) return { empty: true, ok: true };
  if (!/^\d{11}$/.test(p) || p === '00000000000') return { empty: false, ok: false };
  let s = 0;
  for (let i = 0; i < 10; i++) {
    const d = parseInt(p[i], 10);
    if (i % 2 === 0) s += d;
    else {
      const x = d * 2;
      s += x > 9 ? x - 9 : x;
    }
  }
  const check = (10 - (s % 10)) % 10;
  return { empty: false, ok: check === parseInt(p[10], 10) };
}

/** Calcola il carattere di controllo CIN italiano (standard ABI) sui 22 caratteri di ABI+CAB+CC. */
export function computeItalianCin(bban22: string): string {
  let sum = 0;
  for (let i = 0; i < bban22.length; i++) {
    const ch = bban22[i];
    // Posizioni dispari 1-based (i % 2 === 0) usano la tabella dispari (uguale a quella del codice fiscale)
    sum += (i % 2 === 0) ? (CF_ODD[ch] ?? 0) : (CF_EVEN[ch] ?? 0);
  }
  return String.fromCharCode(65 + (sum % 26));
}

export function validateIBAN(v?: string | null): {
  empty: boolean;
  ok: boolean;
  normalized?: string;
  reason?: 'format' | 'abi_cab' | 'cin' | 'mod97';
  abi?: string;
  cab?: string;
} {
  const ib = String(v || '').trim().toUpperCase().replace(/\s+/g, '');
  if (!ib) return { empty: true, ok: true };
  if (ib.startsWith('IT')) {
    if (!/^IT\d{2}[A-Z]\d{10}[A-Z0-9]{12}$/.test(ib)) return { empty: false, ok: false, reason: 'format' };
    const abi = ib.slice(5, 10);
    const cab = ib.slice(10, 15);
    if (abi === '00000' || cab === '00000') return { empty: false, ok: false, reason: 'abi_cab', abi, cab };
    if (ib[4] !== computeItalianCin(ib.slice(5))) return { empty: false, ok: false, reason: 'cin', abi, cab };
  } else if (!/^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(ib)) {
    return { empty: false, ok: false, reason: 'format' };
  }
  const rearr = ib.slice(4) + ib.slice(0, 4);
  let rem = 0;
  for (let i = 0; i < rearr.length; i++) {
    const code = rearr.charCodeAt(i);
    if (code >= 48 && code <= 57) rem = (rem * 10 + (code - 48)) % 97;
    else rem = (rem * 100 + (code - 55)) % 97;
  }
  if (rem !== 1) return { empty: false, ok: false, reason: 'mod97' };
  return {
    empty: false,
    ok: true,
    normalized: ib,
    ...(ib.startsWith('IT') ? { abi: ib.slice(5, 10), cab: ib.slice(10, 15) } : {})
  };
}

/** IT + 3 cifre (diverso da 000) + E + 8 cifre, con eventuale carattere di controllo; quelli di Areti (Roma, 002) hanno 7 cifre e una lettera. */
export function validatePOD(v?: string | null): boolean {
  const s = String(v || '').trim().toUpperCase().replace(/\s+/g, '');
  if (!s) return true;
  if (s.startsWith('IT000E')) return false;
  return /^IT(?:\d{3}E\d{8}[A-Z0-9]?|002E\d{7}[A-Z])$/.test(s);
}

/** Validazione POD con riconoscimento del codice e del nome del distributore ARERA. */
export function validatePODInfo(v?: string | null): { empty: boolean; ok: boolean; distributorCode?: string; distributorName?: string | null } {
  const s = String(v || '').trim().toUpperCase().replace(/\s+/g, '');
  if (!s) return { empty: true, ok: true };
  if (!validatePOD(s)) return { empty: false, ok: false };
  const distributorCode = s.slice(2, 5);
  return { empty: false, ok: true, distributorCode, distributorName: distributorFromPod(s) };
}

export function validatePDR(v?: string | null): boolean {
  const s = String(v || '').trim().replace(/\s+/g, '');
  if (!s) return true;
  if (!/^\d{14}$/.test(s)) return false;
  if (/^0{4}/.test(s) || /^0+$/.test(s)) return false;
  return true;
}

/** Codice REMI gas (standard Snam / ARERA: 8 caratteri alfanumerici, non tutti zeri). */
export function validateRemi(v?: string | null): boolean {
  const s = String(v || '').trim().toUpperCase().replace(/\s+/g, '');
  if (!s) return true;
  return /^[A-Z0-9]{8}$/.test(s) && !/^0+$/.test(s);
}

/** Valore numerico strettamente positivo (vuoto ammesso). */
export function validatePositiveNumber(v?: unknown): boolean {
  const s = String(v ?? '').trim().replace(',', '.');
  if (!s) return true;
  const n = Number(s);
  return Number.isFinite(n) && n > 0;
}

/** Numero REA (es. MN-123456 o MI 1234567): sigla provincia italiana + da 1 a 7 cifre. */
export function validateREA(v?: string | null): boolean {
  const s = String(v || '').trim().toUpperCase();
  if (!s) return true;
  const m = /^([A-Z]{2})[-\s]?(\d{1,7})$/.exec(s);
  if (!m) return false;
  return validateProv(m[1]) && m[1] !== 'EE' && Number(m[2]) > 0;
}

/** Numero documento d'identità coerente con la tipologia (CI / CIE, Patente, Passaporto). */
export function validateDocNumber(docType?: string | null, value?: string | null): boolean {
  const s = String(value || '').trim().toUpperCase().replace(/\s+/g, '');
  if (!s) return true;
  if (s.length < 5 || s.length > 15 || !/^[A-Z0-9/-]+$/.test(s)) return false;
  const t = String(docType || '').trim().toUpperCase();
  if (t === 'CI') {
    return /^[A-Z]{2}\d{5}[A-Z]{2}$/.test(s) || /^[A-Z]{2}\d{6,7}$/.test(s) || /^[A-Z0-9]{7,9}$/.test(s);
  }
  if (t === 'PATENTE') {
    return /^[A-Z0-9]{8,10}$/.test(s);
  }
  if (t === 'PASSAPORTO') {
    return /^[A-Z0-9]{6,10}$/.test(s);
  }
  return true;
}

/** Domini email consumer notoriamente NON PEC. */
const NON_PEC_DOMAINS = new Set([
  'gmail.com', 'googlemail.com', 'yahoo.it', 'yahoo.com', 'hotmail.it', 'hotmail.com',
  'outlook.it', 'outlook.com', 'live.it', 'live.com', 'libero.it', 'virgilio.it',
  'tiscali.it', 'icloud.com', 'me.com', 'tin.it', 'alice.it', 'fastwebnet.it',
  'tim.it', 'windtre.it', 'vodafone.it', 'msn.com', 'proton.me', 'protonmail.com'
]);

/** Verifica indirizzo PEC: email sintatticamente valida ed esclusione domini consumer non-PEC. */
export function validatePEC(v?: string | null): boolean {
  const s = String(v || '').trim().toLowerCase();
  if (!s) return true;
  if (!validateEmail(s)) return false;
  const domain = s.split('@')[1] || '';
  return !NON_PEC_DOMAINS.has(domain);
}

/** Oggi secondo l'orologio del PC, come `local-day.ts` (questo file non importa altri file): `toISOString` dopo mezzanotte darebbe ieri. */
function todayIso(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** Stato di una data rispetto a vincoli (formato, non futura, non scaduta, data minima). */
export function validateDateStatus(
  value?: string | null,
  opts: { today?: string; notFuture?: boolean; notExpired?: boolean; minDate?: string | null } = {}
): { empty: boolean; ok: boolean; reason?: 'format' | 'future' | 'expired' | 'before_min'; iso?: string } {
  const raw = String(value || '').trim();
  if (!raw) return { empty: true, ok: true };
  const parsed = parseDateFlexible(raw);
  if (!parsed || parsed.yyyy < 1900) return { empty: false, ok: false, reason: 'format' };
  const today = opts.today || todayIso();
  if (opts.minDate) {
    const min = parseDateFlexible(opts.minDate);
    if (min && parsed.iso < min.iso) return { empty: false, ok: false, reason: 'before_min', iso: parsed.iso };
  }
  if (opts.notFuture && parsed.iso > today) return { empty: false, ok: false, reason: 'future', iso: parsed.iso };
  if (opts.notExpired && parsed.iso < today) return { empty: false, ok: false, reason: 'expired', iso: parsed.iso };
  return { empty: false, ok: true, iso: parsed.iso };
}

/** Verifica validità temporale della visura camerale (massimo 6 mesi). */
export function validateVisuraFreshness(
  visuraDate?: string | null,
  today?: string
): { empty: boolean; ok: boolean; reason?: 'format' | 'future' | 'stale' } {
  const raw = String(visuraDate || '').trim();
  if (!raw) return { empty: true, ok: true };
  const parsed = parseDateFlexible(raw);
  if (!parsed || parsed.yyyy < 1900) return { empty: false, ok: false, reason: 'format' };
  const ref = parseDateFlexible(today || todayIso());
  if (!ref) return { empty: false, ok: true };
  if (parsed.iso > ref.iso) return { empty: false, ok: false, reason: 'future' };
  const refDate = new Date(ref.yyyy, ref.mm - 1, ref.dd);
  const visDate = new Date(parsed.yyyy, parsed.mm - 1, parsed.dd);
  const diffMonths = (refDate.getTime() - visDate.getTime()) / (1000 * 60 * 60 * 24 * 30.4375);
  if (diffMonths > 6.1) return { empty: false, ok: false, reason: 'stale' };
  return { empty: false, ok: true };
}

/** Cittadinanze italiane / UE / SEE / microstati che non richiedono permesso di soggiorno. */
const EU_EEA_CITIZENSHIPS = new Set([
  'IT', 'ITA', 'ITALIA', 'ITALIANA', 'ITALIANO', 'UE', 'EU', 'COMUNITARIA', 'COMUNITARIO',
  'AT', 'AUSTRIA', 'AUSTRIACA', 'AUSTRIACO', 'BE', 'BELGIO', 'BELGA', 'BG', 'BULGARIA', 'BULGARA', 'BULGARO',
  'CY', 'CIPRO', 'CIPRIOTA', 'HR', 'CROAZIA', 'CROATA', 'CROATO', 'DK', 'DANIMARCA', 'DANESE',
  'EE', 'ESTONIA', 'ESTONE', 'FI', 'FINLANDIA', 'FINLANDESE', 'FR', 'FRANCIA', 'FRANCESE',
  'DE', 'GERMANIA', 'TEDESCA', 'TEDESCO', 'GR', 'GRECIA', 'GRECA', 'GRECO', 'IE', 'IRLANDA', 'IRLANDESE',
  'LV', 'LETTONIA', 'LETTONE', 'LT', 'LITUANIA', 'LITUANA', 'LITUANO', 'LU', 'LUSSEMBURGO', 'LUSSEMBURGHESE',
  'MT', 'MALTA', 'MALTESE', 'NL', 'PAESI BASSI', 'OLANDA', 'OLANDESE', 'PL', 'POLONIA', 'POLACCA', 'POLACCO',
  'PT', 'PORTOGALLO', 'PORTOGHESE', 'CZ', 'REPUBBLICA CECA', 'CECA', 'CECO', 'RO', 'ROMANIA', 'RUMENA', 'RUMENO', 'ROMENA', 'ROMENO',
  'SK', 'SLOVACCHIA', 'SLOVACCA', 'SLOVACCO', 'SI', 'SLOVENIA', 'SLOVENA', 'SLOVENO',
  'ES', 'SPAGNA', 'SPAGNOLA', 'SPAGNOLO', 'SE', 'SVEZIA', 'SVEDESE', 'HU', 'UNGHERIA', 'UNGHERESE',
  'IS', 'ISLANDA', 'ISLANDESE', 'LI', 'LIECHTENSTEIN', 'NO', 'NORVEGIA', 'NORVEGESE',
  'CH', 'SVIZZERA', 'SVIZZERO', 'SM', 'SAN MARINO', 'SAMMARINESE', 'VA', 'VATICANO'
]);

/** True solo se la cittadinanza è esplicitamente compilata ed extra-UE/SEE. */
export function isExtraEuCitizenship(cittadinanza?: string | null): boolean {
  const s = normIt(cittadinanza || '').replace(/\s+/g, ' ').trim();
  if (!s) return false;
  return !EU_EEA_CITIZENSHIPS.has(s);
}

/** Codice destinatario della fattura elettronica: 7 caratteri, 6 per gli uffici della pubblica amministrazione. */
export function validateSDI(v?: string | null): boolean {
  const s = String(v || '').trim().toUpperCase().replace(/\s+/g, '');
  if (!s) return true;
  return /^[A-Z0-9]{6,7}$/.test(s);
}

/** Codice ATECO con i punti: "471110" diventa "47.11.10". Ciò che non è fatto di sole cifre resta com'è. */
export function formatATECO(v: string): string {
  const s = v.trim().replace(/\s+/g, '');
  return /^\d{4,6}$/.test(s) ? s.replace(/^(\d{2})(\d{2})(\d{0,2})$/, (_all, a: string, b: string, c: string) => [a, b, c].filter(Boolean).join('.')) : s;
}

export function validateATECO(v?: string | null): boolean {
  const s = String(v || '').trim();
  if (!s) return true;
  if (!/^\d{2}(\.\d{2}(\.\d{1,2})?)?$/.test(s)) return false;
  return !s.startsWith('00');
}

/** Prefissi CAP ufficiali (prime 2 cifre) per tutte le 107 province italiane. */
export const PROV_CAP_PREFIXES: Record<string, readonly string[]> = {
  RM: ['00'], VT: ['01'], RI: ['02'], FR: ['03'], LT: ['04'], TR: ['05'], PG: ['06'],
  SS: ['07', '08'], NU: ['08', '09'], CA: ['09'], OR: ['09'], SU: ['09'],
  TO: ['10'], AO: ['11'], CN: ['12', '18'], VC: ['13'], BI: ['13'], AT: ['14'], AL: ['15'],
  GE: ['16'], SV: ['17'], IM: ['18'], SP: ['19'],
  MI: ['20'], MB: ['20'], VA: ['21'], CO: ['22'], SO: ['23'], LC: ['23'], BG: ['24'],
  BS: ['25'], CR: ['26'], LO: ['26'], PV: ['27'], NO: ['28'], VB: ['28'], PC: ['29'],
  VE: ['30'], TV: ['31'], BL: ['32'], UD: ['33'], PN: ['33'], TS: ['34'], GO: ['34'],
  PD: ['35'], VI: ['36'], VR: ['37'], TN: ['38'], BZ: ['39'],
  BO: ['40'], MO: ['41'], RE: ['42'], PR: ['43'], FE: ['44'], RO: ['45'], MN: ['46'],
  FC: ['47'], RN: ['47', '61'], RA: ['48'],
  FI: ['50'], PT: ['51'], AR: ['52'], SI: ['53'], MS: ['54'], LU: ['55'], PI: ['56'],
  LI: ['57'], GR: ['58'], PO: ['59'],
  AN: ['60'], PU: ['61'], MC: ['62'], AP: ['63'], FM: ['63'], TE: ['64'], PE: ['65'],
  CH: ['66'], AQ: ['67'],
  BA: ['70'], FG: ['71'], BR: ['72'], LE: ['73'], TA: ['74'], MT: ['75'], BT: ['76'],
  NA: ['80'], CE: ['81'], BN: ['82'], AV: ['83'], SA: ['84'], PZ: ['85'], CB: ['86'],
  IS: ['86'], CS: ['87'], CZ: ['88'], KR: ['88'], RC: ['89'], VV: ['89'],
  PA: ['90'], TP: ['91'], AG: ['92'], CL: ['93'], EN: ['94'], CT: ['95'], SR: ['96'],
  RG: ['97'], ME: ['98']
};

export function validateCAP(v?: string | null): boolean {
  const s = String(v || '').trim();
  if (!s) return true;
  if (!/^\d{5}$/.test(s)) return false;
  const n = Number(s);
  return n >= 10 && n <= 98168;
}

/** Verifica CAP coerente con la sigla provincia italiana (esente per EE e province soppresse). */
export function validateCAPForProv(cap?: string | null, prov?: string | null): boolean {
  const c = String(cap || '').trim();
  if (!c) return true;
  const p = String(prov || '').trim().toUpperCase();
  if (p === 'EE') return true;
  if (!validateCAP(c)) return false;
  if (!p || isPastProvince(p)) return true;
  const prefixes = PROV_CAP_PREFIXES[p];
  if (!prefixes) return true;
  return prefixes.includes(c.slice(0, 2));
}

/** Sigle delle province italiane, "EE" per l'estero. */
const PROVINCES = new Set(('AG AL AN AO AP AQ AR AT AV BA BG BI BL BN BO BR BS BT BZ CA CB CE CH CL CN CO CR CS CT CZ EN FC FE FG FI FM FR GE GO GR IM IS KR LC LE LI LO LT LU '
  + 'MB MC ME MI MN MO MS MT NA NO NU OR PA PC PD PE PG PI PN PO PR PT PU PV PZ RA RC RE RG RI RM RN RO SA SI SO SP SR SS SU SV TA TE TN TO TP TR TS TV UD VA VB VC VE VI VR VT VV EE').split(' '));
/** Sigle di ieri, ancora nei documenti e nei luoghi di nascita, e quelle delle province sarde che cambiano con le riforme. */
const OTHER_PROVINCES = new Set('FO PS FU PL ZA CI MD OG OT VS GA'.split(' '));
/** Vera se la sigla è di una provincia di ieri o sarda in riforma: non si può confrontare con l'elenco dei comuni. */
export const isPastProvince = (v: string): boolean => OTHER_PROVINCES.has(v);

export function validateProv(v?: string | null): boolean {
  const s = String(v || '').trim().toUpperCase();
  if (!s) return true;
  return PROVINCES.has(s) || OTHER_PROVINCES.has(s);
}

export function validateEmail(v?: string | null): boolean {
  const s = String(v || '').trim();
  if (!s) return true;
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(s);
}

/** Un numero, o più numeri interi separati da "/", ";" o "," ("333 1234567 / 02 1234567"). */
export function validatePhone(v?: string | null): boolean {
  const s = String(v || '').trim();
  if (!s) return true;
  const parts = s.split(/[/;,]/).map((p) => p.trim()).filter(Boolean);
  if (parts.length > 1 && parts.every((p) => p.replace(/\D/g, '').length >= 6)) return parts.every(validatePhone);
  if (!/^[+\d][\d\s\-/().]{5,20}$/.test(s)) return false;
  const digits = s.replace(/\D/g, '');
  return digits.length >= 6 && digits.length <= 15;
}

/** Indirizzo web scritto per intero, http o https: si può aprire. Vuoto, o con solo «https://», no. */
export function isWebAddress(v?: string | null): boolean {
  const s = String(v || '').trim();
  if (!/^https?:\/\/[^/\s]/i.test(s)) return false;
  try { return Boolean(new URL(s).hostname); } catch { return false; }
}

export function validateGasProfile(v?: string | null): boolean {
  const s = String(v || '').trim().toUpperCase();
  if (!s) return true;
  return /^(C[1-5]|T[1-2])[A-F][1-3]$/.test(s);
}

export function parseDateFlexible(s?: string | null): { dd: number; mm: number; yyyy: number; iso: string } | null {
  const raw = String(s || '').trim();
  if (!raw) return null;
  let dd = 0, mm = 0, yyyy = 0;
  let m = raw.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (m) {
    yyyy = parseInt(m[1], 10); mm = parseInt(m[2], 10); dd = parseInt(m[3], 10);
  } else {
    m = raw.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/);
    if (!m) return null;
    dd = parseInt(m[1], 10); mm = parseInt(m[2], 10); yyyy = parseInt(m[3], 10);
  }
  const dt = new Date(yyyy, mm - 1, dd);
  if (dt.getFullYear() !== yyyy || dt.getMonth() !== mm - 1 || dt.getDate() !== dd) return null;
  const iso = `${yyyy}-${String(mm).padStart(2, '0')}-${String(dd).padStart(2, '0')}`;
  return { dd, mm, yyyy, iso };
}

export function calcAgeYears(birthDate?: string | null, refDate = new Date()): number | null {
  const p = parseDateFlexible(birthDate);
  if (!p) return null;
  let age = refDate.getFullYear() - p.yyyy;
  const mDiff = (refDate.getMonth() + 1) - p.mm;
  if (mDiff < 0 || (mDiff === 0 && refDate.getDate() < p.dd)) age--;
  return age;
}

export function monthsDiffFromToday(dateStr?: string | null, refDate = new Date()): number | null {
  const p = parseDateFlexible(dateStr);
  if (!p) return null;
  const dt = new Date(p.yyyy, p.mm - 1, p.dd);
  const diffMs = refDate.getTime() - dt.getTime();
  return diffMs / (1000 * 60 * 60 * 24 * 30.4375);
}

export function addMonthsIso(startDateIso: string, months: number): string | null {
  const p = parseDateFlexible(startDateIso);
  if (!p || !months || months <= 0) return null;
  // Utility contracts usually end on the last day of the (start + months - 1) month when starting day 1
  // Il giorno che nel mese di arrivo non esiste (31 gennaio + 1 mese) diventa l'ultimo del mese, senza passare al successivo
  const lastDay = new Date(p.yyyy, p.mm + months, 0).getDate();
  const dt = new Date(p.yyyy, p.mm - 1 + months, Math.min(p.dd, lastDay));
  if (p.dd === 1) {
    dt.setDate(dt.getDate() - 1);
  }
  const y = dt.getFullYear();
  const m = String(dt.getMonth() + 1).padStart(2, '0');
  const d = String(dt.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

interface PdfValidationIssue {
  field: string;
  label: string;
  message: string;
}

interface PdfValidationResult {
  validFields: Record<string, boolean>;
  invalidFields: Record<string, boolean>;
  issues: PdfValidationIssue[];
}

export function computePdfValidationState(
  mode: 'privati' | 'condomini' | 'business',
  values: Record<string, string>
): PdfValidationResult {
  const validFields: Record<string, boolean> = {};
  const invalidFields: Record<string, boolean> = {};
  const issues: PdfValidationIssue[] = [];

  const check = (field: string, label: string, ok: boolean, message: string) => {
    const val = (values[field] || '').trim();
    if (!val) return;
    if (ok) {
      validFields[field] = true;
    } else {
      invalidFields[field] = true;
      issues.push({ field, label, message });
    }
  };

  const capOk = (cap: string | undefined, prov: string | undefined) => (prov || '').trim().toUpperCase() === 'EE' || validateCAPForProv(cap, prov);
  const today = todayIso();
  if (mode === 'privati') {
    check('codice_fiscale', 'Codice Fiscale', validateCF(values.codice_fiscale).ok, 'Codice Fiscale formalmente non valido');
    check('cc_intestatario_cf', 'CF Intestatario C/C', validateCF(values.cc_intestatario_cf).ok, 'CF Intestatario C/C non valido');
    check('cc_secondo_cf', 'CF 2° Intestatario', validateCF(values.cc_secondo_cf).ok, 'CF 2° Intestatario non valido');
    check('delegato_cf', 'CF Delegato', validateCF(values.delegato_cf).ok, 'CF Delegato non valido');
    check('iban', 'IBAN', validateIBAN(values.iban).ok, 'IBAN non valido (controlla CIN e cifre)');
    check('email', 'Email', validateEmail(values.email), 'Email non valida');
    check('cellulare', 'Cellulare', validatePhone(values.cellulare), 'Numero di cellulare non valido');
    check('telefono_fisso', 'Telefono Fisso', validatePhone(values.telefono_fisso), 'Numero di telefono non valido');
    check('residenza_cap', 'CAP Residenza', capOk(values.residenza_cap, values.residenza_prov), 'CAP non valido o non coerente con la provincia');
    check('residenza_prov', 'Prov. Residenza', validateProv(values.residenza_prov), 'Provincia inesistente: usa la sigla, es. MN');
    check('prov_nascita', 'Prov. Nascita', validateProv(values.prov_nascita), 'Provincia inesistente: usa la sigla, es. MN');
    check('fornitura_cap', 'CAP Fornitura', capOk(values.fornitura_cap, values.fornitura_prov), 'CAP non valido o non coerente con la provincia');
    check('fornitura_prov', 'Prov. Fornitura', validateProv(values.fornitura_prov), 'Provincia inesistente: usa la sigla, es. MN');
    check('doc_rilascio', 'Data rilascio documento', validateDateStatus(values.doc_rilascio, { today, notFuture: true }).ok, 'Data di rilascio non valida o futura');
    check('doc_scadenza', 'Data scadenza documento', validateDateStatus(values.doc_scadenza, { today, notExpired: true, minDate: values.doc_rilascio }).ok, 'Documento scaduto o scadenza prima del rilascio');
  } else if (mode === 'condomini') {
    check('cf_azienda', 'CF Condominio', (values.cf_azienda || '').trim().length === 11 ? validatePIVA(values.cf_azienda).ok : validateCF(values.cf_azienda).ok, 'Codice Fiscale Condominio non valido');
    check('studio_amm_piva', 'P.IVA/CF Studio Amministratore', (values.studio_amm_piva || '').trim().length === 11 ? validatePIVA(values.studio_amm_piva).ok : validateCF(values.studio_amm_piva).ok, 'P.IVA/CF Studio non valido');
    check('cc_intestatario_cf', 'CF/P.IVA Intestatario C/C', (values.cc_intestatario_cf || '').trim().length === 11 ? validatePIVA(values.cc_intestatario_cf).ok : validateCF(values.cc_intestatario_cf).ok, 'CF/P.IVA Intestatario C/C non valido');
    check('codice_sdi', 'Codice SDI', validateSDI(values.codice_sdi), 'SDI: 7 caratteri tra lettere e cifre, 6 per la pubblica amministrazione');
    check('pec_aziendale', 'PEC Condominio / Studio', validatePEC(values.pec_aziendale), 'PEC non valida o dominio email ordinario');
    check('email_amm', 'Email Amministrazione', validateEmail(values.email_amm), 'Email non valida');
    check('tel_aziendale', 'Telefono Studio', validatePhone(values.tel_aziendale), 'Telefono non valido');
    check('rapp_cf', 'CF Amministratore', validateCF(values.rapp_cf).ok, 'CF Amministratore non valido');
    check('rapp_cellulare', 'Cellulare Amministratore', validatePhone(values.rapp_cellulare), 'Cellulare non valido');
    check('rapp_prov_nascita', 'Prov. Nascita Amm.', validateProv(values.rapp_prov_nascita), 'Provincia inesistente: usa la sigla, es. MN');
    check('rapp_res_cap', 'CAP Residenza Amm.', capOk(values.rapp_res_cap, values.rapp_res_prov), 'CAP non valido o non coerente con la provincia');
    check('rapp_res_prov', 'Prov. Residenza Amm.', validateProv(values.rapp_res_prov), 'Provincia inesistente: usa la sigla, es. MN');
    check('sede_legale_cap', 'CAP Condominio', capOk(values.sede_legale_cap, values.sede_legale_prov), 'CAP non valido o non coerente con la provincia');
    check('sede_legale_prov', 'Prov. Condominio', validateProv(values.sede_legale_prov), 'Provincia inesistente: usa la sigla, es. MN');
    check('sede_forn_cap', 'CAP Fornitura', capOk(values.sede_forn_cap, values.sede_forn_prov), 'CAP non valido o non coerente con la provincia');
    check('sede_forn_prov', 'Prov. Fornitura', validateProv(values.sede_forn_prov), 'Provincia inesistente: usa la sigla, es. MN');
    check('iban_aziendale', 'IBAN Condominio', validateIBAN(values.iban_aziendale).ok, 'IBAN non valido (controlla CIN e cifre)');
    check('rapp_doc_rilascio', 'Data rilascio doc. amm.', validateDateStatus(values.rapp_doc_rilascio, { today, notFuture: true }).ok, 'Data di rilascio non valida o futura');
    check('rapp_doc_scadenza', 'Data scadenza doc. amm.', validateDateStatus(values.rapp_doc_scadenza, { today, notExpired: true, minDate: values.rapp_doc_rilascio }).ok, 'Documento scaduto o scadenza prima del rilascio');
  } else {
    check('partita_iva', 'Partita IVA', validatePIVA(values.partita_iva).ok, 'Partita IVA non valida (11 cifre)');
    check('cf_azienda', 'CF Azienda', (values.cf_azienda || '').trim().length === 11 ? validatePIVA(values.cf_azienda).ok : validateCF(values.cf_azienda).ok, 'Codice Fiscale Azienda non valido');
    check('cc_intestatario_cf', 'CF/P.IVA Intestatario C/C', (values.cc_intestatario_cf || '').trim().length === 11 ? validatePIVA(values.cc_intestatario_cf).ok : validateCF(values.cc_intestatario_cf).ok, 'CF/P.IVA Intestatario C/C non valido');
    check('codice_ateco', 'Codice ATECO', validateATECO(values.codice_ateco), 'Formato ATECO atteso es. 47.11 o 47.11.10');
    check('codice_sdi', 'Codice SDI', validateSDI(values.codice_sdi), 'SDI: 7 caratteri tra lettere e cifre, 6 per la pubblica amministrazione');
    check('rea_number', 'Numero REA', validateREA(values.rea_number), 'Formato REA atteso es. MN-123456');
    check('pec_aziendale', 'PEC Aziendale', validatePEC(values.pec_aziendale), 'PEC non valida o dominio email ordinario');
    check('email_amm', 'Email Amministrazione', validateEmail(values.email_amm), 'Email non valida');
    check('tel_aziendale', 'Telefono Aziendale', validatePhone(values.tel_aziendale), 'Telefono non valido');
    check('rapp_cf', 'CF Legale Rapp.', validateCF(values.rapp_cf).ok, 'CF Legale Rappresentante non valido');
    check('rapp_cellulare', 'Cellulare Leg. Rapp.', validatePhone(values.rapp_cellulare), 'Cellulare non valido');
    check('rapp_prov_nascita', 'Prov. Nascita Rapp.', validateProv(values.rapp_prov_nascita), 'Provincia inesistente: usa la sigla, es. MN');
    check('rapp_res_cap', 'CAP Residenza Rapp.', capOk(values.rapp_res_cap, values.rapp_res_prov), 'CAP non valido o non coerente con la provincia');
    check('rapp_res_prov', 'Prov. Residenza Rapp.', validateProv(values.rapp_res_prov), 'Provincia inesistente: usa la sigla, es. MN');
    check('sede_legale_cap', 'CAP Sede Legale', capOk(values.sede_legale_cap, values.sede_legale_prov), 'CAP non valido o non coerente con la provincia');
    check('sede_legale_prov', 'Prov. Sede Legale', validateProv(values.sede_legale_prov), 'Provincia inesistente: usa la sigla, es. MN');
    check('sede_forn_cap', 'CAP Sede Fornitura', capOk(values.sede_forn_cap, values.sede_forn_prov), 'CAP non valido o non coerente con la provincia');
    check('sede_forn_prov', 'Prov. Sede Fornitura', validateProv(values.sede_forn_prov), 'Provincia inesistente: usa la sigla, es. MN');
    check('iban_aziendale', 'IBAN Aziendale', validateIBAN(values.iban_aziendale).ok, 'IBAN non valido (controlla CIN e cifre)');
    check('rapp_doc_rilascio', 'Data rilascio doc. rapp.', validateDateStatus(values.rapp_doc_rilascio, { today, notFuture: true }).ok, 'Data di rilascio non valida o futura');
    check('rapp_doc_scadenza', 'Data scadenza doc. rapp.', validateDateStatus(values.rapp_doc_scadenza, { today, notExpired: true, minDate: values.rapp_doc_rilascio }).ok, 'Documento scaduto o scadenza prima del rilascio');
  }

  check('cc_intestatario_cap', 'CAP Intestatario C/C', capOk(values.cc_intestatario_cap, values.cc_intestatario_prov), 'CAP non valido o non coerente con la provincia');
  check('cc_intestatario_prov', 'Prov. Intestatario C/C', validateProv(values.cc_intestatario_prov), 'Provincia inesistente: usa la sigla, es. MN');
  check('fatt_cap', 'CAP Fatturazione', capOk(values.fatt_cap, values.fatt_prov), 'CAP non valido o non coerente con la provincia');
  check('fatt_prov', 'Prov. Fatturazione', validateProv(values.fatt_prov), 'Provincia inesistente: usa la sigla, es. MN');
  check('luce_pod', 'Codice POD', validatePOD(values.luce_pod), 'POD non valido: formato IT + 3 cifre + E + 8 cifre (es. IT001E12345678); per Areti (Roma) IT002E + 7 cifre + una lettera.');
  check('gas_pdr', 'Codice PDR', validatePDR(values.gas_pdr), 'PDR non valido (attese 14 cifre, prefisso diverso da 0000)');
  check('gas_remi', 'Codice REMI', validateRemi(values.gas_remi), 'Codice REMI non valido (8 caratteri alfanumerici)');
  check('gas_profilo_prelievo', 'Profilo Prelievo Gas', validateGasProfile(values.gas_profilo_prelievo), 'Profilo prelievo 4 caratteri es. C3E1');

  return { validFields, invalidFields, issues };
}
