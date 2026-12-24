import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { ZipArchive } from 'archiver';
import { Router, type Request } from 'express';
import { eq } from 'drizzle-orm';
import multer from 'multer';
import { db, UPLOADS_DIR } from '../db/connection.js';
import { mediaFiles } from '../db/schema.js';
import { assertClientAccess, assertContractOfClient, assertSupplyPointOfClient, HttpError, requireAuth } from '../middleware/auth.js';
import { contentDisposition, safeFileType } from '../middleware/security.js';
import { heicPreview } from '../services/files/heic-preview.js';
import { setAsideFiles } from '../services/files/removed-files.js';
import { dayOrNull } from '../services/documents/form-dates.js';
import { resolveStoredFile, sendStoredFile } from '../services/files/stored-files.js';

export const mediaRouter = Router();
mediaRouter.use(requireAuth);

const ALLOWED_EXTS = new Set(['.pdf', '.jpg', '.jpeg', '.png', '.webp', '.heic', '.bmp', '.doc', '.docx', '.xlsx']);

/** Cartella del cliente. I permessi si controllano prima di scrivere sul disco: `clientId` va inviato prima dei file. */
async function clientFolder(req: Request): Promise<string> {
  const clientId = Number(req.body?.clientId);
  if (!clientId) throw new HttpError(400, 'clientId obbligatorio');
  if (!(await assertClientAccess(clientId, req.user!))) throw new HttpError(403, 'Cliente non trovato o accesso negato');
  const dir = path.join(UPLOADS_DIR, String(clientId));
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

const storage = multer.diskStorage({
  destination: async (req, _file, cb) => {
    let dir: string;
    try { dir = await clientFolder(req); } catch (e) { cb(e as Error, ''); return; }
    cb(null, dir);
  },
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    const safeBase = path.basename(file.originalname, ext).replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 60);
    cb(null, `${Date.now()}_${crypto.randomBytes(4).toString('hex')}_${safeBase}${ext}`);
  }
});

const upload = multer({
  defParamCharset: 'utf8', // nomi dei file con accenti
  storage,
  limits: { fileSize: 25 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    if (!ALLOWED_EXTS.has(ext)) {
      cb(new HttpError(400, `Formato file non supportato: ${ext || 'senza estensione'}`));
      return;
    }
    cb(null, true);
  }
});

mediaRouter.post('/upload', upload.array('files', 15), async (req, res, next) => {
  try {
    const files = (req.files as Express.Multer.File[]) || [];
    const drop = (list: Express.Multer.File[]) => { for (const f of list) fs.rmSync(f.path, { force: true }); };
    const clientId = Number(req.body?.clientId);
    if (!clientId) {
      drop(files);
      res.status(400).json({ error: 'clientId obbligatorio' });
      return;
    }
    const client = await assertClientAccess(clientId, req.user!);
    if (!client) {
      drop(files);
      res.status(403).json({ error: 'Cliente non trovato o accesso negato' });
      return;
    }

    // Utenza e pratica indicate devono appartenere allo stesso cliente
    let supplyPointId: number | null = null;
    let contractId: number | null = null;
    let issueDate: string | null = null;
    let expiryDate: string | null = null;
    try {
      supplyPointId = assertSupplyPointOfClient(req.body?.supplyPointId, clientId);
      contractId = assertContractOfClient(req.body?.contractId, clientId);
      issueDate = dayOrNull(req.body?.issueDate, 'issueDate');
      expiryDate = dayOrNull(req.body?.expiryDate, 'expiryDate');
    } catch (e) {
      drop(files);
      throw e;
    }

    const now = new Date().toISOString();
    const created: Array<typeof mediaFiles.$inferSelect> = [];
    try {
      for (const f of files) {
        const inserted = await db
          .insert(mediaFiles)
          .values({
            clientId,
            supplyPointId,
            contractId,
            category: req.body?.category || 'ALTRO',
            originalName: f.originalname,
            storedPath: path.relative(UPLOADS_DIR, f.path),
            mimeType: safeFileType(f.originalname).type,
            sizeBytes: f.size,
            issueDate,
            expiryDate,
            notes: req.body?.notes || null,
            uploadedByUserId: req.user!.id,
            createdAt: now
          })
          .returning();
        created.push(inserted[0]);
      }
    } catch (e) {
      drop(files.slice(created.length)); // senza la sua riga un file non si vedrebbe più
      throw e;
    }
    res.status(201).json({ files: created });
  } catch (err) {
    next(err);
  }
});

