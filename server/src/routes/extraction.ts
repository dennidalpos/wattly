// API "Nuovo cliente da bolletta": lettura di una bolletta caricata e creazione del cliente dai dati confermati (5B.2).
// Fase 33: tolte la revisione delle proposte sui documenti importati e la scansione dell'archivio.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Router } from 'express';
import multer from 'multer';
import { sqlite, UPLOADS_DIR } from '../db/connection.js';
import { canAccessAll, requireAuth, resolveAssignee } from '../middleware/auth.js';
import { FIELD_LABELS } from '../services/doc-extract.js';
import { analyzeDocument, findDuplicates, suggestFromAnalysis } from '../services/extraction.js';
import { pickClientFields } from './clients.js';
import { checkClientIdentity, checkSupplyCode, normalizeClientFields } from '../services/client-identity.js';

export const extractionRouter = Router();
extractionRouter.use(requireAuth);

const memUpload = multer({
  defParamCharset: 'utf8', // nomi dei file con accenti
  storage: multer.memoryStorage(),
  limits: { fileSize: 25 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    if (!['.pdf', '.jpg', '.jpeg', '.png', '.heic', '.bmp', '.webp'].includes(ext)) {
      cb(new Error(`Formato non supportato: ${ext}`));
      return;
    }
    cb(null, true);
  }
});

