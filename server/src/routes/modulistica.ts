import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Router, type Request, type Response } from 'express';
import multer from 'multer';
import { MODULISTICA_DIR, sqlite } from '../db/connection.js';
import { LIKE_TEXT, likeContains } from '../db/like.js';
import { HttpError, requireAuth, requirePermission } from '../middleware/auth.js';
import { contentDisposition, safeFileType } from '../middleware/security.js';
import { computeOfferStatus, cteExpired } from '../services/documents/offer-status.js';
import { dayOrNull } from '../services/documents/form-dates.js';
import { documentFilter, documentOrigin, scopeOf, viewerOf } from '../services/clients/data-scope.js';
import { assertDocumentVisible, assertSupplierVisible, availableDocument, visibleDocument } from '../services/modules/module-scope.js';
import { DOCUMENT_EXTS, fileInside, safeBase } from '../services/files/stored-files.js';
import { usesOf } from '../services/files/folder-cleanup.js';
import { dropThumbnails, hasThumbnail, thumbnail } from '../services/files/thumbnails.js';
import { localDayOf } from '../../../shared/src/local-day.js';

export const modulisticaRouter = Router();
modulisticaRouter.use(requireAuth);

const modStorage = multer.diskStorage({
  destination: (req, _file, cb) => {
    // Mai solo punti: ".." uscirebbe dalla cartella della modulistica
    const slug = String(req.body?.supplierSlug || 'generale').replace(/[^a-zA-Z0-9._-]/g, '_').replace(/^\.+/, '_');
    const dir = path.join(MODULISTICA_DIR, slug);
    fs.mkdirSync(dir, { recursive: true });
    cb(null, dir);
  },
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    cb(null, `${Date.now()}_${crypto.randomBytes(3).toString('hex')}_${safeBase(file.originalname)}${ext}`);
  }
});

const modUpload = multer({
  defParamCharset: 'utf8', // nomi dei file con accenti
  storage: modStorage,
  limits: { fileSize: 25 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    if (!DOCUMENT_EXTS.has(ext)) {
      cb(new HttpError(400, `Formato documento non supportato: ${ext || 'senza estensione'}`));
      return;
    }
    cb(null, true);
  }
});

interface ModulisticaDbRow {
  id: number;
  supplier_label: string;
  supplier_slug: string | null;
  folder_path: string;
  file_name: string;
  category: string;
  file_type: string | null;
  size_kb: number;
  updated_date: string | null;
  created_date: string | null;
  expiry_date: string | null;
  offer_status: string;
  is_local: number;
  local_path: string | null;
  box_url: string | null;
  portal_id: number | null;
  removed_at: string | null;
  origin?: string | null;
  synced_at: string;
}

const resolveModulisticaPath = (localPath: string | null): string | null => fileInside(MODULISTICA_DIR, localPath);

