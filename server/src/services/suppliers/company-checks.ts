/** Partita IVA e recapiti di agenzie e fornitori: controllati solo se nuovi o cambiati. */
import { styled } from '../../db/text-case.js';
import { HttpError } from '../../middleware/auth.js';
import { validateEmail, validatePhone, validatePIVA } from '../../../../shared/src/validators.js';

type CompanyContacts = { partitaIva?: string | null; email?: string | null; pec?: string | null; telefono?: string | null };

const text = (v: unknown): string | null => String(v ?? '').trim() || null;

/** Campi presenti nella richiesta, in forma standard. */
export function companyContacts(b: Record<string, unknown>, previous: Record<string, unknown> | null): CompanyContacts {
  const out: CompanyContacts = {};
  const rules = [
    ['partitaIva', (v: string) => v.toUpperCase().replace(/\s+/g, '').replace(/^IT/, ''), (v: string) => validatePIVA(v).ok, 'Partita IVA non valida: servono 11 cifre con la cifra di controllo corretta.'],
    ['email', (v: string) => styled('EMAIL', v), validateEmail, 'Email non valida: scrivila per intero, es. nome@example.com.'],
    ['pec', (v: string) => styled('EMAIL', v), validateEmail, 'PEC non valida: scrivila per intero, es. nome@example.com.'],
    ['telefono', (v: string) => v, validatePhone, 'Telefono non valido: solo cifre, spazi e il + iniziale; più numeri si separano con una barra.']
  ] as const;
  for (const [k, normalize, ok, message] of rules) {
    if (b[k] === undefined) continue;
    const raw = text(b[k]);
    const v = raw && raw !== previous?.[k] ? normalize(raw) : raw;
    if (v && v !== previous?.[k] && !ok(v)) throw new HttpError(400, message, { field: k });
    out[k] = v;
  }
  return out;
}
