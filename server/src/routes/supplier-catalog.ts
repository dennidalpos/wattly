import { Router } from 'express';
import multer from 'multer';
import { requireAuth, requirePermission } from '../middleware/auth.js';
import { work } from '../services/system/jobs.js';
import { CATALOG_FILE_MAX, downloadCatalog, readCatalog, saveCatalog, searchCatalog } from '../services/suppliers/supplier-catalog.js';

/** Elenco ufficiale dei venditori: lo cerca chiunque, lo aggiorna chi gestisce i fornitori. */
export const supplierCatalogRouter = Router();
supplierCatalogRouter.use(requireAuth);
const upload = multer({ defParamCharset: 'utf8', storage: multer.memoryStorage(), limits: { fileSize: CATALOG_FILE_MAX, files: 2 } });

supplierCatalogRouter.get('/', (req, res) => { res.json(searchCatalog(String(req.query.q || '').slice(0, 100))); });

supplierCatalogRouter.post('/download', requirePermission('suppliers.manage'), (req, res) =>
  work(req, res, { kind: 'supplier-catalog', holdsRestart: true }, async () => { await downloadCatalog(); return searchCatalog(''); }));

supplierCatalogRouter.post('/upload', requirePermission('suppliers.manage'), upload.array('files', 2), async (req, res) => {
  const files = (req.files as Express.Multer.File[] | undefined) ?? [];
  if (!files.length) { res.status(400).json({ error: 'Nessun file ricevuto' }); return; }
  saveCatalog(await Promise.all(files.map((f) => readCatalog(f.originalname, f.buffer))));
  res.json(searchCatalog(''));
});