/** Elenco offerte CTE valide e scaricate per un fornitore (usato dal menu a tendina in Nuova pratica e Allega CTE). */
modulisticaRouter.get('/cte-options', (req, res) => {
  const supplierId = req.query.supplierId ? Number(req.query.supplierId) : null;
  const supplierSlugParam = String(req.query.supplierSlug || '').trim().toLowerCase();
  const commodity = String(req.query.commodity || '').trim().toUpperCase();
  const includeExpired = req.query.includeExpired === '1';

  let slug = supplierSlugParam;
  if (!slug && supplierId) {
    const sup = sqlite.prepare('SELECT slug FROM suppliers WHERE id = ?').get(supplierId) as { slug: string } | undefined;
    if (sup?.slug) slug = sup.slug.toLowerCase();
  }

  const where: string[] = ["category = 'CTE'", includeExpired ? 'removed_at IS NULL' : availableDocument()];
  const params: Array<string | number> = [];
  if (slug) {
    where.push("LOWER(COALESCE(supplier_slug, '')) = ?");
    params.push(slug);
  }
  const rows = sqlite
    .prepare(
      `SELECT id, supplier_label, supplier_slug, folder_path, file_name, category, file_type,
              expiry_date, offer_status, local_path, portal_id, updated_date, synced_at,
              ${documentOrigin('modulistica_items')} as origin
       FROM modulistica_items
       WHERE ${where.join(' AND ')} AND ${visibleDocument()}${documentFilter(scopeOf(req), viewerOf(req))}
       ORDER BY (CASE WHEN expiry_date IS NULL THEN 1 ELSE 0 END) ASC, expiry_date ASC, synced_at DESC, file_name ASC`
    )
    .all(...params) as unknown as ModulisticaDbRow[];

  const filtered = rows
    .filter((r) => {
      if (!commodity || commodity === 'DUAL') return true;
      const hay = `${r.folder_path || ''} ${r.file_name || ''}`.toUpperCase();
      if (commodity === 'LUCE') return !(/\bGAS\b/.test(hay) && !/\bLUCE\b|\bDUAL\b|\bELETT/.test(hay));
      if (commodity === 'GAS') return !(/\bLUCE\b|\bELETT/.test(hay) && !/\bGAS\b|\bDUAL\b/.test(hay));
      return true;
    })
    .map((r) => ({
      id: r.id,
      fileName: r.file_name,
      folderPath: r.folder_path,
      supplierLabel: r.supplier_label,
      supplierSlug: r.supplier_slug,
      expiryDate: r.expiry_date,
      offerStatus: computeOfferStatus(r.expiry_date, r.offer_status),
      sourceLabel: r.portal_id ? (r.origin || 'Portale') : 'Manuale',
      hasLocalFile: Boolean(resolveModulisticaPath(r.local_path)),
      updatedAt: r.updated_date || r.synced_at
    }));

  res.json({ options: filtered });
});

