import { parseDateFlexible } from '../../../shared/src/validators.js';

/* Nella Scheda raccolta dati ogni data è divisa in tre caselle: giorno, mese, anno. */

export function splitDateParts(dateStr?: string | null): { gg: string; mm: string; aaaa: string } {
  const p = parseDateFlexible(dateStr);
  if (!p) return { gg: '', mm: '', aaaa: '' };
  return {
    gg: String(p.dd).padStart(2, '0'),
    mm: String(p.mm).padStart(2, '0'),
    aaaa: String(p.yyyy)
  };
}

export function joinDateParts(gg?: string, mm?: string, aaaa?: string): string | null {
  const g = (gg || '').trim();
  const m = (mm || '').trim();
  const a = (aaaa || '').trim();
  if (!g || !m || a.length !== 4) return null;
  const parsed = parseDateFlexible(`${a}-${m.padStart(2, '0')}-${g.padStart(2, '0')}`);
  return parsed ? parsed.iso : null;
}