mediaRouter.get('/:id/view', async (req, res, next) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (isNaN(id)) { res.status(400).json({ error: 'ID non valido' }); return; }
    const rows = await db.select().from(mediaFiles).where(eq(mediaFiles.id, id)).limit(1);
    if (rows.length === 0) { res.status(404).json({ error: 'File non trovato' }); return; }

    const client = await assertClientAccess(rows[0].clientId, req.user!);
    if (!client) { res.status(403).json({ error: 'Accesso negato' }); return; }

    const filePath = resolveStoredFile(rows[0]);
    if (!filePath) {
      res.status(404).json({ error: 'File allegato non trovato nell\'archivio interno' });
      return;
    }
    // Tipo dall'estensione del file, mai da quanto dichiarato al caricamento: un file non sicuro si scarica soltanto
    const ft = safeFileType(rows[0].originalName);
    sendStoredFile(res, next, filePath, ft.type, contentDisposition(ft.inline ? 'inline' : 'attachment', rows[0].originalName));
  } catch (err) {
    next(err);
  }
});

/** Foto HEIC convertita in JPEG per la finestra di anteprima; stessi permessi del file, che resta com'è. */
mediaRouter.get('/:id/preview', async (req, res, next) => {
  const left = new AbortController();
  res.on('close', () => left.abort());
  try {
    const id = parseInt(req.params.id, 10);
    if (isNaN(id)) { res.status(400).json({ error: 'ID non valido' }); return; }
    const rows = await db.select().from(mediaFiles).where(eq(mediaFiles.id, id)).limit(1);
    if (rows.length === 0) { res.status(404).json({ error: 'File non trovato' }); return; }

    const client = await assertClientAccess(rows[0].clientId, req.user!);
    if (!client) { res.status(403).json({ error: 'Accesso negato' }); return; }

    const name = rows[0].originalName;
    if (path.extname(name).toLowerCase() !== '.heic') { res.status(415).json({ error: 'Anteprima convertita solo per le foto HEIC' }); return; }
    const filePath = resolveStoredFile(rows[0]);
    if (!filePath) {
      res.status(404).json({ error: 'File allegato non trovato nell\'archivio interno' });
      return;
    }
    const jpeg = await heicPreview(filePath, { signal: left.signal });
    res.setHeader('Content-Type', 'image/jpeg');
    res.setHeader('Content-Disposition', contentDisposition('inline', `${path.basename(name, path.extname(name))}.jpg`));
    res.setHeader('Cache-Control', 'private, no-store');
    res.end(jpeg);
  } catch (err) {
    if (!left.signal.aborted) next(err); // finestra chiusa durante la conversione: nessuno a cui rispondere
  }
});

mediaRouter.get('/:id/download', async (req, res, next) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (isNaN(id)) { res.status(400).json({ error: 'ID non valido' }); return; }
    const rows = await db.select().from(mediaFiles).where(eq(mediaFiles.id, id)).limit(1);
    if (rows.length === 0) { res.status(404).json({ error: 'File non trovato' }); return; }

    const client = await assertClientAccess(rows[0].clientId, req.user!);
    if (!client) { res.status(403).json({ error: 'Accesso negato' }); return; }

    const filePath = resolveStoredFile(rows[0]);
    if (!filePath) {
      res.status(404).json({ error: 'File allegato non trovato nell\'archivio interno' });
      return;
    }
    res.setHeader('Content-Type', safeFileType(rows[0].originalName).type);
    res.download(filePath, rows[0].originalName, { dotfiles: 'allow' });
  } catch (err) {
    next(err);
  }
});

