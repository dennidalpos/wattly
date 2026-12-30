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
  const line = street + (extra ? ` (${extra})` : '');
  // Senza comune, ciò che segue una virgola nella via (anche un nome) non deve sembrare il comune: la mappa lo manderebbe fuori
  const parts = [(a.comune || '').trim() ? line : line.replace(/,(?=\s)/g, ''), city + (prov ? ` (${prov.toUpperCase()})` : '')].filter((s) => s.trim());
  return parts.join(', ');
}

const sameTown = (a: string | null, b: string | null) => (a || '').trim().toUpperCase() === (b || '').trim().toUpperCase();

/**
 * Indirizzo di fornitura effettivo, sempre preso in blocco da una sola parte (mai via di uno e CAP dell'altro):
 * quello dell'utenza se ha la via, o se è in un comune diverso dalla residenza/sede; altrimenti, per un'utenza
 * "uguale all'indirizzo principale", la residenza/sede del cliente.
 */
export function supplyAddressParts(
  sp: AddressParts & { sameAsMain: number | boolean | null },
  main: AddressParts
): AddressParts {
  const elsewhere = Boolean((sp.comune || '').trim()) && !sameTown(sp.comune, main.comune);
  return !sp.sameAsMain || (sp.via || '').trim() || elsewhere ? sp : main;
}

/** Stesso indirizzo: via, civico e comune uguali senza badare a maiuscole e spazi. */
export function sameAddress(a: AddressParts, b: AddressParts): boolean {
  const n = (v: string | null) => (v || '').toUpperCase().replace(/[^A-Z0-9À-Ú]+/g, '');
  return n(a.via) === n(b.via) && n(a.civico) === n(b.civico) && n(a.comune) === n(b.comune);
}

/** Colonne SQL da selezionare con alias `sp` (supply_points) e `cl` (clients) per usare supplyAddressFromRow. */
export const SUPPLY_ADDRESS_COLUMNS = `sp.indirizzo_uguale_principale as spSameAsMain,
  sp.via as spVia, sp.civico as spCivico, sp.scala_interno as spScala, sp.cap as spCap, sp.comune as spComune, sp.provincia as spProv,
  cl.residenza_via as clVia, cl.residenza_civ as clCiv, cl.residenza_cap as clCap, cl.residenza_comune as clComune, cl.residenza_prov as clProv`;

export function supplyAddressFromRow(r: Record<string, unknown>): string {
  return r.spSameAsMain == null && r.spVia == null && r.spComune == null ? '' : formatAddress(supplyPartsFromRow(r));
}

const rowAddresses = (r: Record<string, unknown>) => {
  const s = (k: string) => (r[k] == null ? null : String(r[k]));
  return {
    own: { sameAsMain: Number(r.spSameAsMain), via: s('spVia'), civico: s('spCivico'), scalaInterno: s('spScala'), cap: s('spCap'), comune: s('spComune'), provincia: s('spProv') },
    main: { via: s('clVia'), civico: s('clCiv'), cap: s('clCap'), comune: s('clComune'), provincia: s('clProv') }
  };
};

export function supplyPartsFromRow(r: Record<string, unknown>): AddressParts {
  const { own, main } = rowAddresses(r);
  return supplyAddressParts(own, main);
}

/** Da dove viene l'indirizzo se l'utenza non ne ha uno suo: residenza di un privato, sede degli altri; null se è dell'utenza. */
export function inheritedAddressFrom(r: Record<string, unknown>, clientType: unknown): 'residenza' | 'sede' | null {
  const { own, main } = rowAddresses(r);
  if (supplyAddressParts(own, main) !== main) return null;
  return clientType === 'PRIVATE' ? 'residenza' : 'sede';
}

/** Espressione SQL testuale (per LIKE) dell'indirizzo di fornitura; alias `sp` e `cl`. */
export const SUPPLY_ADDRESS_SQL = `(CASE
  WHEN COALESCE(sp.via,'') <> '' OR sp.indirizzo_uguale_principale = 0
    OR (COALESCE(sp.comune,'') <> '' AND UPPER(TRIM(sp.comune)) <> UPPER(TRIM(COALESCE(cl.residenza_comune,'')))) THEN
    COALESCE(sp.via,'') || ' ' || COALESCE(sp.civico,'') || ' ' || COALESCE(sp.cap,'') || ' ' || COALESCE(sp.comune,'') || ' ' || COALESCE(sp.provincia,'')
  WHEN sp.indirizzo_uguale_principale = 1 THEN
    COALESCE(cl.residenza_via,'') || ' ' || COALESCE(cl.residenza_civ,'') || ' ' || COALESCE(cl.residenza_cap,'') || ' ' || COALESCE(cl.residenza_comune,'') || ' ' || COALESCE(cl.residenza_prov,'')
  ELSE '' END)`;
