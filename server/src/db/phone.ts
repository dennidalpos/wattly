/**
 * Ricerca per telefono sulle sole cifre: "0376123456" trova "0376 123456" e viceversa, con o senza +39.
 * Si aggiunge alla ricerca del testo com'è scritto, non la sostituisce.
 */
export const CLIENT_PHONE_COLUMNS = ['cellulare', 'telefono_fisso', 'tel_aziendale', 'rapp_cellulare'] as const;

/** Meno di 6 cifre (prefisso +39 escluso) si trovano solo come sono scritte: troverebbero troppi clienti. */
const MIN_DIGITS = 6;
const SEPARATORS = [' ', '.', '-', '/', '(', ')', '+'];
/** Parola che può essere un numero o un suo pezzo. */
const PHONE_WORD = /^[\d.\-/()+]+$/;

/** Cifre da cercare per un numero scritto dall'utente, anche con spazi; null se non è un numero abbastanza lungo. */
export function phoneDigits(text: string): string | null {
  if (!text.split(/\s+/).every((w) => PHONE_WORD.test(w))) return null;
  const digits = text.replace(/[\s.\-/()]/g, '').replace(/^(\+|00)39/, '').replace(/\D/g, '');
  return digits.length >= MIN_DIGITS ? digits : null;
}

/** Divide le parole cercate in numeri di telefono (parole vicine fatte di cifre) e resto. */
export function splitPhones(words: string[]): { phones: string[]; rest: string[] } {
  const phones: string[] = [];
  const rest: string[] = [];
  let run: string[] = [];
  const close = () => {
    const digits = run.length ? phoneDigits(run.join(' ')) : null;
    if (digits) phones.push(digits);
    else rest.push(...run);
    run = [];
  };
  for (const w of words) {
    if (PHONE_WORD.test(w)) run.push(w);
    else { close(); rest.push(w); }
  }
  close();
  return { phones, rest };
}

/** Condizione: le cifre (di `phoneDigits`) stanno in uno dei telefoni del cliente `alias`. */
export function phoneMatch(alias: string, digits: string): { sql: string; params: string[] } {
  const bare = (column: string) => SEPARATORS.reduce((sql, c) => `REPLACE(${sql},'${c}','')`, `COALESCE(${alias}.${column},'')`);
  return {
    sql: `(${CLIENT_PHONE_COLUMNS.map((c) => `${bare(c)} LIKE ?`).join(' OR ')})`,
    params: CLIENT_PHONE_COLUMNS.map(() => `%${digits}%`)
  };
}
