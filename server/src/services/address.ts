export interface AddressParts {
  via: string | null;
  civico: string | null;
  scalaInterno?: string | null;
  cap: string | null;
  comune: string | null;
  provincia: string | null;
}

/** "Via Roma 1 (scala B), 46100 Mantova (MN)" — salta le parti vuote. */
export function formatAddress(a: AddressParts): string {
  const street = [a.via, a.civico].map((s) => (s || '').trim()).filter(Boolean).join(' ');
  const extra = (a.scalaInterno || '').trim();
  const city = [a.cap, a.comune].map((s) => (s || '').trim()).filter(Boolean).join(' ');
  const prov = (a.provincia || '').trim();
  const parts = [street + (extra ? ` (${extra})` : ''), city + (prov ? ` (${prov.toUpperCase()})` : '')].filter((s) => s.trim());
  return parts.join(', ');
}

/**
 * Indirizzo di fornitura effettivo: quello dell'utenza se compilato, altrimenti
 * (utenza "uguale all'indirizzo principale") la residenza/sede del cliente.
 */
export function supplyAddress(
  sp: AddressParts & { sameAsMain: number | boolean | null },
  main: AddressParts
): string {
  const own = formatAddress(sp);
  if (own) return own;
  return sp.sameAsMain ? formatAddress(main) : '';
}

/** Colonne SQL da selezionare con alias `sp` (supply_points) e `cl` (clients) per usare supplyAddressFromRow. */
export const SUPPLY_ADDRESS_COLUMNS = `sp.indirizzo_uguale_principale as spSameAsMain,
  sp.via as spVia, sp.civico as spCivico, sp.scala_interno as spScala, sp.cap as spCap, sp.comune as spComune, sp.provincia as spProv,
  cl.residenza_via as clVia, cl.residenza_civ as clCiv, cl.residenza_cap as clCap, cl.residenza_comune as clComune, cl.residenza_prov as clProv`;

export function supplyAddressFromRow(r: Record<string, unknown>): string {
  const s = (k: string) => (r[k] == null ? null : String(r[k]));
  if (r.spSameAsMain == null && r.spVia == null && r.spComune == null) return '';
  return supplyAddress(
    { sameAsMain: Number(r.spSameAsMain), via: s('spVia'), civico: s('spCivico'), scalaInterno: s('spScala'), cap: s('spCap'), comune: s('spComune'), provincia: s('spProv') },
    { via: s('clVia'), civico: s('clCiv'), cap: s('clCap'), comune: s('clComune'), provincia: s('clProv') }
  );
}

/** Espressione SQL testuale (per LIKE) dell'indirizzo di fornitura; alias `sp` e `cl`. */
export const SUPPLY_ADDRESS_SQL = `(CASE
  WHEN COALESCE(sp.via,'') <> '' OR COALESCE(sp.comune,'') <> '' THEN
    COALESCE(sp.via,'') || ' ' || COALESCE(sp.civico,'') || ' ' || COALESCE(sp.cap,'') || ' ' || COALESCE(sp.comune,'') || ' ' || COALESCE(sp.provincia,'')
  WHEN sp.indirizzo_uguale_principale = 1 THEN
    COALESCE(cl.residenza_via,'') || ' ' || COALESCE(cl.residenza_civ,'') || ' ' || COALESCE(cl.residenza_cap,'') || ' ' || COALESCE(cl.residenza_comune,'') || ' ' || COALESCE(cl.residenza_prov,'')
  ELSE '' END)`;
