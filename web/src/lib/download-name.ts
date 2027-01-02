/** Nome del file indicato dal server (`Content-Disposition`), se c'è. `filename*` è codificato e porta gli accenti; `filename` è già il nome, anche con un «%». */
export function fileNameFrom(disposition: string): string | null {
  const full = disposition.match(/filename\*=UTF-8''([^;]+)/i);
  if (full) {
    try { return decodeURIComponent(full[1]); } catch { /* codifica sbagliata: resta il nome semplice */ }
  }
  return disposition.match(/filename="?([^";]+)"?/i)?.[1] ?? null;
}
