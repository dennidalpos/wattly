import { localDay } from '../../../../shared/src/local-day.js';

/** Stato di un'offerta (CTE) dalla data di scadenza o dallo stato scritto nel file. */
export function computeOfferStatus(expiryDateIso: string | null, rawStatus?: string): string {
  if (expiryDateIso) {
    if (!isNaN(Date.parse(`${expiryDateIso}T00:00:00`))) {
      if (expiryDateIso < localDay()) return 'SCADUTA';
      if (expiryDateIso <= localDay(30)) return 'IN_SCADENZA';
      return 'VALIDA';
    }
  }
  const s = (rawStatus || '').toUpperCase();
  if (s.includes('SCADUT')) return 'SCADUTA';
  if (s.includes('SCADENZA')) return 'IN_SCADENZA';
  if (s.includes('VALID')) return 'VALIDA';
  return 'ND';
}

/** Una CTE con la data di scadenza passata; il giorno della scadenza vale ancora. Le altre categorie non scadono. */
export const cteExpired = (category: string, expiryDateIso: string | null): boolean => category === 'CTE' && Boolean(expiryDateIso) && computeOfferStatus(expiryDateIso) === 'SCADUTA';
