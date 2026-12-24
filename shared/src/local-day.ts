/** Giorni di calendario AAAA-MM-GG secondo l'orologio del PC: `toISOString` darebbe il giorno di Londra, che in Italia dopo mezzanotte è ieri. */

const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/** Oggi, o `plusDays` giorni di calendario più in là (anche negativi): il cambio dell'ora legale non sposta il giorno. */
export const localDay = (plusDays = 0, from = new Date()): string => iso(new Date(from.getFullYear(), from.getMonth(), from.getDate() + plusDays));

/** Giorno locale di un istante salvato (`createdAt`…); una data senza ora resta com'è. */
export function localDayOf(stamp: string): string {
  const d = new Date(stamp);
  return stamp.length <= 10 || isNaN(d.getTime()) ? stamp.slice(0, 10) : iso(d);
}
