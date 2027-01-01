/**
 * Testi dell'interfaccia: tutti in italiano, scritti con `tr` anche nelle costanti dei moduli e fuori dai componenti.
 * Questo file non usa il browser: lo leggono anche le prove.
 */

/** Formato di date e numeri. */
export const locale = 'it-IT';

/**
 * Riempie i segnaposto {{nome}}. Un valore vuoto (`undefined` o `null`) sparisce;
 * un segnaposto senza voce in `vars` resta scritto, per riempirlo dopo.
 */
export function tr(text: string, vars: Record<string, unknown> = {}): string {
  // Un testo mancante (nome o stato non ancora arrivato) diventa vuoto, senza errori
  return String(text ?? '').replace(/\{\{(.+?)\}\}/g, (hole: string, name: string) => {
    const key = name.trim();
    return Object.hasOwn(vars, key) ? String(vars[key] ?? '') : hole;
  });
}
