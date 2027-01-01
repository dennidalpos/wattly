/**
 * Documenti di un mandato, di un'agenzia o di un fornitore: lettere d'incarico, listini, condizioni.
 * - Mandato: chi ce l'ha e chi gestisce i mandati.
 * - Agenzia: la modifica chi può modificare l'agenzia; la legge anche chi ha un mandato con lei.
 * - Fornitore: li leggono tutti, li cambia chi gestisce i fornitori.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Router, type NextFunction, type Request, type Response } from 'express';
import multer from 'multer';
import { inTransaction, sqlite, UPLOADS_DIR } from '../db/connection.js';
import { can, HttpError, requireAuth, type AuthUser } from '../middleware/auth.js';
import { assertSupplierVisible } from '../services/modules/module-scope.js';
import { contentDisposition, safeFileType } from '../middleware/security.js';
import { setAsideFiles } from '../services/files/removed-files.js';
import { resolveStoredFile, sendStoredFile } from '../services/files/stored-files.js';
import { dayOrNull } from '../services/documents/form-dates.js';
import { ocrSinglePage } from '../services/documents/win-ocr.js';

export const recordFilesRouter = Router();
recordFilesRouter.use(requireAuth);

type Owner = 'mandate' | 'agency' | 'supplier';
const FOLDER: Record<Owner, string> = { mandate: 'mandati', agency: 'agenzie', supplier: 'fornitori' };
const CATEGORIES = ['LETTERA_INCARICO', 'LISTINO', 'CONDIZIONI', 'VADEMECUM', 'ALTRO'];
const ALLOWED_EXTS = new Set(['.pdf', '.jpg', '.jpeg', '.png', '.webp', '.bmp', '.doc', '.docx', '.xlsx']);

const COLUMNS = `id, mandate_id as mandateId, agency_id as agencyId, supplier_id as supplierId, category, original_name as originalName,
  mime_type as mimeType, size_bytes as sizeBytes, expiry_date as expiryDate, notes, created_at as createdAt`;

function assertOwner(user: AuthUser, owner: Owner, id: number, write: boolean): void {
  if (owner === 'supplier') {
    if (!sqlite.prepare('SELECT 1 FROM suppliers WHERE id = ?').get(id)) throw new HttpError(404, 'Fornitore non trovato');
    assertSupplierVisible('id', id);
    if (write && !can(user, 'suppliers.manage')) throw new HttpError(403, 'Il tuo ruolo non ha il permesso per questa operazione');
    return;
  }
  const manager = can(user, 'mandates.manage');
  if (owner === 'mandate') {
    const m = sqlite.prepare('SELECT user_id as userId FROM agent_mandates WHERE id = ?').get(id) as { userId: number } | undefined;
    if (!m || (!manager && m.userId !== user.id)) throw new HttpError(404, 'Mandato non trovato');
    return;
  }
  const a = sqlite.prepare('SELECT created_by_user_id as createdBy FROM agencies WHERE id = ?').get(id) as { createdBy: number | null } | undefined;
  if (!a) throw new HttpError(404, 'Agenzia non trovata');
  if (manager || a.createdBy === user.id) return;
  if (write) throw new HttpError(403, "Puoi modificare solo le agenzie che hai inserito tu (le altre le gestisce l'amministrazione)");
  if (!sqlite.prepare('SELECT 1 FROM agent_mandates WHERE agency_id = ? AND user_id = ?').get(id, user.id)) throw new HttpError(403, 'Accesso negato');
}

/** Mandato, agenzia o fornitore indicato nell'indirizzo, dopo il controllo dei permessi. */
function ownerOf(req: Request, write: boolean): { owner: Owner; id: number } {
  const owner = String(req.query.owner || '') as Owner;
  const id = Number(req.query.ownerId);
  if (!(owner in FOLDER) || !Number.isInteger(id) || id < 1) throw new HttpError(400, 'Parametri non validi');
  assertOwner(req.user!, owner, id, write);
  return { owner, id };
}

interface FileRow { id: number; mandate_id: number | null; agency_id: number | null; supplier_id: number | null; original_name: string; stored_path: string }
function fileOf(req: Request, write: boolean): FileRow {
  const f = sqlite.prepare('SELECT * FROM record_files WHERE id = ?').get(Number(req.params.id)) as FileRow | undefined;
  if (!f) throw new HttpError(404, 'File non trovato');
  const owner: Owner = f.mandate_id ? 'mandate' : f.agency_id ? 'agency' : 'supplier';
  assertOwner(req.user!, owner, (f.mandate_id ?? f.agency_id ?? f.supplier_id)!, write);
  return f;
}

