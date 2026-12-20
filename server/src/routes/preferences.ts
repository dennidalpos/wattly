import { Router } from 'express';
import { sqlite } from '../db/connection.js';
import { requireAuth } from '../middleware/auth.js';

/**
 * Preferenze personali dell'utente (colonne visibili, ordinamenti, ...).
 * Ogni utente legge/scrive SOLO le proprie: la chiave utente viene dalla sessione, mai dalla richiesta.
 */
export const preferencesRouter = Router();
preferencesRouter.use(requireAuth);

const KEY_RE = /^[a-z0-9][a-z0-9._-]{0,63}$/i;
const MAX_VALUE_BYTES = 16 * 1024;

preferencesRouter.get('/', (req, res) => {
  const rows = sqlite.prepare('SELECT pref_key, value_json FROM user_preferences WHERE user_id = ?').all(req.user!.id) as Array<{
    pref_key: string;
    value_json: string;
  }>;
  const out: Record<string, unknown> = {};
  for (const r of rows) {
    try { out[r.pref_key] = JSON.parse(r.value_json); } catch { /* valore corrotto: ignorato */ }
  }
  res.json({ preferences: out });
});

preferencesRouter.put('/:key', (req, res) => {
  const key = String(req.params.key);
  if (!KEY_RE.test(key)) { res.status(400).json({ error: 'Chiave preferenza non valida' }); return; }
  const value = req.body?.value;
  if (value === undefined) { res.status(400).json({ error: 'Valore mancante' }); return; }
  const json = JSON.stringify(value);
  if (Buffer.byteLength(json) > MAX_VALUE_BYTES) { res.status(413).json({ error: 'Preferenza troppo grande' }); return; }
  sqlite
    .prepare(
      `INSERT INTO user_preferences (user_id, pref_key, value_json, updated_at) VALUES (?, ?, ?, ?)
       ON CONFLICT(user_id, pref_key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at`
    )
    .run(req.user!.id, key, json, new Date().toISOString());
  res.json({ ok: true });
});

preferencesRouter.delete('/:key', (req, res) => {
  sqlite.prepare('DELETE FROM user_preferences WHERE user_id = ? AND pref_key = ?').run(req.user!.id, String(req.params.key));
  res.json({ ok: true });
});
