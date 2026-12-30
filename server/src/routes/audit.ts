import { Router, type NextFunction, type Request, type Response } from 'express';
import { localDay, localDayOf } from '../../../shared/src/local-day.js';
import { sqlite } from '../db/connection.js';
import { LIKE_TEXT, likeContains } from '../db/like.js';
import { HttpError, requireAuth, requirePermission } from '../middleware/auth.js';
import { auditNow, auditWith } from '../middleware/security.js';
import { auditMonths, dayStart, deletePeriod, eventsBefore, eventsInPeriod, firstDayKept, pruneAudit, validAuditMonths } from '../services/system/audit-log.js';
import { isAdminRole } from '../services/system/permissions.js';
import { AUDIT_MONTHS, saveSettings } from '../services/system/settings.js';
import { sendCsv, sendXlsx } from '../services/system/table-export.js';

/** Registro delle attività: chi ha modificato cosa e con quale esito. Lo legge e lo esporta chi ha il permesso, lo cancella solo un Amministratore. */
export const auditRouter = Router();
auditRouter.use(requireAuth, requirePermission('audit.view'));

/** Il registro serve anche a controllare chi ha il permesso di leggerlo: nessun permesso basta per cancellarlo. */
function requireAdmin(req: Request, _res: Response, next: NextFunction): void {
  if (!isAdminRole(req.user!.roleId)) throw new HttpError(403, 'Solo un Amministratore può cancellare eventi del registro o cambiarne la durata');
  next();
}

interface AuditRow { id: number; at: string; userId: number | null; userName: string | null; method: string; path: string; status: number; ip: string | null }

/** Gli eventi dei filtri della pagina, dal più recente; senza `limit` tutti. */
function findRows(query: Request['query'], limit?: number): AuditRow[] {
  const where: string[] = [];
  const params: Array<string | number> = [];
  const q = String(query.q || '').trim();
  if (q) { where.push(`(user_name ${LIKE_TEXT} OR path ${LIKE_TEXT})`); params.push(likeContains(q), likeContains(q)); }
  if (query.userId) { where.push('user_id = ?'); params.push(Number(query.userId)); }
  if (query.errors === '1') where.push('status >= 400');
  if (query.from) { where.push('at >= ?'); params.push(dayStart(query.from)); }
  if (query.to) { where.push('at < ?'); params.push(dayStart(query.to, 1)); }
  return sqlite
    .prepare(`SELECT id, at, user_id as userId, user_name as userName, method, path, status, ip FROM audit_log ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY id DESC${limit ? ` LIMIT ${limit}` : ''}`)
    .all(...params) as unknown as AuditRow[];
}

const retention = (months = auditMonths()) => ({ months, before: firstDayKept(months), min: AUDIT_MONTHS.min, max: AUDIT_MONTHS.max });

auditRouter.get('/', (req, res) => {
  const limit = Math.min(Math.max(Number(req.query.limit) || 300, 1), 2000);
  res.json({ rows: findRows(req.query, limit), retention: retention() });
});

const ACTIONS: Record<string, string> = { GET: 'Esporta', POST: 'Crea / esegue', PUT: 'Modifica', PATCH: 'Modifica', DELETE: 'Elimina' };
const outcome = (s: number) => (s < 400 ? 'OK' : s === 401 || s === 403 ? 'Negato' : s === 404 ? 'Non trovato' : `Errore ${s}`);
const COLUMNS = [
  { key: 'when', label: 'Quando', width: 20 },
  { key: 'userName', label: 'Utente', width: 26 },
  { key: 'action', label: 'Azione', width: 16 },
  { key: 'path', label: 'Dove', width: 60 },
  { key: 'outcome', label: 'Esito', width: 14 },
  { key: 'ip', label: 'Indirizzo IP', width: 18 }
];

auditRouter.get('/export/:format', async (req, res) => {
  const { format } = req.params;
  if (format !== 'xlsx' && format !== 'csv') throw new HttpError(404, 'Risorsa API inesistente');
  const rows = findRows(req.query).map((r) => ({
    ...r, when: `${localDayOf(r.at)} ${new Date(r.at).toTimeString().slice(0, 8)}`, action: ACTIONS[r.method] ?? r.method, outcome: outcome(r.status)
  }));
  const filters = new URLSearchParams({ righe: String(rows.length) });
  for (const [key, name] of [['from', 'dal'], ['to', 'al'], ['errors', 'errori'], ['userId', 'utente'], ['q', 'cerca']]) if (req.query[key]) filters.set(name, String(req.query[key]));
  auditNow(req, res, String(filters));
  const name = `wattly_registro_${localDay()}.${format}`;
  if (format === 'csv') sendCsv(res, name, COLUMNS, rows);
  else await sendXlsx(res, name, [{ name: 'Registro attività', columns: COLUMNS, rows }]);
});

function monthsOf(value: unknown): number {
  if (!validAuditMonths(value)) throw new HttpError(400, 'Durata del registro: da 6 a 24 mesi', { field: 'months' });
  return value;
}
/** Quanti eventi si cancellerebbero con un'altra durata: la pagina lo dice prima di salvare. */
auditRouter.get('/retention', requireAdmin, (req, res) => {
  const next = retention(monthsOf(Number(req.query.months)));
  res.json({ ...next, events: eventsBefore(next.before) });
});

auditRouter.put('/retention', requireAdmin, (req, res) => {
  const months = monthsOf((req.body as { months?: unknown } | undefined)?.months);
  const events = auditWith(req, res, () => {
    saveSettings({ auditMonths: months });
    const n = pruneAudit();
    return { choice: `${n ? `cancellati=${n}&` : ''}mesi=${months}`, result: n };
  });
  res.json({ ...retention(), events });
});

auditRouter.get('/period', requireAdmin, (req, res) => {
  res.json({ events: eventsInPeriod(req.query.from, req.query.to) });
});

auditRouter.delete('/period', requireAdmin, (req, res) => {
  const { from, to } = req.query;
  const events = auditWith(req, res, () => {
    const n = deletePeriod(from, to);
    if (!n) throw new HttpError(400, 'In questo periodo non c\'è nessun evento da cancellare');
    return { choice: `cancellati=${n}&dal=${String(from)}&al=${String(to)}`, result: n };
  });
  res.json({ events });
});
