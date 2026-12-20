/** Stato di un'offerta (CTE) dalla data di scadenza o dallo stato scritto nel file. */
export function computeOfferStatus(expiryDateIso: string | null, rawStatus?: string): string {
  if (expiryDateIso) {
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const exp = new Date(`${expiryDateIso}T00:00:00`);
    if (!isNaN(exp.getTime())) {
      const diffDays = Math.ceil((exp.getTime() - today.getTime()) / 86400000);
      if (diffDays < 0) return 'SCADUTA';
      if (diffDays <= 30) return 'IN_SCADENZA';
      return 'VALIDA';
    }
  }
  const s = (rawStatus || '').toUpperCase();
  if (s.includes('SCADUT')) return 'SCADUTA';
  if (s.includes('SCADENZA')) return 'IN_SCADENZA';
  if (s.includes('VALID')) return 'VALIDA';
  return 'ND';
}
