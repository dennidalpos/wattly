/**
 * Partita IVA cercata nel VIES, l'archivio della Commissione europea. Si chiama solo quando l'utente preme "Verifica":
 * esce dal PC il solo numero. Nel VIES ci sono soltanto le partite IVA abilitate alle operazioni con altri Paesi UE:
 * una che non c'è può essere valida lo stesso.
 */
import { HttpError } from '../../middleware/auth.js';
import { validatePIVA } from '../../../../shared/src/validators.js';

const VIES = process.env.WATTLY_VIES_URL || 'https://ec.europa.eu/taxation_customs/vies/rest-api/check-vat-number';

export interface ViesResult { found: boolean; name: string | null; address: string | null }

/** Il VIES scrive "---" quando il Paese non pubblica il dato. */
const text = (v: unknown): string | null => {
  const s = typeof v === 'string' ? v.replace(/\s+/g, ' ').trim() : '';
  return s && !/^-+$/.test(s) ? s.slice(0, 300) : null;
};

export async function checkVies(raw: unknown): Promise<ViesResult> {
  const vatNumber = String(raw ?? '').toUpperCase().replace(/\s+/g, '').replace(/^IT/, '');
  if (!vatNumber || !validatePIVA(vatNumber).ok) throw new HttpError(400, 'Partita IVA non valida: servono 11 cifre con la cifra di controllo corretta.', { field: 'partitaIva' });
  // Il VIES spesso è occupato per un momento: un secondo tentativo, poi lo si dice
  let body = await ask(vatNumber);
  if (typeof body.valid !== 'boolean') {
    await new Promise((r) => setTimeout(r, 1500));
    body = await ask(vatNumber);
  }
  // Senza un sì o un no (servizio fermo, troppe richieste) non si dice che la partita IVA manca
  if (typeof body.valid !== 'boolean') throw new HttpError(502, 'Il VIES non risponde: riprova tra qualche minuto.');
  return { found: body.valid, name: text(body.name), address: text(body.address) };
}

async function ask(vatNumber: string): Promise<{ valid?: unknown; name?: unknown; address?: unknown }> {
  try {
    const res = await fetch(VIES, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'User-Agent': 'Wattly' },
      body: JSON.stringify({ countryCode: 'IT', vatNumber }),
      signal: AbortSignal.timeout(8_000),
      redirect: 'error'
    });
    return (await res.json() as { valid?: unknown } | null) ?? {};
  } catch {
    return {};
  }
}
