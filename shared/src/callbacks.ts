/** Esito di un contatto e richiami: le stesse regole per server e pagine. */

/** Codici salvati in `timeline_events.outcome`; i testi stanno nelle pagine. */
export const CONTACT_OUTCOMES = ['NON_RISPONDE', 'DA_RICHIAMARE', 'INTERESSATO', 'NON_INTERESSATO'] as const;
export type ContactOutcome = (typeof CONTACT_OUTCOMES)[number];
export const isContactOutcome = (v: unknown): v is ContactOutcome => (CONTACT_OUTCOMES as readonly unknown[]).includes(v);

/** Tipo in cronologia dei contatti registrati dopo una telefonata o un messaggio: una nota normale non è un contatto. */
export const CONTACT_EVENT = 'CONTATTO';

/**
 * Fornitura rimandata: il cliente ha un richiamo aperto dopo oggi. Dal giorno della sua scadenza non si rimanda più, qualunque sia il richiamo.
 * La stessa regola in SQL è `PUT_OFF` (server/src/services/clients/callbacks.ts).
 */
export const isPutOff = (expiryDate: string | null | undefined, callbackDate: string | null | undefined, today: string): boolean =>
  Boolean(expiryDate && callbackDate && callbackDate > today && expiryDate > today);