mediaRouter.patch('/:id', async (req, res, next) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (isNaN(id)) { res.status(400).json({ error: 'ID non valido' }); return; }
    const rows = await db.select().from(mediaFiles).where(eq(mediaFiles.id, id)).limit(1);
    if (rows.length === 0) { res.status(404).json({ error: 'File non trovato' }); return; }

    const client = await assertClientAccess(rows[0].clientId, req.user!);
    if (!client) { res.status(403).json({ error: 'Accesso negato' }); return; }

    const b = req.body || {};
    // Fase 33: l'allegato si può collegare (o scollegare) a un'utenza o a una pratica dello stesso cliente
    const supplyPointId = b.supplyPointId !== undefined ? assertSupplyPointOfClient(b.supplyPointId || null, rows[0].clientId) : rows[0].supplyPointId;
    const contractId = b.contractId !== undefined ? assertContractOfClient(b.contractId || null, rows[0].clientId) : rows[0].contractId;
    // Una data già salvata e non cambiata resta com'è
    const day = (k: 'issueDate' | 'expiryDate') => (b[k] === undefined || b[k] === rows[0][k] ? rows[0][k] : dayOrNull(b[k], k));
    await db
      .update(mediaFiles)
      .set({
        supplyPointId,
        contractId,
        category: b.category ?? rows[0].category,
        issueDate: day('issueDate'),
        expiryDate: day('expiryDate'),
        notes: b.notes !== undefined ? (b.notes || null) : rows[0].notes
      })
      .where(eq(mediaFiles.id, id));
    const updated = await db.select().from(mediaFiles).where(eq(mediaFiles.id, id)).limit(1);
    res.json({ file: updated[0] });
  } catch (err) {
    next(err);
  }
});

mediaRouter.delete('/:id', async (req, res, next) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (isNaN(id)) { res.status(400).json({ error: 'ID non valido' }); return; }
    const rows = await db.select().from(mediaFiles).where(eq(mediaFiles.id, id)).limit(1);
    if (rows.length === 0) { res.status(404).json({ error: 'File non trovato' }); return; }

    const client = await assertClientAccess(rows[0].clientId, req.user!);
    if (!client) { res.status(403).json({ error: 'Accesso negato' }); return; }

    // Prima la riga, poi il file: resta recuperabile a mano nella cartella degli eliminati
    await db.delete(mediaFiles).where(eq(mediaFiles.id, id));
    setAsideFiles([rows[0].storedPath]);
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

mediaRouter.get('/client/:clientId/bundle.zip', async (req, res, next) => {
  try {
    const clientId = parseInt(req.params.clientId, 10);
    if (isNaN(clientId)) { res.status(400).json({ error: 'ID non valido' }); return; }
    const client = await assertClientAccess(clientId, req.user!);
    if (!client) { res.status(403).json({ error: 'Cliente non trovato o accesso negato' }); return; }

    const rows = await db.select().from(mediaFiles).where(eq(mediaFiles.clientId, clientId));
    const safeName = client.displayName.replace(/[^a-zA-Z0-9_-]/g, '_');

    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', `attachment; filename="Fascicolo_${safeName}.zip"`);

    const archive = new ZipArchive({ zlib: { level: 6 } });
    archive.on('error', (err: Error) => next(err));
    archive.pipe(res);

    let added = 0;
    const usedNames = new Set<string>();
    for (const r of rows) {
      const fp = resolveStoredFile(r);
      if (fp) {
        let entryName = `${r.category}_${r.originalName}`.replace(/[^a-zA-Z0-9._-]/g, '_');
        if (usedNames.has(entryName)) entryName = `${r.id}_${entryName}`;
        usedNames.add(entryName);
        archive.file(fp, { name: entryName });
        added++;
      }
    }
    if (added === 0) {
      archive.append(`Fascicolo cliente: ${client.displayName}\nNessun file allegato presente in archivio.`, { name: 'README.txt' });
    }
    await archive.finalize();
  } catch (err) {
    next(err);
  }
});
