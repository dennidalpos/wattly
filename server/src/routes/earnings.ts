/**
 * API Registro compensi, estratti conto trimestrali (#226) ed esportazione Excel per il commercialista (#230).
 * Accesso: ogni utente vede e gestisce solo i propri compensi; chi ha `users.manage` può scegliere un altro utente con `?userId=`.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Router, type NextFunction, type Request, type Response } from 'express';
import multer from 'multer';
import { sqlite, UPLOADS_DIR } from '../db/connection.js';
import { can, HttpError, requireAuth } from '../middleware/auth.js';
import { viewerOf } from '../services/clients/data-scope.js';
import { contentDisposition, safeFileType } from '../middleware/security.js';
import { setAsideFiles } from '../services/files/removed-files.js';
import { resolveStoredFile, sendStoredFile } from '../services/files/stored-files.js';
import {
  buildEarningsWorkbook,
  createEarningsEntry,
  deleteEarningsEntry,
  deleteStatement,
  getEarningsEntry,
  getTargetUserProfile,
  listEarnings,
  listStatementsComparison,
  updateEarningsEntry,
  upsertStatement
} from '../services/contracts/earnings.js';

export const earningsRouter = Router();
earningsRouter.use(requireAuth);

const ALLOWED_EXTS = new Set(['.pdf', '.jpg', '.jpeg', '.png', '.webp', '.doc', '.docx', '.xlsx', '.xml']);

function resolveTargetUserId(req: Request, rawId?: unknown): number {
  const user = req.user!;
  // Senza una scelta nella pagina vale l'agente scelto in alto
  const targetId = Number(String(rawId ?? req.query.userId ?? '').trim() || viewerOf(req).id);
  if (!Number.isInteger(targetId) || targetId < 1) throw new HttpError(400, 'Utente non valido', { field: 'userId' });
  if (targetId === user.id) return user.id;
  if (!can(user, 'users.manage')) throw new HttpError(403, 'Non puoi accedere ai compensi di un altro utente');
  const exists = sqlite.prepare('SELECT 1 FROM users WHERE id = ?').get(targetId);
  if (!exists) throw new HttpError(404, 'Utente non trovato');
  return targetId;
}

function resolveYear(raw: unknown): number {
  if (raw === undefined || raw === null || String(raw).trim() === '') return new Date().getFullYear();
  const y = Number(raw);
  if (!Number.isInteger(y) || y < 2000 || y > 2100) throw new HttpError(400, 'Anno non valido', { field: 'year' });
  return y;
}

function assertEntryOwner(req: Request, id: number) {
  const entry = getEarningsEntry(id);
  if (!entry) throw new HttpError(404, 'Voce di compenso non trovata');
  if (entry.user_id !== req.user!.id && !can(req.user!, 'users.manage')) {
    throw new HttpError(403, 'Non puoi accedere ai compensi di un altro utente');
  }
  return entry;
}

const upload = multer({
  defParamCharset: 'utf8',
  storage: multer.diskStorage({
    destination: (req, _file, cb) => {
      const ownerId = (req as Request & { earningsOwnerId: number }).earningsOwnerId;
      const dir = path.join(UPLOADS_DIR, 'compensi', String(ownerId));
      fs.mkdirSync(dir, { recursive: true });
      cb(null, dir);
    },
    filename: (_req, file, cb) => {
      const ext = path.extname(file.originalname).toLowerCase();
      const base = path.basename(file.originalname, ext).replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 60);
      cb(null, `${Date.now()}_${crypto.randomBytes(4).toString('hex')}_${base}${ext}`);
    }
  }),
  limits: { fileSize: 25 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    if (ALLOWED_EXTS.has(ext)) cb(null, true);
    else cb(new HttpError(400, `Formato file non supportato: ${ext || 'senza estensione'}`));
  }
});

earningsRouter.get('/', (req, res) => {
  const targetUserId = resolveTargetUserId(req);
  const year = resolveYear(req.query.year);
  const data = listEarnings(targetUserId, year);
  const agents = can(req.user, 'users.manage')
    ? sqlite.prepare('SELECT id, full_name AS fullName, username, agent_figure AS agentFigure FROM users ORDER BY active DESC, full_name, id').all()
    : undefined;
  res.json({ ...data, ...(agents ? { agents } : {}) });
});

earningsRouter.get('/statements', (req, res) => {
  const targetUserId = resolveTargetUserId(req);
  const year = resolveYear(req.query.year);
  res.json(listStatementsComparison(targetUserId, year));
});

earningsRouter.put('/statements', (req, res) => {
  const body = (req.body || {}) as Record<string, unknown>;
  const targetUserId = resolveTargetUserId(req, body.userId);
  const statement = upsertStatement(targetUserId, body);
  res.json({ statement });
});

earningsRouter.delete('/statements/:id', (req, res) => {
  const id = Number(req.params.id);
  const row = sqlite.prepare('SELECT user_id FROM commission_statements WHERE id = ?').get(id) as { user_id: number } | undefined;
  if (!row) throw new HttpError(404, 'Estratto conto non trovato');
  if (row.user_id !== req.user!.id && !can(req.user!, 'users.manage')) {
    throw new HttpError(403, 'Non puoi accedere ai compensi di un altro utente');
  }
  deleteStatement(id);
  res.json({ ok: true });
});

earningsRouter.get('/export/xlsx', async (req, res, next) => {
  try {
    const targetUserId = resolveTargetUserId(req);
    const year = resolveYear(req.query.year);
    const profile = getTargetUserProfile(targetUserId);
    if (profile.isEmployee) {
      throw new HttpError(403, 'I dipendenti o interni non hanno esportazione fiscale autonoma dei compensi');
    }
    const buf = await buildEarningsWorkbook(targetUserId, year);
    const safeName = (profile.username || profile.fullName || `utente_${targetUserId}`).replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 40);
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', contentDisposition('attachment', `compensi_${safeName}_${year}.xlsx`));
    res.send(buf);
  } catch (err) {
    next(err);
  }
});

earningsRouter.post('/', (req, res) => {
  const body = (req.body || {}) as Record<string, unknown>;
  const targetUserId = resolveTargetUserId(req, body.userId);
  const entry = createEarningsEntry(targetUserId, body);
  res.status(201).json({ entry });
});

earningsRouter.put('/:id', (req, res) => {
  const entry = assertEntryOwner(req, Number(req.params.id));
  const updated = updateEarningsEntry(entry.id, (req.body || {}) as Record<string, unknown>);
  res.json({ entry: updated });
});

earningsRouter.delete('/:id', (req, res) => {
  const entry = assertEntryOwner(req, Number(req.params.id));
  const { attachmentPath } = deleteEarningsEntry(entry.id);
  if (attachmentPath) setAsideFiles([attachmentPath]);
  res.json({ ok: true });
});

function beforeAttachmentUpload(req: Request, _res: Response, next: NextFunction) {
  const entry = assertEntryOwner(req, Number(req.params.id));
  Object.assign(req, { earningsOwnerId: entry.user_id, earningsEntryRow: entry });
  next();
}

earningsRouter.post('/:id/attachment', beforeAttachmentUpload, upload.single('file'), (req, res) => {
  const entry = (req as Request & { earningsEntryRow: ReturnType<typeof assertEntryOwner> }).earningsEntryRow;
  const f = req.file;
  if (!f) throw new HttpError(400, 'Nessun file ricevuto');
  const relPath = path.relative(UPLOADS_DIR, f.path);
  const mime = safeFileType(f.originalname).type;
  const now = new Date().toISOString();
  sqlite
    .prepare('UPDATE earnings_entries SET attachment_name = ?, attachment_path = ?, attachment_mime = ?, attachment_size = ?, updated_at = ? WHERE id = ?')
    .run(f.originalname, relPath, mime, f.size, now, entry.id);
  if (entry.attachment_path && entry.attachment_path !== relPath) {
    setAsideFiles([entry.attachment_path]);
  }
  res.json({
    attachment: {
      name: f.originalname,
      mime,
      size: f.size
    }
  });
});

earningsRouter.get('/:id/attachment/:mode', (req, res, next) => {
  const mode = req.params.mode;
  if (mode !== 'view' && mode !== 'download') throw new HttpError(404, 'Risorsa API inesistente');
  const entry = assertEntryOwner(req, Number(req.params.id));
  if (!entry.attachment_path || !entry.attachment_name) throw new HttpError(404, 'Nessun allegato per questa voce');
  const file = resolveStoredFile({ storedPath: entry.attachment_path });
  if (!file) throw new HttpError(404, 'File allegato non trovato nell\'archivio interno');
  const type = safeFileType(entry.attachment_name);
  sendStoredFile(res, next, file, type.type, contentDisposition(mode === 'view' && type.inline ? 'inline' : 'attachment', entry.attachment_name));
});

earningsRouter.delete('/:id/attachment', (req, res) => {
  const entry = assertEntryOwner(req, Number(req.params.id));
  if (!entry.attachment_path) {
    res.json({ ok: true });
    return;
  }
  const oldPath = entry.attachment_path;
  sqlite
    .prepare('UPDATE earnings_entries SET attachment_name = NULL, attachment_path = NULL, attachment_mime = NULL, attachment_size = NULL, updated_at = ? WHERE id = ?')
    .run(new Date().toISOString(), entry.id);
  setAsideFiles([oldPath]);
  res.json({ ok: true });
});
