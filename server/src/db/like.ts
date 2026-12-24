/** Condizione per un testo scritto dall'utente: con `likeContains` i segni % e _ valgono come sé stessi. */
export const LIKE_TEXT = "LIKE ? ESCAPE '\\'";

/** Parametro di `LIKE_TEXT`: il testo cercato in un punto qualsiasi. */
export const likeContains = (text: string): string => `%${text.replace(/[\\%_]/g, '\\$&')}%`;
