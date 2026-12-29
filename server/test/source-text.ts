// Testi scritti nei sorgenti, per le prove che li leggono senza eseguirli (traduzioni, collegamenti).
/** Segno al posto di una parte variabile `${…}` */
export const HOLE = '\u0000';

/** Legge la stringa che inizia in `src[i]` ('…', "…" o `…`); le parti `${…}` diventano HOLE. Restituisce testo e fine. */
export function readLiteral(src: string, i: number): { text: string; end: number } {
  const q = src[i];
  let text = '';
  let j = i + 1;
  while (j < src.length && src[j] !== q) {
    if (src[j] === '\\') { text += src[j + 1]; j += 2; continue; }
    if (q === '`' && src.startsWith('${', j)) {
      j += 2;
      for (let depth = 1; j < src.length && depth > 0;) {
        const c = src[j];
        if (c === "'" || c === '"' || c === '`') { j = readLiteral(src, j).end; continue; }
        if (c === '{') depth++;
        if (c === '}') depth--;
        j++;
      }
      text += HOLE;
      continue;
    }
    text += src[j++];
  }
  return { text, end: j + 1 };
}
