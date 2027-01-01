// API "Nuovo cliente da bolletta": lettura di una bolletta caricata e creazione del cliente dai dati confermati (5B.2).
// Fase 33: tolte la revisione delle proposte sui documenti importati e la scansione dell'archivio.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Router } from 'express';
import multer from 'multer';
import { sqlite, UPLOADS_DIR } from '../db/connection.js';
import { safeFileType } from '../middleware/security.js';
import { canAccessAll, HttpError, requireAuth, resolveAssignee } from '../middleware/auth.js';
import { viewerOf } from '../services/clients/data-scope.js';
import { FIELD_LABELS } from '../services/documents/doc-extract.js';
import { heicPreview } from '../services/files/heic-preview.js';
import { analyzeDocument, findDuplicates, suggestFromAnalysis } from '../services/documents/extraction.js';
import type { OcrProgress } from '../services/documents/ocr.js';
import { work } from '../services/system/jobs.js';
import { pickClientFields } from './clients.js';
import { readSupplyFields } from './supply-points.js';
import { checkClientIdentity, checkSupplyCode, normalizeClientFields } from '../services/clients/client-identity.js';
import { ID_COPY_CATEGORIES } from '../../../shared/src/issues.js';
import { localDayOf } from '../../../shared/src/local-day.js';
import { formatStandardMediaName, isValidMediaCategory } from '../../../shared/src/media-naming.js';

export const extractionRouter = Router();
extractionRouter.use(requireAuth);

const MAX_FILE_BYTES = 25 * 1024 * 1024;

const memUpload = multer({
  defParamCharset: 'utf8', // nomi dei file con accenti
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_FILE_BYTES },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    if (!['.pdf', '.jpg', '.jpeg', '.png', '.heic', '.bmp', '.webp'].includes(ext)) {
      cb(new HttpError(400, `Formato non supportato: ${ext || 'senza estensione'}`));
      return;
    }
    cb(null, true);
  }
});

/** Solo foto HEIC, rifiutate le altre prima di riceverle; che lo siano davvero lo controlla la conversione. */
const heicUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_FILE_BYTES, files: 1 },
  fileFilter: (_req, file, cb) => {
    if (path.extname(file.originalname).toLowerCase() !== '.heic') cb(new HttpError(415, 'Anteprima convertita solo per le foto HEIC'));
    else cb(null, true);
  }
});

/** Letture in corso, per dire a chi aspetta a che punto sono: chiave = utente e codice scelto dalla pagina. */
const readings = new Map<string, OcrProgress>();
const readingKey = (userId: number, id: unknown) => `${userId}:${String(id || '').slice(0, 64)}`;

extractionRouter.get('/progress/:id', (req, res) => {
  res.json({ progress: readings.get(readingKey(req.user!.id, req.params.id)) || null });
});

// 5B.2 — lettura di una bolletta (o C.I.) caricata, senza salvare nulla
extractionRouter.post('/analyze', memUpload.single('file'), async (req, res) => {
  const key = req.body?.readId ? readingKey(req.user!.id, req.body.readId) : null;
  const f = req.file;
  if (!f) { res.status(400).json({ error: 'File mancante' }); return; }
  const user = req.user!;
  const ext = path.extname(f.originalname).toLowerCase();
  const resume = { category: String(req.body?.category || '').slice(0, 40), customLabel: String(req.body?.customLabel || '').slice(0, 120) };
  // Altro file scelto, o lettura fermata: non fa aspettare i documenti degli altri
  await work(req, res, { kind: 'document-read', about: f.originalname, stoppable: true, resume }, async (c) => {
    // Chi riprende da un'altra pagina ritrova anche il documento
    c.file({ name: f.originalname, data: f.buffer });
    try {
      let analysis: Awaited<ReturnType<typeof analyzeDocument>> | null = null;
      try {
        analysis = await analyzeDocument(new Uint8Array(f.buffer), ext, {}, { signal: c.signal, onProgress: (p) => { if (key) readings.set(key, p); if (p.ahead === 0) c.progress(p.page, p.pages); } });
      } catch (e) {
        // PDF difettoso: errore come prima. Una foto che non si legge si può comunque archiviare compilando a mano
        if (c.signal.aborted || ext === '.pdf') throw e;
        console.warn('[OCR] Document not read:', (e as Error).message);
      }
      if (!analysis || analysis.isScan) {
        return { isScan: true, analysis, suggestion: null, duplicates: [], message: 'Il testo non si legge: compilare i dati a mano guardando il documento, o riprovare con una foto più nitida.' };
      }
      const suggestion = suggestFromAnalysis(analysis);
      const duplicates = findDuplicates(suggestion).map((d) => {
        const visible = canAccessAll(user) || d.agentId === user.id;
        return { clientId: visible ? d.clientId : null, displayName: visible ? d.displayName : 'Cliente di un altro agente', reason: d.reason };
      });
      return { isScan: false, analysis, suggestion, duplicates, labels: FIELD_LABELS };
    } finally {
      if (key) readings.delete(key);
    }
  });
});

