// Tipo prezzo della pratica: gli unici valori salvati (e cercati dai filtri) sono questi cinque.
export type PriceType = 'FIX' | 'VAR' | 'MISTA' | 'TUTELA' | 'STG';

const WORDS: Record<string, PriceType> = {
  fix: 'FIX', fisso: 'FIX', fissa: 'FIX', fixed: 'FIX',
  var: 'VAR', variabile: 'VAR', variable: 'VAR', indicizzato: 'VAR', indicizzata: 'VAR',
  mista: 'MISTA', misto: 'MISTA', hybrid: 'MISTA', ibrido: 'MISTA', ibrida: 'MISTA', mixed: 'MISTA',
  tutela: 'TUTELA', stg: 'STG'
};
/** Parole che non cambiano il significato: "prezzo fisso", "fisso e variabile". */
const FILLERS = new Set(['prezzo', 'a', 'e', 'maggior']);

/** Tipo prezzo scritto in un file o da un altro programma; fisso e variabile insieme valgono MISTA. null se una parola non si riconosce. */
export function toPriceType(v: string): PriceType | null {
  const words = v.toLowerCase().replace(/tutele graduali/g, 'stg').split(/[^\p{L}\d]+/u).filter((w) => w && !FILLERS.has(w));
  if (!words.length || words.some((w) => !Object.hasOwn(WORDS, w))) return null;
  const types = new Set(words.map((w) => WORDS[w]));
  if (types.size === 1) return [...types][0];
  return types.has('TUTELA') || types.has('STG') ? null : 'MISTA';
}
