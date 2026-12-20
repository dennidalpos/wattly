import { Router } from 'express';
import { sqlite } from '../db/connection.js';
import { requireAuth, requirePermission } from '../middleware/auth.js';

/** Registro delle attività (solo amministratore): chi ha modificato cosa e con quale esito. */
export const auditRouter = Router();
auditRouter.use(requireAuth, requirePermission('audit.view'));

auditRouter.get('/', (req, res) => {
  const where: string[] = [];
  const params: Array<string | number> = [];
  const q = String(req.query.q || '').trim();
  if (q) { where.push('(user_name LIKE ? OR path LIKE ?)'); params.push(`%${q}%`, `%${q}%`); }
  if (req.query.userId) { where.push('user_id = ?'); params.push(Number(req.query.userId)); }
  if (req.query.errors === '1') where.push('status >= 400');
  if (req.query.from) { where.push('at >= ?'); params.push(String(req.query.from)); }
  if (req.query.to) { where.push('at < ?'); params.push(`${String(req.query.to)}T99`); }
  const limit = Math.min(Math.max(Number(req.query.limit) || 300, 1), 2000);
  const rows = sqlite
    .prepare(`SELECT id, at, user_id as userId, user_name as userName, method, path, status, ip FROM audit_log ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY id DESC LIMIT ${limit}`)
    .all(...params);
  res.json({ rows });
});
