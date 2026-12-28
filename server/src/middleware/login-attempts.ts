/**
 * Protezione da tentativi ripetuti di indovinare una password: dopo MAX_FAILURES errori in FAILURE_WINDOW_MS blocco per LOCK_MS (per IP + utente).
 * Un solo conto per l'accesso e per le operazioni che chiedono di nuovo la password.
 */
import type { Request } from 'express';
import { HttpError } from './auth.js';

const MAX_FAILURES = 5;
const FAILURE_WINDOW_MS = 15 * 60 * 1000;
const LOCK_MS = 15 * 60 * 1000;
const failures = new Map<string, { count: number; first: number; lockedUntil: number }>();

export const attemptKey = (req: Request, login: string): string => `${req.ip}|${login.slice(0, 200)}`;

function lockedForSeconds(key: string): number {
  const f = failures.get(key);
  if (!f) return 0;
  const now = Date.now();
  if (f.lockedUntil > now) return (f.lockedUntil - now) / 1000;
  if (now - f.first > FAILURE_WINDOW_MS) failures.delete(key);
  return 0;
}

/** Si ferma con un errore per l'utente se ci sono stati troppi tentativi. */
export function refuseLocked(key: string): void {
  const wait = lockedForSeconds(key);
  if (wait > 0) throw new HttpError(429, `Troppi tentativi falliti: riprova tra ${Math.ceil(wait / 60)} minuti`);
}

export function registerFailure(key: string): void {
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

export const forgetFailures = (key: string): void => { failures.delete(key); };
export const forgetAllFailures = (): void => { failures.clear(); };
