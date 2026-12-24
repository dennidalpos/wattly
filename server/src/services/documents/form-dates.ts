import { HttpError } from '../../middleware/auth.js';
import { parseDateFlexible } from '../../../../shared/src/validators.js';

/** Data scritta in un modulo come AAAA-MM-GG, null se vuota; se non è una data l'errore indica il campo. */
export function dayOrNull(v: unknown, field: string): string | null {
  const s = String(v ?? '').trim();
  if (!s) return null;
  const iso = parseDateFlexible(s)?.iso;
  if (!iso) throw new HttpError(400, `Data non valida: ${s}`, { field });
  return iso;
}
