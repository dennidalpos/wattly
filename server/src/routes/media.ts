import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { ZipArchive } from 'archiver';
import { Router, type Request } from 'express';
import { eq } from 'drizzle-orm';
import multer from 'multer';
import { db, UPLOADS_DIR } from '../db/connection.js';
import { mediaFiles, timelineEvents } from '../db/schema.js';
import { assertClientAccess, assertContractOfClient, assertSupplyPointOfClient, HttpError, requireAuth } from '../middleware/auth.js';
import { contentDisposition, safeFileType } from '../middleware/security.js';
import { heicPreview } from '../services/files/heic-preview.js';
import { setAsideFiles } from '../services/files/removed-files.js';
import { dayOrNull } from '../services/documents/form-dates.js';
import { resolveStoredFile, safeBase, sendStoredFile } from '../services/files/stored-files.js';
import { applyPdfEdits, copyModulisticaToClientMedia, mergeMediaToSinglePdf } from '../services/documents/pdf-ops.js';
import { dropThumbnails } from '../services/files/thumbnails.js';
import { localDayOf } from '../../../shared/src/local-day.js';
import { CATEGORY_STANDARD_PREFIX, formatStandardMediaName, isValidMediaCategory, uniqueStandardMediaName } from '../../../shared/src/media-naming.js';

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
    const rawCategory = String(req.body?.category || '').trim();
    const customLabel = String(req.body?.customLabel || '').trim();
    const renameStandard = req.body?.renameStandard === '1' || req.body?.renameStandard === 'true';
    try {
      if (rawCategory && !isValidMediaCategory(rawCategory)) {
        throw new HttpError(400, `Tipo di documento non valido: ${rawCategory}`);
      }
      supplyPointId = assertSupplyPointOfClient(req.body?.supplyPointId, clientId);
      contractId = assertContractOfClient(req.body?.contractId, clientId);
      issueDate = dayOrNull(req.body?.issueDate, 'issueDate');
      expiryDate = dayOrNull(req.body?.expiryDate, 'expiryDate');
    } catch (e) {
      drop(files);
      throw e;
    }

    const category = rawCategory || 'ALTRO';
    const shouldRename = renameStandard || customLabel !== '';
    const existingRows = shouldRename
      ? await db.select({ originalName: mediaFiles.originalName }).from(mediaFiles).where(eq(mediaFiles.clientId, clientId))
      : [];
    const existingNames = new Set(existingRows.map((r) => String(r.originalName || '').trim().toLowerCase()));

    const now = new Date().toISOString();
    const created: Array<typeof mediaFiles.$inferSelect> = [];
    try {
      for (let idx = 0; idx < files.length; idx++) {
        const f = files[idx];
        let finalOriginalName = f.originalname;
        let finalPath = f.path;
        if (shouldRename) {
          const candidate = formatStandardMediaName(category, customLabel, f.originalname, files.length > 1 ? idx + 1 : undefined);
          finalOriginalName = uniqueStandardMediaName(candidate, existingNames);
          existingNames.add(finalOriginalName.toLowerCase());
          const ext = path.extname(finalOriginalName).toLowerCase();
          const newStored = path.join(path.dirname(f.path), `${Date.now()}_${crypto.randomBytes(4).toString('hex')}_${safeBase(finalOriginalName) || 'documento'}${ext}`);
          try {
            fs.renameSync(f.path, newStored);
            finalPath = newStored;
            f.path = newStored;
          } catch {
            // Se rename fallisce si mantiene il percorso originale già scritto da multer
          }
        }
        const inserted = await db
          .insert(mediaFiles)
          .values({
            clientId,
            supplyPointId,
            contractId,
            category,
            originalName: finalOriginalName,
            storedPath: path.relative(UPLOADS_DIR, finalPath),
            mimeType: safeFileType(finalOriginalName).type,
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
    if (b.category !== undefined && !isValidMediaCategory(String(b.category))) {
      res.status(400).json({ error: `Tipo di documento non valido: ${String(b.category)}` });
      return;
    }
    const nextCategory = b.category !== undefined ? String(b.category) : rows[0].category;
    let nextOriginalName = rows[0].originalName;
    if (b.customLabel !== undefined || b.renameStandard === true || b.renameStandard === '1') {
      const siblingRows = await db.select({ id: mediaFiles.id, originalName: mediaFiles.originalName }).from(mediaFiles).where(eq(mediaFiles.clientId, rows[0].clientId));
      const existingNames = siblingRows.filter((r) => r.id !== id).map((r) => r.originalName);
      const candidate = formatStandardMediaName(nextCategory, b.customLabel !== undefined ? String(b.customLabel) : '', rows[0].originalName);
      nextOriginalName = uniqueStandardMediaName(candidate, existingNames);
    }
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
        category: nextCategory,
        originalName: nextOriginalName,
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
        const prefix = CATEGORY_STANDARD_PREFIX[r.category] || r.category;
        const alreadyPrefixed = r.originalName.toUpperCase().startsWith(prefix.toUpperCase());
        let entryName = (alreadyPrefixed ? r.originalName : `${r.category}_${r.originalName}`).replace(/[^a-zA-Z0-9._-]/g, '_');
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

/** Salva modifiche AcroForm / annotazioni fatte in anteprima su un allegato PDF del cliente. */
mediaRouter.post('/:id/save-edits', async (req, res, next) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (isNaN(id)) { res.status(400).json({ error: 'ID non valido' }); return; }
    const rows = await db.select().from(mediaFiles).where(eq(mediaFiles.id, id)).limit(1);
    if (rows.length === 0) { res.status(404).json({ error: 'File non trovato' }); return; }
    const item = rows[0];
    const client = await assertClientAccess(item.clientId, req.user!);
    if (!client) { res.status(403).json({ error: 'Accesso negato' }); return; }
    if (!/\.pdf$/i.test(item.originalName)) throw new HttpError(400, 'Solo i file PDF si possono modificare in anteprima.');
    const srcPath = resolveStoredFile(item);
    if (!srcPath) throw new HttpError(404, 'File originale non trovato sul disco.');

    const b = req.body || {};
    const mode = b.mode === 'copy' ? 'copy' : 'overwrite';
    const edited = await applyPdfEdits(new Uint8Array(fs.readFileSync(srcPath)), {
      fields: b.fields,
      annotations: b.annotations,
      flatten: Boolean(b.flatten)
    });

    const clientDir = path.join(UPLOADS_DIR, String(item.clientId));
    fs.mkdirSync(clientDir, { recursive: true });
    const now = new Date().toISOString();

    if (mode === 'overwrite') {
      const ext = path.extname(item.originalName).toLowerCase() || '.pdf';
      const base = safeBase(item.originalName) || 'documento';
      const storedName = `${Date.now()}_${crypto.randomBytes(4).toString('hex')}_${base}${ext}`;
      const absNew = path.join(clientDir, storedName);
      fs.writeFileSync(absNew, edited);
      const oldStored = item.storedPath;
      await db.update(mediaFiles).set({
        storedPath: path.relative(UPLOADS_DIR, absNew),
        sizeBytes: edited.length
      }).where(eq(mediaFiles.id, id));
      setAsideFiles([oldStored]);
      dropThumbnails(id);
      const updated = await db.select().from(mediaFiles).where(eq(mediaFiles.id, id)).limit(1);
      res.json({ file: updated[0], mode });
      return;
    }

    const origBase = path.basename(item.originalName, path.extname(item.originalName));
    const newOrigName = `${origBase}_modificato.pdf`;
    const storedName = `${Date.now()}_${crypto.randomBytes(4).toString('hex')}_${safeBase(newOrigName)}.pdf`;
    const absNew = path.join(clientDir, storedName);
    fs.writeFileSync(absNew, edited);
    const inserted = await db.insert(mediaFiles).values({
      clientId: item.clientId,
      supplyPointId: item.supplyPointId,
      contractId: item.contractId,
      category: b.category || item.category,
      originalName: newOrigName,
      storedPath: path.relative(UPLOADS_DIR, absNew),
      mimeType: 'application/pdf',
      sizeBytes: edited.length,
      notes: item.notes ? `${item.notes} (modificato)` : 'Copia modificata in anteprima',
      uploadedByUserId: req.user!.id,
      createdAt: now
    }).returning();
    res.status(201).json({ file: inserted[0], mode });
  } catch (err) {
    next(err);
  }
});

/** Unisce PDF e immagini del cliente nell'ordine scelto e con selezione/rimozione pagine. */
mediaRouter.post('/client/:clientId/merge', async (req, res, next) => {
  try {
    const clientId = parseInt(req.params.clientId, 10);
    if (isNaN(clientId)) { res.status(400).json({ error: 'ID non valido' }); return; }
    const client = await assertClientAccess(clientId, req.user!);
    if (!client) { res.status(403).json({ error: 'Cliente non trovato o accesso negato' }); return; }

    const b = req.body || {};
    const specs = Array.isArray(b.items) ? b.items as Array<{ mediaId: number; pages?: number[] }> : [];
    if (specs.length === 0) throw new HttpError(400, 'Seleziona almeno un allegato.');

    const allClientMedia = await db.select().from(mediaFiles).where(eq(mediaFiles.clientId, clientId));
    const byId = new Map(allClientMedia.map((m) => [m.id, m]));
    const mergeInputs: Array<{ absPath: string; mimeType: string; originalName: string; pages?: number[] }> = [];
    for (const s of specs) {
      const m = byId.get(Number(s.mediaId));
      if (!m) throw new HttpError(404, `Allegato #${s.mediaId} non trovato per questo cliente.`);
      const fp = resolveStoredFile(m);
      if (!fp) throw new HttpError(404, `File "${m.originalName}" non trovato sul disco.`);
      mergeInputs.push({ absPath: fp, mimeType: m.mimeType, originalName: m.originalName, pages: s.pages });
    }

    const { bytes, pageCount } = await mergeMediaToSinglePdf(mergeInputs);
    const rawName = String(b.fileName || `Fascicolo_${client.displayName}`).trim().replace(/\.pdf$/i, '');
    const safeOut = `${safeBase(rawName) || 'fascicolo'}.pdf`;

    if (b.downloadOnly) {
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', contentDisposition('attachment', safeOut));
      res.setHeader('X-Page-Count', String(pageCount));
      res.send(Buffer.from(bytes));
      return;
    }

    const clientDir = path.join(UPLOADS_DIR, String(clientId));
    fs.mkdirSync(clientDir, { recursive: true });
    const storedName = `${Date.now()}_${crypto.randomBytes(4).toString('hex')}_${safeBase(safeOut)}.pdf`;
    const absOut = path.join(clientDir, storedName);
    fs.writeFileSync(absOut, bytes);
    const now = new Date().toISOString();
    const contractId = b.contractId ? assertContractOfClient(Number(b.contractId), clientId) : null;
    const inserted = await db.insert(mediaFiles).values({
      clientId,
      supplyPointId: null,
      contractId,
      category: b.category || 'ALTRO',
      originalName: safeOut,
      storedPath: path.relative(UPLOADS_DIR, absOut),
      mimeType: 'application/pdf',
      sizeBytes: bytes.length,
      notes: `PDF unico (${mergeInputs.length} file, ${pageCount} pagine)`,
      uploadedByUserId: req.user!.id,
      createdAt: now
    }).returning();

    res.status(201).json({ file: inserted[0], pageCount });
  } catch (err) {
    next(err);
  }
});

/** Copia un documento dall'archivio Modulistica (es. CTE Evergreen) nella scheda/pratica cliente. */
mediaRouter.post('/client/:clientId/attach-modulistica', async (req, res, next) => {
  try {
    const clientId = parseInt(req.params.clientId, 10);
    if (isNaN(clientId)) { res.status(400).json({ error: 'ID non valido' }); return; }
    const client = await assertClientAccess(clientId, req.user!);
    if (!client) { res.status(403).json({ error: 'Cliente non trovato o accesso negato' }); return; }

    const b = req.body || {};
    const modulisticaItemId = Number(b.modulisticaItemId);
    if (!modulisticaItemId) throw new HttpError(400, 'Documento di modulistica obbligatorio.');
    const contractId = b.contractId ? assertContractOfClient(Number(b.contractId), clientId) : null;
    const supplyPointId = b.supplyPointId ? assertSupplyPointOfClient(Number(b.supplyPointId), clientId) : null;

    const result = await copyModulisticaToClientMedia({
      modulisticaItemId,
      clientId,
      contractId,
      supplyPointId,
      category: b.category || undefined,
      userId: req.user!.id,
      autoPrefill: b.autoPrefill !== false,
      notes: b.notes || null
    });
    const rows = await db.select().from(mediaFiles).where(eq(mediaFiles.id, result.mediaId)).limit(1);
    res.status(201).json({ file: rows[0], filledCount: result.filledCount });
  } catch (err) {
    next(err);
  }
});

/** Marca una PDA o CTE da firmare come «firmata» (conservando eventuale copia precompilata per storico se `keepCopy`). */
mediaRouter.post('/:id/mark-signed', async (req, res, next) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (isNaN(id)) { res.status(400).json({ error: 'ID non valido' }); return; }
    const rows = await db.select().from(mediaFiles).where(eq(mediaFiles.id, id)).limit(1);
    if (rows.length === 0) { res.status(404).json({ error: 'File non trovato' }); return; }
    const item = rows[0];
    const client = await assertClientAccess(item.clientId, req.user!);
    if (!client) { res.status(403).json({ error: 'Accesso negato' }); return; }

    const targetCategory = item.category === 'CTE_PRECOMPILATA'
      ? 'CTE_FIRMATA'
      : item.category === 'PDA_PRECOMPILATA'
        ? 'PDA_FIRMATA'
        : (req.body?.category || item.category);
    const now = new Date().toISOString();
    const keepCopy = req.body?.keepCopy !== false;

    if (keepCopy && targetCategory !== item.category) {
      const srcPath = resolveStoredFile(item);
      if (!srcPath) throw new HttpError(404, 'File originale non trovato.');
      const clientDir = path.join(UPLOADS_DIR, String(item.clientId));
      const ext = path.extname(item.originalName).toLowerCase() || '.pdf';
      const base = path.basename(item.originalName, ext);
      const signedName = `${base}_firmata${ext}`;
      const storedName = `${Date.now()}_${crypto.randomBytes(4).toString('hex')}_${safeBase(signedName)}${ext}`;
      const absDest = path.join(clientDir, storedName);
      fs.copyFileSync(srcPath, absDest);
      const inserted = await db.insert(mediaFiles).values({
        clientId: item.clientId,
        supplyPointId: item.supplyPointId,
        contractId: item.contractId,
        category: targetCategory,
        originalName: signedName,
        storedPath: path.relative(UPLOADS_DIR, absDest),
        mimeType: item.mimeType,
        sizeBytes: item.sizeBytes,
        notes: 'Versione marcata come firmata (copia precompilata conservata in storico)',
        uploadedByUserId: req.user!.id,
        createdAt: now
      }).returning();
      await db.insert(timelineEvents).values({
        clientId: item.clientId,
        supplyPointId: item.supplyPointId,
        contractId: item.contractId,
        eventDate: localDayOf(now),
        eventType: 'NOTA',
        title: `Documento marcato come firmato: ${signedName}`,
        documentRef: signedName,
        createdByUserId: req.user!.id,
        createdAt: now
      });
      res.status(201).json({ file: inserted[0], keptOriginal: true });
      return;
    }

    await db.update(mediaFiles).set({ category: targetCategory }).where(eq(mediaFiles.id, id));
    const updated = await db.select().from(mediaFiles).where(eq(mediaFiles.id, id)).limit(1);
    res.json({ file: updated[0], keptOriginal: false });
  } catch (err) {
    next(err);
  }
});
