/** Come si scrivono i campi dell'app: lo sceglie Impostazioni → Azienda, lo applica server/src/db/text-case.ts. */
export const TEXT_CASES = ['MAIUSCOLO', 'MINUSCOLO', 'NATURALE'] as const;
export type TextCase = (typeof TEXT_CASES)[number];
