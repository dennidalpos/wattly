/**
 * Ripensamento: entro quando il cliente può recedere da un contratto fatto fuori dai locali del venditore o a distanza.
 * Codice del consumo art. 52: 14 giorni dalla conclusione del contratto, 30 se la visita a casa non l'ha chiesta il cliente;
 * in ufficio o negozio il diritto non c'è. La richiesta di esecuzione anticipata non lo toglie.
 * Se l'ultimo giorno è sabato, domenica o festivo, il termine finisce il giorno lavorativo successivo: Regolamento (CEE, Euratom)
 * 1182/71, art. 3, par. 4, che il considerando 41 della direttiva 2011/83/UE applica ai termini di quella direttiva. Contano solo i
 * festivi nazionali: il santo patrono del comune no.
 */
import type { ContactType } from './contract-values.js';
import { localDay } from './local-day.js';

/** Valori della scheda cliente («Come è stato contattato»), gli stessi delle caselle della Scheda raccolta dati. */
const FROM_CLIENT: Record<string, ContactType> = { PORTA_A_PORTA: 'VISITA_NON_RICHIESTA', CONTATTO_CLIENTE: 'VISITA_RICHIESTA' };

/** Tipo di contatto proposto per una pratica; con «Appuntamento» non si sa chi ha chiesto la visita: resta da confermare. */
export const contactTypeFromClient = (mode: unknown): ContactType | null => FROM_CLIENT[String(mode ?? '')] ?? null;

/** Il contrario, per i moduli che hanno le caselle della scheda; null se nessuna corrisponde (ufficio, a distanza). */
export const clientContactMode = (type: unknown): string | null => Object.keys(FROM_CLIENT).find((k) => FROM_CLIENT[k] === type) ?? null;

/** Festivi nazionali a data fissa (MM-GG); Pasqua e il lunedì dell'Angelo si calcolano, il 4 ottobre conta dal 2026. */
const HOLIDAYS = ['01-01', '01-06', '04-25', '05-01', '06-02', '08-15', '11-01', '12-08', '12-25', '12-26'];
/** San Francesco: legge 8 ottobre 2025, n. 151. */
const SAN_FRANCESCO_FROM = 2026;

/** Domenica di Pasqua (calendario gregoriano). */
function easter(y: number): Date {
  const a = y % 19, b = Math.floor(y / 100), c = y % 100;
  const h = (19 * a + b - Math.floor(b / 4) - Math.floor((b - Math.floor((b + 8) / 25) + 1) / 3) + 15) % 30;
  const l = (32 + 2 * (b % 4) + 2 * Math.floor(c / 4) - h - (c % 4)) % 7;
  const n = h + l - 7 * Math.floor((a + 11 * h + 22 * l) / 451) + 114;
  return new Date(y, Math.floor(n / 31) - 1, (n % 31) + 1);
}

/** Sabato, domenica o festivo nazionale. */
function isNonWorking(d: Date): boolean {
  if (d.getDay() === 0 || d.getDay() === 6) return true;
  const day = localDay(0, d).slice(5);
  return HOLIDAYS.includes(day) || (day === '10-04' && d.getFullYear() >= SAN_FRANCESCO_FROM) || day === localDay(1, easter(d.getFullYear())).slice(5);
}

export interface WithdrawalPeriod {
  /** Ultimo giorno utile, AAAA-MM-GG: mai un sabato, una domenica o un festivo nazionale */
  lastDay: string;
  days: 14 | 30;
  /** Manca il tipo di contatto: vale il termine più lungo, finché non si sa */
  toConfirm: boolean;
}

export interface WithdrawalInput { clientType?: string | null; contactType?: string | null; signDate?: string | null; status?: string | null; operationType?: string | null }

/**
 * Il diritto c'è, o ci sarà alla firma. Consumatore è il cliente privato: aziende (anche ditte individuali) e condomini hanno un tipo proprio,
 * mentre l'uso della fornitura («non residente», «pertinenza») non cambia chi firma. Esclusi l'ufficio, i KO e lo storico ricavato da una bolletta.
 */
export const canWithdraw = (c: WithdrawalInput): boolean => c.clientType === 'PRIVATE' && c.contactType !== 'UFFICIO' && c.status !== 'KO' && c.operationType !== 'STORICO_BOLLETTA';

/** null quando un termine non c'è: nessun diritto, bozza o data firma mancante. Il giorno della firma non si conta. */
export function withdrawalPeriod(c: WithdrawalInput): WithdrawalPeriod | null {
  if (!canWithdraw(c) || c.status === 'BOZZA') return null;
  const d = /^(\d{4})-(\d{2})-(\d{2})/.exec(c.signDate || '');
  if (!d) return null;
  const known = c.contactType === 'VISITA_RICHIESTA' || c.contactType === 'A_DISTANZA' || c.contactType === 'VISITA_NON_RICHIESTA';
  const days = known && c.contactType !== 'VISITA_NON_RICHIESTA' ? 14 : 30;
  const end = new Date(Number(d[1]), Number(d[2]) - 1, Number(d[3]) + days);
  while (isNonWorking(end)) end.setDate(end.getDate() + 1);
  return { lastDay: localDay(0, end), days, toConfirm: !known };
}
