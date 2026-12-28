/**
 * Come si leggono lo stato e il tipo di una riga del portale: una regola sola per elenchi, conteggi, provvigioni e importazioni.
 * Nelle query del server le stesse funzioni si chiamano portal_group() e portal_is_pay() (server/src/db/connection.ts).
 */
export type PortalGroup = 'ko' | 'storno' | 'pagato' | 'fatturare' | 'lavorazione';

/** «Non pagato», «non ancora pagato», «mai pagato», «impagato»: contengono «pagato» ma dicono il contrario. */
const UNPAID_RE = /\bimpagat[a-z]*|\b(?:non|mai)(?:\s+|-|_)(?:[a-zà-ù'’]+\s+){0,2}pagat[a-z]*/g;

/** Uno stato senza le parole che dicono che il pagamento manca, e se c'erano. */
export function withoutUnpaid(state: string): { unpaid: boolean; rest: string } {
  const text = state.toLowerCase();
  const rest = text.replace(UNPAID_RE, ' ').trim();
  return { unpaid: rest !== text.trim(), rest };
}

/** «Non stornato», «senza recesso», «non ancora annullato»: la parola c'è ma la cosa non è successa. */
const NEGATED_RE = /(?<![a-z])(?:non|mai|senza|nessun[oa]?)(?:\s+|-|_)(?:(?:ancora|più|è|e'|stato|stata|da|di|alcun[oa]?)(?:\s+|-|_))*(?:storn|restitu|ripensament|recess|annulla[tm]|cessat|disdett)[a-z]*/g;
/** «In attesa di ripensamento», «periodo di recesso»: il contratto è ancora nel tempo per ripensarci, non è saltato. */
const WAITING_RE = /(?<![a-z])(?:periodo|termin[ei]|attesa|scadenza|decorso|decorrenza|giorni)(?:\s+(?:di|del|dei|dello|per|il|al|fine|diritto|termin[ei]|periodo|scadenza|esercizio))*(?:\s+|\s*d['’])(?:ripensamento|recesso)/g;
/** Provvigione ripresa: non è più pagata e non è un semplice KO. */
const REVERSAL_RE = /(?<![a-z])(?:storn|restituzion|da(?:\s+|-|_)restituire)/;
const CANCELLED_RE = /(?<![a-z])(?:ripensament|recess|annulla[tm]|cessat|disdett)/;
/** Parole ordinarie di una pratica ancora in corso: uno stato senza nessuna di queste è da segnalare. */
const ONGOING_RE = /(?<![a-z])(?:lavorazion|lavorat|attes|inserit|inseriment|inviat|invio|valid|attiv|riattiv|sospes|precheck|pre-check|switch|firm|caricat|bozz|nuov|complet|approvat|accettat|verific|registrat|trasmess|quality)/;

/** Il periodo di ripensamento tolto dallo stato, e se c'era. */
export function withoutWaiting(state: string): { waiting: boolean; rest: string } {
  const text = state.toLowerCase();
  const rest = text.replace(WAITING_RE, ' ').trim();
  return { waiting: rest !== text.trim(), rest };
}

/** Gruppo dello stato scritto dal portale; null se la riga non ha uno stato. */
export function portalGroup(state: string | null | undefined): PortalGroup | null {
  if (state == null) return null;
  const { rest } = withoutUnpaid(state);
  const words = withoutWaiting(rest.replace(NEGATED_RE, ' ')).rest;
  // Prima del KO: «KO - stornato» dice anche che la provvigione è stata ripresa
  if (REVERSAL_RE.test(words)) return 'storno';
  if (rest.startsWith('ko') || CANCELLED_RE.test(words)) return 'ko';
  if (rest.includes('pagat')) return 'pagato';
  return rest.includes('fattur') ? 'fatturare' : 'lavorazione';
}

/** Falso per uno stato scritto in un modo che non si conosce: conta come in lavorazione, e lo si segnala. */
export function isKnownPortalState(state: string | null | undefined): boolean {
  if (!state?.trim() || portalGroup(state) !== 'lavorazione') return true;
  const { unpaid, rest } = withoutUnpaid(state);
  return unpaid || withoutWaiting(rest).waiting || ONGOING_RE.test(rest);
}

/** Riga di sola domiciliazione (Pay o RID), a parole intere: «Ibrido» non lo è. */
export const isPayRow = (type: string | null | undefined): boolean => /(?:^|[^a-z0-9])(?:pay|rid)(?:[^a-z0-9]|$)/i.test(type || '');