// 5B.2 — lettura di una bolletta (o C.I.) caricata, senza salvare nulla
extractionRouter.post('/analyze', memUpload.single('file'), async (req, res, next) => {
  try {
    const f = req.file;
    if (!f) { res.status(400).json({ error: 'File mancante' }); return; }
    const ext = path.extname(f.originalname).toLowerCase();
    let analysis: Awaited<ReturnType<typeof analyzeDocument>> | null = null;
    try {
      analysis = await analyzeDocument(new Uint8Array(f.buffer), ext);
    } catch (e) {
      // PDF difettoso: errore come prima. Una foto che non si legge si può comunque archiviare compilando a mano
      if (ext === '.pdf') throw e;
      console.warn('[OCR] Document not read:', (e as Error).message);
    }
    if (!analysis || analysis.isScan) {
      res.json({ isScan: true, analysis, suggestion: null, duplicates: [], message: 'Il testo non si legge: compilare i dati a mano guardando il documento, o riprovare con una foto più nitida.' });
      return;
    }
    const suggestion = suggestFromAnalysis(analysis);
    const user = req.user!;
    const dups = findDuplicates(suggestion).map((d) => {
      const visible = canAccessAll(user) || d.agentId === user.id;
      return { clientId: visible ? d.clientId : null, displayName: visible ? d.displayName : 'Cliente di un altro agente', reason: d.reason };
    });
    res.json({ isScan: false, analysis, suggestion, duplicates: dups, labels: FIELD_LABELS });
  } catch (err) {
    next(err);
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
    const hasName = String(body.cognome || '').trim() || String(body.ragioneSociale || '').trim() || String(body.displayName || '').trim();
    if (!hasName) { res.status(400).json({ error: 'Indicare almeno cognome/nome o ragione sociale' }); return; }
    const now = new Date().toISOString();
    const assignedAgentId = resolveAssignee(user, payload.assignedAgentId);
    const fields = normalizeClientFields(pickClientFields(body, true));
    checkClientIdentity(fields, { user });

    const cols: string[] = ['assigned_agent_id', 'client_type', 'display_name', 'created_at', 'updated_at'];
    const vals: unknown[] = [assignedAgentId, (fields.clientType as string) || 'PRIVATE', fields.displayName as string, now, now];
    const snake = (k: string) => k.replace(/[A-Z]/g, (m) => '_' + m.toLowerCase());
    for (const [k, v] of Object.entries(fields)) {
      if (['clientType', 'displayName'].includes(k)) continue;
      cols.push(snake(k));
      vals.push(typeof v === 'boolean' ? (v ? 1 : 0) : (v as string | number | null));
    }

    // POD/PDR: formato controllato prima di creare la scheda. Un codice già in un'altra scheda è ammesso
    // (voltura/subentro): la pagina mostra già i possibili doppioni prima del salvataggio.
    for (const sp of payload.supplyPoints || []) checkSupplyCode(sp.code, sp.commodity === 'GAS' ? 'GAS' : 'LUCE', { user, clientId: 0, confirmed: true });

    let clientId = 0;
    let mediaId: number | null = null;
    const spCreated: number[] = [];
    sqlite.exec('BEGIN');
    try {
      const info = sqlite
        .prepare(`INSERT INTO clients (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`)
        .run(...(vals as Array<string | number | null>));
      clientId = Number(info.lastInsertRowid);
      for (const sp of payload.supplyPoints || []) {
        const code = String(sp.code || '').replace(/\s+/g, '').toUpperCase();
        if (!code) continue;
        const oneOf = (v: unknown, values: string[]) => (values.includes(String(v)) ? String(v) : null);
        const num = (v: unknown) => (v === '' || v === null || v === undefined || isNaN(Number(v)) ? null : Number(v));
        const r = sqlite
          .prepare(
            `INSERT INTO supply_points (client_id, commodity, code, indirizzo_uguale_principale, via, civico, cap, comune, provincia, tipologia_cliente, mercato_attuale,
               fornitore_attuale, distributore, potenza_impegnata_kw, potenza_disponibile_kw, consumo_annuo, gas_remi, gas_matricola, gas_classe_calibro,
               tensione, fasi, opzione_tariffaria, codice_uso, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .run(
            clientId, sp.commodity === 'GAS' ? 'GAS' : 'LUCE', code, sp.via ? 0 : 1, (sp.via as string) || null, (sp.civico as string) || null,
            (sp.cap as string) || null, (sp.comune as string) || null, sp.provincia ? String(sp.provincia).toUpperCase() : null,
            (sp.tipologiaCliente as string) || null, (sp.mercatoAttuale as string) || 'LIBERO', (sp.fornitoreAttuale as string) || null,
            (sp.distributore as string) || null, num(sp.potenzaImpegnataKw), num(sp.potenzaDisponibileKw), num(sp.consumoAnnuo),
            (sp.gasRemi as string) || null, (sp.gasMatricola as string) || null, (sp.gasClasseCalibro as string) || null,
            oneOf(sp.tensione, ['BT_230', 'BT_400', 'MT']), oneOf(sp.fasi, ['MONOFASE', 'TRIFASE']),
            oneOf(sp.opzioneTariffaria, ['MONORARIA', 'BIORARIA', 'MULTIORARIA']), String(sp.codiceUso || '').trim().toUpperCase() || null, now, now
          );
        spCreated.push(Number(r.lastInsertRowid));
      }
      if (req.file) {
        const dir = path.join(UPLOADS_DIR, String(clientId));
        fs.mkdirSync(dir, { recursive: true });
        const ext = path.extname(req.file.originalname).toLowerCase();
        const safeBase = path.basename(req.file.originalname, ext).replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 60);
        const stored = path.join(dir, `${Date.now()}_${crypto.randomBytes(4).toString('hex')}_${safeBase}${ext}`);
        fs.writeFileSync(stored, req.file.buffer);
        const commodities = new Set((payload.supplyPoints || []).map((s) => (s.commodity === 'GAS' ? 'GAS' : 'LUCE')));
        const category = String(req.body?.category || (commodities.size === 1 && commodities.has('GAS') ? 'BOLLETTA_GAS' : commodities.size ? 'BOLLETTA_LUCE' : 'ALTRO'));
        const m = sqlite
          .prepare(
            `INSERT INTO media_files (client_id, supply_point_id, category, original_name, stored_path, mime_type, size_bytes, uploaded_by_user_id, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .run(clientId, spCreated.length === 1 ? spCreated[0] : null, category, req.file.originalname, path.relative(UPLOADS_DIR, stored), req.file.mimetype || 'application/octet-stream', req.file.size, user.id, now);
        mediaId = Number(m.lastInsertRowid);
      }
      sqlite
        .prepare("INSERT INTO timeline_events (client_id, event_date, event_type, title, description, document_ref, created_by_user_id, created_at) VALUES (?, ?, 'NOTA', ?, ?, ?, ?, ?)")
        .run(clientId, now.slice(0, 10), 'Creazione scheda cliente da documento', `Cliente creato da ${user.fullName} con la lettura assistita del documento${req.file ? ` "${req.file.originalname}"` : ''} (${spCreated.length} utenze).`, req.file?.originalname || null, user.id, now);
      sqlite.exec('COMMIT');
    } catch (e) {
      sqlite.exec('ROLLBACK');
      throw e;
    }
    res.status(201).json({ clientId, supplyPoints: spCreated.length, mediaId });
  } catch (err) {
    next(err);
  }
});
