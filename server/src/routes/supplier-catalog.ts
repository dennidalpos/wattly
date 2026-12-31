import { Router } from 'express';
import multer from 'multer';
import { HttpError, requireAuth, requirePermission } from '../middleware/auth.js';
import { assertSupplierVisible } from '../services/modules/module-scope.js';
import { work } from '../services/system/jobs.js';
import {
  acknowledgeDivergence,
  applyAuthoritativeData,
  CATALOG_FILE_MAX,
  computeCatalogDivergences,
  downloadCatalog,
  getCatalogScheduleSettings,
  importFromCatalog,
  readCatalog,
  saveCatalog,
  saveCatalogScheduleSettings,
  searchCatalog,
  unacknowledgeDivergence,
  type DivergenceKind
} from '../services/suppliers/supplier-catalog.js';
import { downloadOffers } from '../services/suppliers/portal-offers.js';
import type { CatalogAutoUpdate } from '../services/system/settings.js';

/** Elenco ufficiale dei venditori (Livello 1: fonti autorevoli): consultazione, import, scheduler e divergenze. */
export const supplierCatalogRouter = Router();
supplierCatalogRouter.use(requireAuth);
const upload = multer({ defParamCharset: 'utf8', storage: multer.memoryStorage(), limits: { fileSize: CATALOG_FILE_MAX, files: 2 } });

supplierCatalogRouter.get('/', (req, res) => {
  const commodity = String(req.query.commodity || 'ALL').toUpperCase();
  const status = String(req.query.status || 'ALL').toUpperCase();
  res.json(searchCatalog({
    q: String(req.query.q || '').slice(0, 100),
    page: req.query.page ? Number(req.query.page) : 1,
    pageSize: req.query.pageSize ? Number(req.query.pageSize) : 50,
    commodity: commodity === 'POWER' || commodity === 'GAS' || commodity === 'DUAL' ? commodity : 'ALL',
    status: status === 'ADDED' || status === 'NOT_ADDED' || status === 'NEW' ? status : 'ALL',
    withOffers: req.query.offers === '1',
    source: req.query.source ? String(req.query.source).slice(0, 20) : 'ARERA'
  }));
});

supplierCatalogRouter.post('/download', requirePermission('suppliers.manage'), (req, res) =>
  work(req, res, { kind: 'supplier-catalog', holdsRestart: true }, async () => {
    const run = await downloadCatalog(fetch, 'MANUAL');
    return { run, ...searchCatalog({ pageSize: 50 }) };
  }));

/** Offerte attive dal Portale Offerte: solo a richiesta, mai con l'aggiornamento automatico di ARERA. */
supplierCatalogRouter.post('/offers/download', requirePermission('suppliers.manage'), (req, res) =>
  work(req, res, { kind: 'supplier-offers', holdsRestart: true }, async () => ({ offers: await downloadOffers() })));

supplierCatalogRouter.post('/upload', requirePermission('suppliers.manage'), upload.array('files', 2), async (req, res) => {
  const files = (req.files as Express.Multer.File[] | undefined) ?? [];
  if (!files.length) { res.status(400).json({ error: 'Nessun file ricevuto' }); return; }
  const run = saveCatalog(await Promise.all(files.map((f) => readCatalog(f.originalname, f.buffer))), { trigger: 'UPLOAD' });
  res.json({ run, ...searchCatalog({ pageSize: 50 }) });
});

supplierCatalogRouter.get('/settings', (_req, res) => {
  res.json(getCatalogScheduleSettings());
});

supplierCatalogRouter.put('/settings', requirePermission('suppliers.manage'), (req, res) => {
  const raw = String(req.body?.autoUpdate || '').toUpperCase() as CatalogAutoUpdate;
  res.json(saveCatalogScheduleSettings(raw));
});

supplierCatalogRouter.post('/import', (req, res) => {
  const vats = Array.isArray(req.body?.vats) ? req.body.vats.map((v: unknown) => String(v ?? '')) : [];
  if (!vats.length) throw new HttpError(400, 'Seleziona almeno un venditore dall\'elenco ufficiale.');
  const isActive = req.body?.isActive === undefined ? true : Boolean(req.body.isActive);
  res.status(201).json(importFromCatalog(vats, { id: req.user!.id, fullName: req.user!.fullName }, { isActive }));
});

supplierCatalogRouter.get('/divergences', (req, res) => {
  const includeAcknowledged = req.query.includeAcknowledged === '1' || req.query.includeAcknowledged === 'true';
  const supplierId = req.query.supplierId ? Number(req.query.supplierId) : undefined;
  if (supplierId && !Number.isNaN(supplierId)) assertSupplierVisible('id', supplierId);
  res.json(computeCatalogDivergences({ includeAcknowledged, supplierId: supplierId && !Number.isNaN(supplierId) ? supplierId : undefined }));
});

supplierCatalogRouter.post('/divergences/ack', requirePermission('suppliers.manage'), (req, res) => {
  const supplierId = Number(req.body?.supplierId);
  const kind = String(req.body?.kind || '') as DivergenceKind;
  const fingerprint = String(req.body?.fingerprint || '');
  const note = typeof req.body?.note === 'string' ? req.body.note : null;
  if (!supplierId) throw new HttpError(400, 'Fornitore non valido.');
  assertSupplierVisible('id', supplierId);
  acknowledgeDivergence(supplierId, kind, fingerprint, req.user!.id, note);
  res.json({ ok: true });
});

supplierCatalogRouter.delete('/divergences/ack', requirePermission('suppliers.manage'), (req, res) => {
  const supplierId = Number(req.body?.supplierId ?? req.query.supplierId);
  const kind = String(req.body?.kind ?? req.query.kind ?? '') as DivergenceKind;
  if (!supplierId) throw new HttpError(400, 'Fornitore non valido.');
  assertSupplierVisible('id', supplierId);
  unacknowledgeDivergence(supplierId, kind);
  res.json({ ok: true });
});

supplierCatalogRouter.post('/divergences/apply', requirePermission('suppliers.manage'), (req, res) => {
  const supplierId = Number(req.body?.supplierId);
  const kind = String(req.body?.kind || '') as DivergenceKind;
  const fields = Array.isArray(req.body?.fields) ? req.body.fields.filter((x: unknown): x is string => typeof x === 'string') : undefined;
  if (!supplierId) throw new HttpError(400, 'Fornitore non valido.');
  assertSupplierVisible('id', supplierId);
  res.json(applyAuthoritativeData(supplierId, kind, { fields }));
});