/** I documenti che si possono usare o, con `storico=1`, solo quelli superati: ritirati dal portale e CTE scadute, ognuno con il suo perché. */
modulisticaRouter.get('/', (req, res) => {
  const history = req.query.storico === '1';
  const reason = String(req.query.reason || '').trim().toUpperCase();
  const supplierSlug = String(req.query.supplierSlug || '').trim().toLowerCase();
  const category = String(req.query.category || '').trim().toUpperCase();
  const statusFilter = String(req.query.status || '').trim().toUpperCase();
  const fileTypeFilter = String(req.query.fileType || '').trim().toUpperCase();
  const q = String(req.query.q || '').trim().toLowerCase();

  const where: string[] = [history ? `NOT ${availableDocument()}` : availableDocument()];
  const params: Array<string | number> = [];
  const inScope = ` AND ${visibleDocument()}${documentFilter(scopeOf(req), viewerOf(req))}`;

  if (supplierSlug) {
    where.push("LOWER(COALESCE(supplier_slug, '')) = ?");
    params.push(supplierSlug);
  }
  if (category) {
    where.push('category = ?');
    params.push(category);
  }
  if (fileTypeFilter) {
    where.push("UPPER(COALESCE(file_type, '')) = ?");
    params.push(fileTypeFilter);
  }
  if (reason === 'RITIRATO') where.push('removed_at IS NOT NULL');
  if (reason === 'SCADUTA') where.push('cte_expired(category, expiry_date)');
  if (q) {
    const like = likeContains(q);
    where.push(`(LOWER(file_name) ${LIKE_TEXT} OR LOWER(folder_path) ${LIKE_TEXT} OR LOWER(supplier_label) ${LIKE_TEXT})`);
    params.push(like, like, like);
  }

  const allRows = sqlite
    .prepare(
      `SELECT *, ${documentOrigin('modulistica_items')} as origin FROM modulistica_items
       WHERE ${where.join(' AND ')}${inScope}
       ORDER BY supplier_label ASC, category ASC, file_name ASC`
    )
    .all(...params) as unknown as ModulisticaDbRow[];

  const mappedAll = allRows.map((r) => {
    const dynamicStatus = computeOfferStatus(r.expiry_date, r.offer_status);
    const localFile = resolveModulisticaPath(r.local_path);
    return {
      id: r.id,
      supplierLabel: r.supplier_label,
      supplierSlug: r.supplier_slug,
      folderPath: r.folder_path,
      fileName: r.file_name,
      category: r.category,
      fileType: r.file_type,
      sizeKb: r.size_kb,
      updatedDate: r.updated_date,
      createdDate: r.created_date,
      expiryDate: r.expiry_date,
      offerStatus: dynamicStatus,
      /** Perché è nello Storico: giorno del ritiro, CTE scaduta, o tutti e due */
      removedDate: r.removed_at && localDayOf(r.removed_at),
      expired: cteExpired(r.category, r.expiry_date),
      isLocal: Boolean(localFile),
      hasThumb: Boolean(localFile && hasThumbnail(localFile)),
      boxUrl: r.box_url,
      origin: r.origin,
      fromPortal: Boolean(r.portal_id || r.box_url),
      syncedAt: r.synced_at
    };
  });

  const bySupplierMap = new Map<string, { supplierLabel: string; supplierSlug: string | null; total: number; expiring30: number }>();
  let valid = 0;
  let expiring30 = 0;

  for (const it of mappedAll) {
    if (it.offerStatus === 'VALIDA') valid++;
    else if (it.offerStatus === 'IN_SCADENZA') expiring30++;

    const key = it.supplierSlug || it.supplierLabel;
    const cur = bySupplierMap.get(key) || {
      supplierLabel: it.supplierLabel,
      supplierSlug: it.supplierSlug,
      total: 0,
      expiring30: 0
    };
    cur.total++;
    if (it.offerStatus === 'IN_SCADENZA') cur.expiring30++;
    bySupplierMap.set(key, cur);
  }

  const items = statusFilter
    ? mappedAll.filter((it) => it.offerStatus === statusFilter)
    : mappedAll;

  const lastLog = sqlite
    .prepare(`SELECT MAX(synced_at) as created_at FROM modulistica_items WHERE portal_id IS NOT NULL AND ${visibleDocument()}`)
    .get() as { created_at: string | null } | undefined;

  // Fornitori presenti nell'archivio (senza filtri): servono al filtro dell'interfaccia insieme al catalogo
  // fornitori, così non c'è un elenco fisso nel codice (D13, 20/12/2026).
  const archiveSuppliers = sqlite
    .prepare(
      `SELECT LOWER(supplier_slug) as slug, MIN(supplier_label) as label FROM modulistica_items
       WHERE ${where[0]} AND COALESCE(supplier_slug, '') <> ''${inScope} GROUP BY LOWER(supplier_slug) ORDER BY 2`
    )
    .all() as Array<{ slug: string; label: string }>;

  // Quanti in ognuna delle due viste, senza i filtri della pagina
  const counts = sqlite
    .prepare(`SELECT COALESCE(SUM(${availableDocument()}), 0) as available, COALESCE(SUM(NOT ${availableDocument()}), 0) as history FROM modulistica_items WHERE 1=1${inScope}`)
    .get();

  res.json({
    items,
    counts,
    suppliers: archiveSuppliers,
    summary: {
      total: mappedAll.length,
      valid,
      expiring30,
      bySupplier: Array.from(bySupplierMap.values())
    },
    lastUpdate: lastLog?.created_at || (mappedAll[0]?.syncedAt ?? null)
  });
});

modulisticaRouter.post('/upload', requirePermission('modulistica.manage'), modUpload.single('file'), (req, res) => {
  if (!req.file) {
    res.status(400).json({ error: 'File obbligatorio' });
    return;
  }
  const supplierSlug = String(req.body?.supplierSlug || '').trim().toLowerCase() || null;
  // Nome dal catalogo fornitori quando il fornitore è censito (D13): niente nomi scritti nell'interfaccia
  const catalogName = supplierSlug
    ? (sqlite.prepare('SELECT name FROM suppliers WHERE LOWER(slug) = ?').get(supplierSlug) as { name: string } | undefined)?.name
    : undefined;
  const supplierLabel = catalogName || String(req.body?.supplierLabel || 'Generale').trim();
  const category = String(req.body?.category || 'CTE').trim().toUpperCase();
  const folderPath = String(req.body?.folderPath || category).trim();
  let expiryDate: string | null;
  try {
    // Con il suo codice o scritto a mano con il suo nome: il documento sparirebbe appena caricato
    if (supplierSlug) assertSupplierVisible('slug', supplierSlug, 'supplierSlug');
    assertSupplierVisible('name', supplierLabel, 'supplierSlug');
    expiryDate = dayOrNull(req.body?.expiryDate, 'expiryDate');
  } catch (e) {
    fs.rmSync(req.file.path, { force: true });
    throw e;
  }
  const offerStatus = computeOfferStatus(expiryDate);
  const ext = path.extname(req.file.originalname).replace('.', '').toUpperCase() || 'FILE';
  const sizeKb = Math.max(1, Math.round(req.file.size / 1024));
  const relPath = path.relative(MODULISTICA_DIR, req.file.path);
  const now = new Date().toISOString();

  const info = sqlite
    .prepare(
      `INSERT INTO modulistica_items
       (supplier_label, supplier_slug, folder_path, file_name, category, file_type, size_kb, updated_date, created_date, expiry_date, offer_status, is_local, local_path, box_url, synced_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, NULL, ?)`
    )
    .run(
      supplierLabel,
      supplierSlug,
      folderPath,
      req.file.originalname,
      category,
      ext,
      sizeKb,
      localDayOf(now),
      localDayOf(now),
      expiryDate,
      offerStatus,
      relPath,
      now
    );

  res.status(201).json({ ok: true, id: Number(info.lastInsertRowid) });
});

