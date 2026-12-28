/** Numeri, link e testi per contattare un cliente. Si apre il programma dell'utente: Wattly non invia nulla. */
import { CLIENT_TO_COMPLETE } from './missing-data.js';

type Row = Record<string, any>;
export type Channel = 'whatsapp' | 'telegram' | 'mail';

/** Almeno 6 cifre, senza contare il prefisso internazionale: prima di una barra è un numero intero, non il solo prefisso. */
const isWhole = (s: string): boolean => s.trim().replace(/^(?:\+|00)\d{2}/, '').replace(/\D/g, '').length >= 6;
/** Cellulare ancora a metà, come "333/123": i cellulari italiani hanno almeno 9 cifre, i fissi possono essere più corti. */
const isPartMobile = (s: string): boolean => /^3\d{5,7}$/.test(s.trim().replace(/^(?:\+|00)39/, '').replace(/\D/g, ''));
/**
 * Uno o più numeri scritti nello stesso campo ("333 1234567 / 02 1234567"); in "333/1234567" la barra fa parte del numero.
 * Anche in "333/123/4567", se le barre sono senza spazi. In "0376 123456/7" la barra indica un secondo numero: resta il primo.
 */
export const phoneNumbers = (value?: string | null): string[] => (value || '').split(/[;,]/).flatMap((part) => {
  const out: string[] = [];
  for (const s of part.split('/')) {
    const last = out[out.length - 1];
    if (last !== undefined && (!isWhole(last) || (isPartMobile(last) && !isWhole(s) && /\d$/.test(last) && /^\d/.test(s)))) out[out.length - 1] += `/${s}`;
    else out.push(s);
  }
  return out;
}).map((s) => s.trim()).filter(Boolean);
const digits = (phone: string): string => phone.replace(/[^\d+]/g, '');
export const isPhone = (phone: string): boolean => digits(phone).length >= 6;
export const telHref = (phone: string): string => `tel:${digits(phone)}`;
/** Numero da chiamare: il cellulare, senza quello il fisso o il telefono aziendale. WhatsApp e Telegram usano solo il cellulare. */
export const callNumber = (phone?: string | null, landline?: string | null): string | null => [phone, landline].find((v) => phoneNumbers(v).some(isPhone)) || null;

/**
 * Primo cellulare del campo in formato internazionale senza "+", o null. Senza prefisso si intende italiano: solo i numeri
 * che iniziano per 3 sono cellulari. Con un prefisso estero non si può distinguere e si accetta.
 */
export function mobileNumber(value?: string | null): string | null {
  for (const raw of phoneNumbers(value)) {
    let n = digits(raw).replace(/^00/, '+');
    if (!n.startsWith('+')) n = /^393\d{8,9}$/.test(n) && n.length >= 12 ? `+${n}` : `+39${n}`;
    if (/^\+393\d{8,9}$/.test(n) || /^\+(?!39)[1-9]\d{7,14}$/.test(n)) return n.slice(1);
  }
  return null;
}

const EMAIL_RE = /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/;
/** Primo indirizzo email valido del campo, o null. */
export const mailAddress = (value?: string | null): string | null => (value || '').split(/[\s,;]+/).find((v) => EMAIL_RE.test(v)) || null;

/** Link che apre il canale con il testo già scritto; null se manca il recapito. */
export function channelHref(channel: Channel, to: { phone?: string | null; email?: string | null }, text: string, subject = ''): string | null {
  if (channel === 'mail') {
    const mail = mailAddress(to.email);
    // Le righe a capo nelle email si scrivono CRLF (RFC 6068)
    const q = [subject && `subject=${encodeURIComponent(subject)}`, text && `body=${encodeURIComponent(text.replace(/\r?\n/g, '\r\n'))}`].filter(Boolean).join('&');
    return mail && `mailto:${encodeURIComponent(mail).replace('%40', '@')}${q ? `?${q}` : ''}`;
  }
  const n = mobileNumber(to.phone);
  if (!n) return null;
  const q = text ? `?text=${encodeURIComponent(text)}` : '';
  return channel === 'whatsapp' ? `https://wa.me/${n}${q}` : `https://t.me/+${n}${q}`;
}

export type MessageKind = 'proposta' | 'scadenza' | 'documenti' | 'libero';

/** Di chi si contatta, per l'avviso sul consenso. Il consenso arriva come 0/1 o vero/falso. */
export interface ConsentHolder { clientType?: string | null; consensoMarketing?: unknown }

/** Come è stato dato il consenso marketing. */
export const CONSENT_ORIGINS = ['FIRMATO_SU_MODULO', 'RICHIESTA_SITO', 'VOCE_REGISTRATA', 'ALTRO'] as const;

/**
 * Codice del consumo art. 51 comma 8-bis: niente proposte di luce e gas per telefono o messaggio al consumatore senza richiesta
 * o consenso. Avviso, non blocco: telefonata, e WhatsApp o Telegram con la proposta o il memo scadenza. Consumatore è il privato.
 */
export function needsConsentWarning(client: ConsentHolder, channel: Channel | 'call', kind?: MessageKind): boolean {
  if (client.clientType !== 'PRIVATE' || client.consensoMarketing) return false;
  return channel === 'call' || (channel !== 'mail' && (kind === 'proposta' || kind === 'scadenza'));
}

