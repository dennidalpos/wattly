import { Router } from 'express';
import { sqlite } from '../db/connection.js';
import { LIKE_TEXT, likeContains } from '../db/like.js';
import { HttpError, requireAuth, requirePermission } from '../middleware/auth.js';

/** Registro delle attività (solo amministratore): chi ha modificato cosa e con quale esito. */
export const auditRouter = Router();
auditRouter.use(requireAuth, requirePermission('audit.view'));

/** Mezzanotte (ora del PC) del giorno indicato, come istante salvato nel registro. */
function dayStart(day: unknown, plusDays = 0): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(day));
  if (!m) throw new HttpError(400, `Data non valida: ${String(day)}`);
  return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + plusDays).toISOString();
}

auditRouter.get('/', (req, res) => {
  const where: string[] = [];
  const params: Array<string | number> = [];
  const q = String(req.query.q || '').trim();
  if (q) { where.push(`(user_name ${LIKE_TEXT} OR path ${LIKE_TEXT})`); params.push(likeContains(q), likeContains(q)); }
  if (req.query.userId) { where.push('user_id = ?'); params.push(Number(req.query.userId)); }
  if (req.query.errors === '1') where.push('status >= 400');
  if (req.query.from) { where.push('at >= ?'); params.push(dayStart(req.query.from)); }
  if (req.query.to) { where.push('at < ?'); params.push(dayStart(req.query.to, 1)); }
  const limit = Math.min(Math.max(Number(req.query.limit) || 300, 1), 2000);
  const rows = sqlite
    .prepare(`SELECT id, at, user_id as userId, user_name as userName, method, path, status, ip FROM audit_log ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY id DESC LIMIT ${limit}`)
    .all(...params);
  res.json({ rows });
});
