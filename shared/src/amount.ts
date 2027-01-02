/** Numero con i decimali all'italiana o con il punto: "2.700", "2.700,5", "2700,5", "2700.5", "-45,50". null se non è un numero. */
export function toNumber(v: string): number | null {
  let s = v;
  if (/,\d{3}\.\d+$/.test(s)) s = s.replace(/,/g, '');
  else if (s.includes(',') || /^-?[1-9]\d{0,2}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, '').replace(',', '.');
  return /^-?\d+(\.\d+)?$/.test(s) ? Number(s) : null;
}

/** Importo al centesimo, anche con il simbolo dell'euro e negativo (storni). null se non si legge o se è un altro numero (telefono, codice). */
export function toAmount(v: string): number | null {
  const n = toNumber(v.replace(/\s|€|eur(o|\b)/gi, ''));
  return n === null || Math.abs(n) >= 1e9 ? null : Math.round(n * 100) / 100;
}