/** Documento richiesto e suo file nell'archivio interno; se manca risponde da sé e restituisce null. */
function requestedFile(req: Request, res: Response): { row: ModulisticaDbRow; file: string } | null {
  const id = parseInt(String(req.params.id), 10);
  if (isNaN(id)) { res.status(400).json({ error: 'ID non valido' }); return null; }
  const row = sqlite.prepare('SELECT * FROM modulistica_items WHERE id = ? LIMIT 1').get(id) as ModulisticaDbRow | undefined;
  if (!row) { res.status(404).json({ error: 'Documento modulistica non trovato' }); return null; }
  assertDocumentVisible(id);
  const file = resolveModulisticaPath(row.local_path);
  if (!file) { res.status(404).json({ error: 'File non presente nell\'archivio interno', boxUrl: row.box_url }); return null; }
  return { row, file };
}

/** Apertura nella finestra di anteprima: solo PDF e immagini, dal file salvato qui; il resto si scarica. */
modulisticaRouter.get('/:id/view', (req, res, next) => {
  const found = requestedFile(req, res);
  if (!found) return;
  const { row, file } = found;
  // Tipo dal file salvato, mai dal nome mostrato
  const ft = safeFileType(file);
  res.sendFile(file, { dotfiles: 'allow', headers: { 'Content-Type': ft.type, 'Content-Disposition': contentDisposition(ft.inline ? 'inline' : 'attachment', row.file_name) } }, (err) => { if (err && !res.headersSent) next(err); });
});

/** Prima pagina in piccolo, creata alla prima richiesta. */
modulisticaRouter.get('/:id/thumb', async (req, res, next) => {
  try {
    const found = requestedFile(req, res);
    if (!found) return;
    const thumb = await thumbnail(found.row.id, found.file);
    if (!thumb) { res.status(404).json({ error: 'Miniatura non disponibile per questo documento' }); return; }
    res.sendFile(thumb, { dotfiles: 'allow', headers: { 'Content-Type': 'image/webp', 'Cache-Control': 'private, max-age=86400' } }, (err) => { if (err && !res.headersSent) next(err); });
  } catch (err) {
    next(err);
  }
});

modulisticaRouter.get('/:id/download', (req, res) => {
  const found = requestedFile(req, res);
  if (found) res.download(found.file, found.row.file_name, { dotfiles: 'allow' });
});

modulisticaRouter.delete('/:id', requirePermission('modulistica.manage'), (req, res) => {
  const id = parseInt(String(req.params.id), 10);
  if (isNaN(id)) { res.status(400).json({ error: 'ID non valido' }); return; }
  const row = sqlite.prepare('SELECT * FROM modulistica_items WHERE id = ? LIMIT 1').get(id) as ModulisticaDbRow | undefined;
  if (!row) { res.status(404).json({ error: 'Documento non trovato' }); return; }
  assertDocumentVisible(id);

  const resolved = resolveModulisticaPath(row.local_path);
  // Un'importazione può aver dato lo stesso file a due documenti: lo toglie l'ultimo
  if (resolved && usesOf('modulistica', row.local_path!) <= 1) fs.unlinkSync(resolved);
  dropThumbnails(id);
  sqlite.prepare('DELETE FROM modulistica_items WHERE id = ?').run(id);
  res.json({ ok: true });
});