const categoryOf = (v: unknown): string => (CATEGORIES.includes(String(v)) ? String(v) : 'ALTRO');

const upload = multer({
  defParamCharset: 'utf8',
  storage: multer.diskStorage({
    destination: (req, _file, cb) => {
      const { owner, id } = (req as Request & { fileOwner: { owner: Owner; id: number } }).fileOwner;
      const dir = path.join(UPLOADS_DIR, FOLDER[owner], String(id));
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

recordFilesRouter.get('/', (req, res) => {
  const { owner, id } = ownerOf(req, false);
  res.json({ files: sqlite.prepare(`SELECT ${COLUMNS} FROM record_files WHERE ${owner}_id = ? ORDER BY created_at DESC, id DESC`).all(id) });
});

/** Permessi e parametri si controllano prima di scrivere il file sul disco. */
function beforeUpload(req: Request, _res: Response, next: NextFunction) {
  Object.assign(req, { fileOwner: ownerOf(req, true) });
  next();
}

recordFilesRouter.post('/', beforeUpload, upload.array('files', 15), (req, res) => {
  const { owner, id } = (req as Request & { fileOwner: { owner: Owner; id: number } }).fileOwner;
  const files = (req.files as Express.Multer.File[]) || [];
  try {
    const expiry = dayOrNull(req.body?.expiryDate, 'expiryDate');
    if (files.length === 0) throw new HttpError(400, 'Nessun file ricevuto');
    const add = sqlite.prepare(`INSERT INTO record_files (${owner}_id, category, original_name, stored_path, mime_type, size_bytes, expiry_date, uploaded_by_user_id, created_at) VALUES (?,?,?,?,?,?,?,?,?)`);
    const now = new Date().toISOString();
    const ids = inTransaction(() => files.map((f) => Number(add.run(id, categoryOf(req.body?.category), f.originalname, path.relative(UPLOADS_DIR, f.path), safeFileType(f.originalname).type, f.size, expiry, req.user!.id, now).lastInsertRowid)));
    res.status(201).json({ ids });
  } catch (e) {
    for (const f of files) fs.rmSync(f.path, { force: true }); // senza la sua riga un file non si vedrebbe più
    throw e;
  }
});

recordFilesRouter.patch('/:id', (req, res) => {
  const f = fileOf(req, true);
  const b = req.body || {};
  // Prima il controllo: con una data sbagliata non si salva nemmeno il resto
  const expiry = dayOrNull(b.expiryDate, 'expiryDate');
  if (b.category !== undefined) sqlite.prepare('UPDATE record_files SET category = ? WHERE id = ?').run(categoryOf(b.category), f.id);
  if (b.expiryDate !== undefined) sqlite.prepare('UPDATE record_files SET expiry_date = ? WHERE id = ?').run(expiry, f.id);
  if (b.notes !== undefined) sqlite.prepare('UPDATE record_files SET notes = ? WHERE id = ?').run(String(b.notes ?? '').trim().slice(0, 2000) || null, f.id);
  res.json({ file: sqlite.prepare(`SELECT ${COLUMNS} FROM record_files WHERE id = ?`).get(f.id) });
});

recordFilesRouter.get('/:id/:mode', (req, res, next) => {
  const mode = req.params.mode;
  if (mode !== 'view' && mode !== 'download') throw new HttpError(404, 'Risorsa API inesistente');
  const f = fileOf(req, false);
  const file = resolveStoredFile({ storedPath: f.stored_path });
  if (!file) throw new HttpError(404, 'File allegato non trovato nell\'archivio interno');
  const type = safeFileType(f.original_name);
  sendStoredFile(res, next, file, type.type, contentDisposition(mode === 'view' && type.inline ? 'inline' : 'attachment', f.original_name));
});

recordFilesRouter.delete('/:id', (req, res) => {
  const f = fileOf(req, true);
  sqlite.prepare('DELETE FROM record_files WHERE id = ?').run(f.id);
  setAsideFiles([f.stored_path]);
  res.json({ ok: true });
});

recordFilesRouter.post('/:id/ocr', async (req, res, next) => {
  try {
    const f = fileOf(req, false);
    const file = resolveStoredFile({ storedPath: f.stored_path });
    if (!file) throw new HttpError(404, 'File allegato non trovato nell\'archivio interno');
    const result = await ocrSinglePage(file, f.original_name, Number(req.body?.page) || 1);
    res.json(result);
  } catch (err) {
    next(err);
  }
});
