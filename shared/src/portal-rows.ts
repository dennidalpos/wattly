/**
 * Come si leggono lo stato e il tipo di una riga del portale: una regola sola per elenchi, conteggi, provvigioni e importazioni.
 * Nelle query del server le stesse funzioni si chiamano portal_group() e portal_is_pay() (server/src/db/connection.ts).
 */
export type PortalGroup = 'ko' | 'pagato' | 'fatturare' | 'lavorazione';

/** «Non pagato», «non ancora pagato», «mai pagato», «impagato»: contengono «pagato» ma dicono il contrario. */
const UNPAID_RE = /\bimpagat[a-z]*|\b(?:non|mai)(?:\s+|-|_)(?:[a-zà-ù'’]+\s+){0,2}pagat[a-z]*/g;

/** Uno stato senza le parole che dicono che il pagamento manca, e se c'erano. */
export function withoutUnpaid(state: string): { unpaid: boolean; rest: string } {
  const text = state.toLowerCase();
  const rest = text.replace(UNPAID_RE, ' ').trim();
  return { unpaid: rest !== text.trim(), rest };
}

/** Gruppo dello stato scritto dal portale; null se la riga non ha uno stato. */
export function portalGroup(state: string | null | undefined): PortalGroup | null {
  if (state == null) return null;
  const { rest } = withoutUnpaid(state);
  if (rest.startsWith('ko')) return 'ko';
  if (rest.includes('pagat')) return 'pagato';
  return rest.includes('fattur') ? 'fatturare' : 'lavorazione';
}

/** Riga di sola domiciliazione (Pay o RID), a parole intere: «Ibrido» non lo è. */
export const isPayRow = (type: string | null | undefined): boolean => /(?:^|[^a-z0-9])(?:pay|rid)(?:[^a-z0-9]|$)/i.test(type || '');