/** Foto HEIC appena scelta, non ancora archiviata: JPEG da mostrare accanto ai dati letti. Non si salva nulla. */
extractionRouter.post('/preview', heicUpload.single('file'), async (req, res, next) => {
  const left = new AbortController();
  res.on('close', () => left.abort());
  try {
    if (!req.file) { res.status(400).json({ error: 'File mancante' }); return; }
    const jpeg = await heicPreview(req.file.buffer, { signal: left.signal });
    res.setHeader('Content-Type', 'image/jpeg');
    res.setHeader('Content-Disposition', 'inline; filename="anteprima.jpg"');
    res.setHeader('Cache-Control', 'private, no-store');
    res.end(jpeg);
  } catch (err) {
    if (!left.signal.aborted) next(err); // pagina chiusa o altro file scelto: nessuno a cui rispondere
  }
});

// 5B.2 — crea cliente + utenze dai dati confermati e archivia il documento nel fascicolo
extractionRouter.post('/create-client', memUpload.single('file'), async (req, res, next) => {
  try {
    const user = req.user!;
    let payload: { client?: Record<string, unknown>; supplyPoints?: Array<Record<string, unknown>>; assignedAgentId?: number };
    try {
      payload = JSON.parse(String(req.body?.data || '{}'));
    } catch {
      res.status(400).json({ error: 'Dati non validi' });
      return;
    }
    const body = payload.client || {};
    const now = new Date().toISOString();
    const assignedAgentId = resolveAssignee(user, payload.assignedAgentId || viewerOf(req).id);
    const fields = normalizeClientFields(pickClientFields(body, true));
    checkClientIdentity(fields, { user });
    // Il consenso si dichiara: se non arriva, non c'è (il valore di base della tabella è 1)
    fields.consensoPrivacy ??= false;

    const cols: string[] = ['assigned_agent_id', 'client_type', 'display_name', 'created_at', 'updated_at'];
    const vals: unknown[] = [assignedAgentId, (fields.clientType as string) || 'PRIVATE', fields.displayName as string, now, now];
    const snake = (k: string) => k.replace(/[A-Z]/g, (m) => '_' + m.toLowerCase());
    for (const [k, v] of Object.entries(fields)) {
      if (['clientType', 'displayName'].includes(k)) continue;
      cols.push(snake(k));
      vals.push(typeof v === 'boolean' ? (v ? 1 : 0) : (v as string | number | null));
    }

    // Utenze controllate come nella scheda, prima di scrivere. Un codice già in un'altra scheda è ammesso
    // (voltura/subentro): la pagina mostra già i possibili doppioni prima del salvataggio.
    const oneOf = (v: unknown, values: string[]) => (values.includes(String(v)) ? String(v) : null);
    const supplies = (payload.supplyPoints || []).map((sp, i) => {
      try {
        const commodity = sp.commodity === 'GAS' ? 'GAS' : 'LUCE';
        const code = checkSupplyCode(sp.code, commodity, { user, clientId: 0, confirmed: true });
        const read = readSupplyFields(sp, null) as Record<string, string | number | boolean | null>;
        return {
          ...read, commodity, code,
          mercatoAttuale: read.mercatoAttuale || 'LIBERO',
          tensione: oneOf(read.tensione, ['BT_230', 'BT_400', 'MT']),
          fasi: oneOf(read.fasi, ['MONOFASE', 'TRIFASE']),
          opzioneTariffaria: oneOf(read.opzioneTariffaria, ['MONORARIA', 'BIORARIA', 'MULTIORARIA']),
          indirizzoUgualePrincipale: !read.via
        } as Record<string, string | number | boolean | null>;
      } catch (e) {
        if (e instanceof HttpError) throw new HttpError(e.status, `Fornitura ${i + 1}: ${e.message}`, { ...e.details, field: 'supplyPoints' });
        throw e;
      }
    });

    let clientId = 0;
    let mediaId: number | null = null;
    let stored = '';
    const spCreated: number[] = [];
    sqlite.exec('BEGIN');
    try {
      const info = sqlite
        .prepare(`INSERT INTO clients (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`)
        .run(...(vals as Array<string | number | null>));
      clientId = Number(info.lastInsertRowid);
      for (const sp of supplies) {
        const keys = Object.keys(sp);
        const r = sqlite
          .prepare(`INSERT INTO supply_points (client_id, ${keys.map(snake).join(', ')}, created_at, updated_at) VALUES (${Array(keys.length + 3).fill('?').join(', ')})`)
          .run(clientId, ...keys.map((k) => (typeof sp[k] === 'boolean' ? Number(sp[k]) : (sp[k] as string | number | null))), now, now);
        spCreated.push(Number(r.lastInsertRowid));
      }
      if (req.file) {
        const rawCategory = String(req.body?.category || '').trim();
        const customLabel = String(req.body?.customLabel || '').trim();
        if (rawCategory && !isValidMediaCategory(rawCategory)) {
          throw new HttpError(400, `Tipo di documento non valido: ${rawCategory}`);
        }
        const commodities = new Set((payload.supplyPoints || []).map((s) => (s.commodity === 'GAS' ? 'GAS' : 'LUCE')));
        const category = rawCategory || (commodities.size === 1 && commodities.has('GAS') ? 'BOLLETTA_GAS' : commodities.size ? 'BOLLETTA_LUCE' : 'ALTRO');
        const finalName = formatStandardMediaName(category, customLabel, req.file.originalname);
        const dir = path.join(UPLOADS_DIR, String(clientId));
        fs.mkdirSync(dir, { recursive: true });
        const ext = path.extname(finalName).toLowerCase();
        const safeBase = path.basename(finalName, ext).replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 60);
        stored = path.join(dir, `${Date.now()}_${crypto.randomBytes(4).toString('hex')}_${safeBase}${ext}`);
        fs.writeFileSync(stored, req.file.buffer);
        const m = sqlite
          .prepare(
            `INSERT INTO media_files (client_id, supply_point_id, category, original_name, stored_path, mime_type, size_bytes, uploaded_by_user_id, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          // Un documento d'identità (anche la tessera sanitaria) è del cliente, non di una fornitura
          .run(clientId, spCreated.length === 1 && ![...ID_COPY_CATEGORIES, 'TESSERA_SANITARIA'].includes(category) ? spCreated[0] : null, category, finalName, path.relative(UPLOADS_DIR, stored), safeFileType(finalName).type, req.file.size, user.id, now);
        mediaId = Number(m.lastInsertRowid);
        sqlite
          .prepare("INSERT INTO timeline_events (client_id, event_date, event_type, title, description, document_ref, created_by_user_id, created_at) VALUES (?, ?, 'NOTA', ?, ?, ?, ?, ?)")
          .run(clientId, localDayOf(now), 'Creazione scheda cliente da documento', `Cliente creato da ${user.fullName} con la lettura assistita del documento "${finalName}" (${spCreated.length} forniture).`, finalName, user.id, now);
      } else {
        sqlite
          .prepare("INSERT INTO timeline_events (client_id, event_date, event_type, title, description, document_ref, created_by_user_id, created_at) VALUES (?, ?, 'NOTA', ?, ?, ?, ?, ?)")
          .run(clientId, localDayOf(now), 'Creazione scheda cliente da documento', `Cliente creato da ${user.fullName} con la lettura assistita del documento (${spCreated.length} forniture).`, null, user.id, now);
      }
      sqlite.exec('COMMIT');
    } catch (e) {
      sqlite.exec('ROLLBACK');
      if (stored) fs.rmSync(stored, { force: true });
      throw e;
    }
    res.status(201).json({ clientId, supplyPoints: spCreated.length, mediaId });
  } catch (err) {
    next(err);
  }
});
