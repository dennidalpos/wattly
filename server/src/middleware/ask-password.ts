import type { Request } from 'express';
import { sqlite } from '../db/connection.js';
import { verifyPassword } from '../db/init.js';
import { HttpError } from './auth.js';
import { countConfirm, type Person } from './login-attempts.js';

/** La password di chi è collegato (`password` nella richiesta), con lo stesso conto dei tentativi dell'accesso. */
export function askPassword(req: Request): void {
  const u = sqlite.prepare('SELECT id, username, email, password_hash as hash FROM users WHERE id = ?').get(req.user!.id) as unknown as Person & { hash: string };
  if (!countConfirm(req, u, () => verifyPassword(String(req.body?.password ?? ''), u.hash))) throw new HttpError(400, 'Password errata', { field: 'password' });
}
