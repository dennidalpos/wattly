import { z } from 'zod';
import { sqlite } from '../../db/connection.js';

export function loginTaken(value: string, exceptId?: number): boolean {
  // Lo username è accettato come login al posto dell'email: unicità su entrambi i campi
  const row = sqlite.prepare('SELECT id FROM users WHERE username = ? OR email = ?').get(value, value) as { id: number } | undefined;
  return Boolean(row && row.id !== exceptId);
}

export const usernameRule = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[a-z0-9._-]{3,40}$/, 'Nome utente: 3-40 caratteri tra lettere, numeri, punto, trattino');
