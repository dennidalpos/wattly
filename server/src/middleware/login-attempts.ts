/**
 * Protezione da tentativi ripetuti di indovinare una password: dopo MAX_FAILURES errori in FAILURE_WINDOW_MS blocco per LOCK_MS, per indirizzo IP.
 * Un solo conto per l'accesso e per le operazioni che chiedono di nuovo la password, e due modi di contare:
 *   la persona       comunque si identifichi, con il nome utente o con l'email: è il limite vero
 *   il nome scritto  che esista o no: solo questo si dice a chi accede, altrimenti un blocco direbbe che due nomi sono della stessa persona,
 *                    quindi che esistono. Con la persona bloccata e un nome ancora libero la risposta è quella di una password sbagliata.
 */
import type { Request } from 'express';
import { HttpError } from './auth.js';

const MAX_FAILURES = 5;
const FAILURE_WINDOW_MS = 15 * 60 * 1000;
const LOCK_MS = 15 * 60 * 1000;
const failures = new Map<string, { count: number; first: number; lockedUntil: number }>();

export interface Person { id: number; username: string | null; email: string | null }

const nameKey = (req: Request, login: string): string => `${req.ip}|${login.toLowerCase().slice(0, 200)}`;
const personKey = (req: Request, { id }: Person): string => `${req.ip}#${id}`;
const namesOf = (req: Request, p: Person): string[] => [p.username, p.email].flatMap((n) => (n ? [nameKey(req, n)] : []));

function lockedForSeconds(key: string): number {
  const f = failures.get(key);
  if (!f) return 0;
  const now = Date.now();
  if (f.lockedUntil > now) return (f.lockedUntil - now) / 1000;
  if (now - f.first > FAILURE_WINDOW_MS) failures.delete(key);
  return 0;
}

/** Si ferma con un errore per l'utente se ci sono stati troppi tentativi. */
function refuseLocked(key: string): void {
  const wait = lockedForSeconds(key);
  if (wait > 0) throw new HttpError(429, `Troppi tentativi falliti: riprova tra ${Math.ceil(wait / 60)} minuti`);
}

function registerFailure(key: string): void {
  const now = Date.now();
  const f = failures.get(key);
  if (!f || now - f.first > FAILURE_WINDOW_MS) {
    failures.set(key, { count: 1, first: now, lockedUntil: 0 });
  } else {
    f.count += 1;
    if (f.count >= MAX_FAILURES) f.lockedUntil = now + LOCK_MS;
  }
  if (failures.size > 5000) {
    for (const [k, v] of failures) if (now - v.first > FAILURE_WINDOW_MS && v.lockedUntil < now) failures.delete(k);
  }
}

const forget = (req: Request, p: Person): void => { for (const k of [personKey(req, p), ...namesOf(req, p)]) failures.delete(k); };

/** Prima di cercare chi accede: troppi tentativi con questo nome, che esista o no. */
export const refuseLockedName = (req: Request, login: string): void => { refuseLocked(nameKey(req, login)); };

/** Accesso: conta il tentativo e dice se si entra. `person` manca se nessuno ha quel nome; `right` = la password è quella giusta. */
export function countLogin(req: Request, login: string, person: Person | undefined, right: boolean): boolean {
  const locked = person !== undefined && lockedForSeconds(personKey(req, person)) > 0;
  if (person && right && !locked) { forget(req, person); return true; }
  registerFailure(nameKey(req, login));
  if (person && !locked) registerFailure(personKey(req, person));
  return false;
}

/** Password chiesta di nuovo a chi è già entrato: sa chi è, quindi il blocco si può dire, e vale anche per i suoi nomi nella pagina di accesso. */
export function countConfirm(req: Request, person: Person, check: () => boolean): boolean {
  refuseLocked(personKey(req, person));
  if (check()) { forget(req, person); return true; }
  for (const k of [personKey(req, person), ...namesOf(req, person)]) registerFailure(k);
  return false;
}
export const forgetAllFailures = (): void => { failures.clear(); };