const itDate = (iso: string) => iso.split('-').reverse().join('/');
const capital = (s: string) => s.toLowerCase().replace(/(^|[\s'-])(\p{L})/gu, (_, a: string, b: string) => a + b.toUpperCase());

/** Pratica di cui parlare: la prima fornitura attiva o scaduta che finisce, altrimenti l'ultima firmata. */
export function contractToMention(contracts: Row[]): Row | null {
  const running = contracts.filter((c) => ['ATTIVO', 'SCADUTO'].includes(c.status) && c.expiryDate).sort((a, b) => String(a.expiryDate).localeCompare(String(b.expiryDate)));
  return running[0] || [...contracts].sort((a, b) => String(b.signDate || '').localeCompare(String(a.signDate || '')))[0] || null;
}

/** Documenti da chiedere al cliente: quelli che non sono né negli allegati né già scritti nella scheda. */
export function documentsToAsk(client: Row, media: Row[], supplyPoints: Row[], today: string): string[] {
  const has = (...cat: string[]) => media.some((m) => cat.includes(m.category));
  const priv = client.clientType === 'PRIVATE';
  const expiry = String((priv ? client.docScadenza : client.rappDocScadenza || client.docScadenza) || '');
  const bills = supplyPoints.length ? [...new Set(supplyPoints.map((s) => s.commodity))] : [''];
  return [
    (!has('CI_FRONTE_RETRO', 'PATENTE', 'PASSAPORTO') || (expiry && expiry < today)) && (priv ? 'documento d\'identità valido (fronte e retro)' : 'documento d\'identità valido del legale rappresentante (fronte e retro)'),
    !client.codiceFiscale && priv && !has('TESSERA_SANITARIA') && 'tessera sanitaria o codice fiscale',
    !priv && !has('VISURA_CAMERALE') && 'visura camerale aggiornata',
    bills.includes('LUCE') && !has('BOLLETTA_LUCE') && 'ultima bolletta della luce (tutte le pagine)',
    bills.includes('GAS') && !has('BOLLETTA_GAS') && 'ultima bolletta del gas (tutte le pagine)',
    bills.includes('') && !has('BOLLETTA_LUCE', 'BOLLETTA_GAS') && 'ultima bolletta di luce o gas (tutte le pagine)',
    client.modalitaPagamento !== 'BOLLETTINO' && !client.iban && 'IBAN per l\'addebito in conto'
  ].filter((x): x is string => Boolean(x));
}

/** Testo pronto da rileggere e modificare. Sempre in italiano, anche con l'interfaccia in inglese: lo legge il cliente. */
export function clientMessage(kind: MessageKind, d: { client: Row; contracts: Row[]; supplyPoints: Row[]; media: Row[]; agent?: string; org?: string; today: string }): { subject: string; text: string } {
  const { client } = d;
  const raw = client.clientType === 'PRIVATE' && client.nome ? `${client.nome} ${client.cognome || ''}` : (client.clientType !== 'PRIVATE' && String(client.ragioneSociale || '').trim()) || client.displayName;
  const name = !raw || raw === CLIENT_TO_COMPLETE ? '' : client.clientType === 'PRIVATE' ? capital(String(raw).trim()) : String(raw).trim();
  const hello = name ? `Buongiorno ${name},` : 'Buongiorno,';
  const sign = [d.agent, d.org].filter(Boolean).join('\n');
  const letter = (...body: string[]) => [hello, ...body, 'Resto a disposizione per qualsiasi domanda.', sign].filter(Boolean).join('\n\n');
  const c = contractToMention(d.contracts);
  const supply = c?.commodity === 'LUCE' ? 'luce' : c?.commodity === 'GAS' ? 'gas' : 'luce e gas';
  switch (kind) {
    case 'proposta':
      return { subject: 'Proposta per la fornitura di luce e gas', text: letter('come d\'accordo le invio la proposta per la sua fornitura. Trova le condizioni economiche nei documenti allegati.', 'Se le va bene, mi risponda qui e prepariamo insieme il contratto.') };
    case 'scadenza': {
      const when = c?.expiryDate ? (c.expiryDate < d.today ? `sono scadute il ${itDate(c.expiryDate)}` : `scadono il ${itDate(c.expiryDate)}`) : 'sono in scadenza';
      return { subject: 'Scadenza delle condizioni della sua fornitura', text: letter(`le ricordo che le condizioni della sua fornitura ${supply}${c?.supplierName ? ` con ${c.supplierName}` : ''} ${when}.`, 'Quando possiamo sentirci per confrontare le offerte disponibili?') };
    }
    case 'documenti': {
      const docs = documentsToAsk(client, d.media, d.supplyPoints, d.today);
      return { subject: 'Documenti per la sua pratica', text: letter(`per completare la sua pratica mi servono:\n${(docs.length ? docs : ['']).map((x) => `- ${x}`).join('\n')}`, 'Può rispondere a questo messaggio allegando foto leggibili o PDF.') };
    }
    default:
      return { subject: '', text: [hello, '', sign].join('\n\n') };
  }
}
