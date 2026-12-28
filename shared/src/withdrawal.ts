/**
 * Ripensamento: entro quando il cliente può recedere da un contratto fatto fuori dai locali del venditore o a distanza.
 * Codice del consumo art. 52: 14 giorni dalla conclusione del contratto, 30 se la visita a casa non l'ha chiesta il cliente;
 * in ufficio o negozio il diritto non c'è. La richiesta di esecuzione anticipata non lo toglie.
 */
import type { ContactType } from './contract-values.js';
import { localDay } from './local-day.js';

/** Valori della scheda cliente («Come è stato contattato»), gli stessi delle caselle della Scheda raccolta dati. */
const FROM_CLIENT: Record<string, ContactType> = { PORTA_A_PORTA: 'VISITA_NON_RICHIESTA', CONTATTO_CLIENTE: 'VISITA_RICHIESTA' };

/** Tipo di contatto proposto per una pratica; con «Appuntamento» non si sa chi ha chiesto la visita: resta da confermare. */
export const contactTypeFromClient = (mode: unknown): ContactType | null => FROM_CLIENT[String(mode ?? '')] ?? null;

/** Il contrario, per i moduli che hanno le caselle della scheda; null se nessuna corrisponde (ufficio, a distanza). */
export const clientContactMode = (type: unknown): string | null => Object.keys(FROM_CLIENT).find((k) => FROM_CLIENT[k] === type) ?? null;

export interface WithdrawalPeriod {
  /** Ultimo giorno utile, AAAA-MM-GG */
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
  return { lastDay: localDay(days, new Date(Number(d[1]), Number(d[2]) - 1, Number(d[3]))), days, toConfirm: !known };
}
