import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Router } from 'express';
import { db, MODULISTICA_DIR, sqlite, TEMPLATES_DIR, UPLOADS_DIR } from '../db/connection.js';
import { mediaFiles, timelineEvents } from '../db/schema.js';
import { assertClientAccess, requireAuth } from '../middleware/auth.js';
import { fillPdaTemplate } from '../pda/pda-engine.js';
import { applyOverrides, buildPdaData, contractAffiliation, loadPdaContext, PDA_FIELD_LABELS, pdaAffiliations, type PdaContextOptions } from '../pda/pda-data.js';
import { PDA_TEMPLATES } from '../pda/pda-templates.js';
import type { PdaTemplate } from '../pda/pda-types.js';
import { localDay, localDayOf } from '../../../shared/src/local-day.js';

export const pdaRouter = Router();
pdaRouter.use(requireAuth);

export const PDA_TEMPLATES_DIR = path.join(TEMPLATES_DIR, 'pda');
fs.mkdirSync(PDA_TEMPLATES_DIR, { recursive: true });

/**
 * Restituisce il percorso del PDF base della PDA. Se manca nella cartella dei template,
 * lo recupera dall'archivio Modulistica interno (stesso fornitore e stesso nome file).
 */
export function resolvePdaTemplateFile(t: PdaTemplate): string | null {
  const target = path.join(PDA_TEMPLATES_DIR, t.file);
  if (fs.existsSync(target)) return target;
  const row = sqlite
    .prepare(
      `SELECT local_path FROM modulistica_items
       WHERE supplier_slug = ? AND file_name = ? AND is_local = 1 AND local_path IS NOT NULL
       ORDER BY id DESC LIMIT 1`
    )
    .get(t.supplierSlug, t.sourceFileName) as { local_path: string } | undefined;
  if (!row) return null;
  const src = path.resolve(MODULISTICA_DIR, row.local_path);
  if (!src.startsWith(path.resolve(MODULISTICA_DIR)) || !fs.existsSync(src)) return null;
  fs.copyFileSync(src, target);
  return target;
}

// ---------------------------------------------------------------------------
// Controllo versione (5B.1d): il PDF base della PDA è copiato una volta in templates/pda e calibrato.
// Se la Modulistica (sincronizzata dal portale) contiene una versione diversa dello stesso documento,
// si avvisa: il modulo va ricontrollato/ricalibrato prima di usarlo con il cliente.

export type PdaVersionStatus = 'OK' | 'AGGIORNATA' | 'NUOVA_VERSIONE' | 'NON_PUBBLICATA' | 'NON_VERIFICABILE';
export interface PdaVersionCheck { status: PdaVersionStatus; message: string; newerFileName?: string }

const hashCache = new Map<string, { key: string; hash: string }>();
function fileHash(file: string): string | null {
  try {
    const st = fs.statSync(file);
    const key = `${st.size}:${st.mtimeMs}`;
    const c = hashCache.get(file);
    if (c && c.key === key) return c.hash;
    const hash = crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
    hashCache.set(file, { key, hash });
    return hash;
  } catch {
    return null;
  }
}

/** Nome "senza versione": toglie le date (20261028, 28-10-2026, 2026_10) per riconoscere le edizioni successive. */
function versionlessName(name: string): string {
  return name
    .toLowerCase()
    .replace(/\.pdf$/i, '')
    .replace(/\d{1,4}[-_.]\d{1,2}[-_.]\d{2,4}|\d{6,8}|v\s?\d+(\.\d+)?/g, '#')
    .replace(/[\s_-]+/g, ' ')
    .trim();
}

interface ModRow { file_name: string; local_path: string | null; is_local: number; removed_at: string | null; updated_date: string | null; id: number }

export function checkPdaVersion(t: PdaTemplate): PdaVersionCheck {
  const target = path.join(PDA_TEMPLATES_DIR, t.file);
  if (!fs.existsSync(target)) return { status: 'NON_VERIFICABILE', message: 'PDF base non ancora disponibile.' };
  const rows = sqlite
    .prepare('SELECT id, file_name, local_path, is_local, removed_at, updated_date FROM modulistica_items WHERE supplier_slug = ? ORDER BY id DESC')
    .all(t.supplierSlug) as unknown as ModRow[];
  if (!rows.length) return { status: 'NON_VERIFICABILE', message: 'Nessun documento del fornitore in Modulistica.' };

  const same = rows.filter((r) => r.file_name === t.sourceFileName);
  const live = same.find((r) => !r.removed_at);
  const base = versionlessName(t.sourceFileName);
  const newer = rows.find(
    (r) => !r.removed_at && r.file_name !== t.sourceFileName && /\.pdf$/i.test(r.file_name) && base.includes('#') && versionlessName(r.file_name) === base
  );
  if (newer) {
    return {
      status: 'NUOVA_VERSIONE',
      newerFileName: newer.file_name,
      message: `In Modulistica c'è una versione più recente ("${newer.file_name}"): la PDA precompilata usa ancora "${t.sourceFileName}". Va ricalibrata prima dell'uso.`
    };
  }
  if (live && live.is_local && live.local_path) {
    const src = path.resolve(MODULISTICA_DIR, live.local_path);
    if (src.startsWith(path.resolve(MODULISTICA_DIR)) && fs.existsSync(src)) {
      const a = fileHash(src);
      const b = fileHash(target);
      if (a && b && a !== b) {
        return {
          status: 'AGGIORNATA',
          message: `Il mandante ha pubblicato una versione modificata di "${t.sourceFileName}": la PDA precompilata usa la copia precedente. Va ricontrollata/ricalibrata.`
        };
      }
      return { status: 'OK', message: 'Corrisponde al documento pubblicato in Modulistica.' };
    }
  }
  if (same.length && !live) {
    return { status: 'NON_PUBBLICATA', message: `"${t.sourceFileName}" non è più pubblicato dal mandante: verificare se la PDA è ancora valida.` };
  }
  return { status: 'NON_VERIFICABILE', message: `"${t.sourceFileName}" non è presente nell'archivio Modulistica.` };
}

function templateMeta(t: PdaTemplate) {
  return {
    id: t.id,
    supplierSlug: t.supplierSlug,
    supplierLabel: t.supplierLabel,
    label: t.label,
    segment: t.segment,
    commodities: t.commodities,
    mode: t.mode,
    singleSupplyAddress: Boolean(t.singleSupplyAddress),
    notes: t.notes || [],
    sourceFileName: t.sourceFileName,
    available: Boolean(resolvePdaTemplateFile(t)),
    version: checkPdaVersion(t)
  };
}

function parseSpId(v: unknown): number | null | undefined {
  if (v === undefined || v === '' || v === 'auto') return undefined;
  if (v === null || v === 'none' || v === 0 || v === '0') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : undefined;
}

/** Cosa stampare, dai dati inviati dalla pagina. */
const pdaOptions = (b: Record<string, unknown>, clientId: number, template?: PdaTemplate): PdaContextOptions => ({
  clientId, luceSpId: parseSpId(b.luceSpId), gasSpId: parseSpId(b.gasSpId), template, contractId: b.contractId, affiliation: b.affiliation ? String(b.affiliation) : undefined
});

pdaRouter.get('/templates', (_req, res) => {
  res.json({ templates: PDA_TEMPLATES.map(templateMeta) });
});

pdaRouter.get('/context/:clientId', async (req, res, next) => {
  try {
    const clientId = Number(req.params.clientId);
    const client = await assertClientAccess(clientId, req.user!);
    if (!client) { res.status(404).json({ error: 'Cliente non trovato o accesso negato' }); return; }
    const ctx = loadPdaContext(clientId);
    // Affiliazioni con cui l'agente vende ogni fornitore; quella di una pratica può non essere più tra queste
    const named = (a: { key: string; name: string } | null) => a && { key: a.key, name: a.name };
    const affiliations = Object.fromEntries([...new Set(PDA_TEMPLATES.map((t) => t.supplierSlug))]
      .map((slug) => [slug, pdaAffiliations(client.assignedAgentId, slug, req.user!).map(named)] as const)
      .filter(([, list]) => list.length));
    res.json({
      affiliations,
      client: { id: client.id, displayName: client.displayName, clientType: client.clientType },
      supplyPoints: ctx.supplyPoints.map((s) => ({
        id: s.id, commodity: s.commodity, code: s.code, comune: s.comune, fornitoreAttuale: s.fornitore_attuale
      })),
      contracts: ctx.contracts.slice(0, 30).map((c) => ({
        id: c.id, supplierName: c.supplier_name, supplierSlug: c.supplier_slug, offerName: c.offer_name,
        commodity: c.commodity, supplyPointId: c.supply_point_id, status: c.status, signDate: c.sign_date, affiliation: named(contractAffiliation(c, client.assignedAgentId))
      }))
    });
  } catch (err) {
    next(err);
  }
});

pdaRouter.post('/data', async (req, res, next) => {
  try {
    const b = req.body || {};
    const clientId = Number(b.clientId);
    const client = await assertClientAccess(clientId, req.user!);
    if (!client) { res.status(404).json({ error: 'Cliente non trovato o accesso negato' }); return; }
    const template = PDA_TEMPLATES.find((t) => t.id === b.templateId);
    const ctx = loadPdaContext(clientId);
    const data = buildPdaData(ctx, pdaOptions(b, clientId, template), req.user!);
    res.json({ data, labels: PDA_FIELD_LABELS });
  } catch (err) {
    next(err);
  }
});

pdaRouter.post('/fill', async (req, res, next) => {
  try {
    const b = req.body || {};
    const clientId = Number(b.clientId);
    const client = await assertClientAccess(clientId, req.user!);
    if (!client) { res.status(404).json({ error: 'Cliente non trovato o accesso negato' }); return; }
    const template = PDA_TEMPLATES.find((t) => t.id === b.templateId);
    if (!template) { res.status(400).json({ error: 'PDA non riconosciuta' }); return; }
    const file = resolvePdaTemplateFile(template);
    if (!file) {
      res.status(404).json({ error: `Il PDF "${template.sourceFileName}" non è presente nell'archivio Modulistica dell'app` });
      return;
    }

    const ctx = loadPdaContext(clientId);
    const base = buildPdaData(ctx, pdaOptions(b, clientId, template), req.user!);
    const data = applyOverrides(base, b.overrides);
    const result = await fillPdaTemplate(template, fs.readFileSync(file), data, { flatten: Boolean(b.flatten) });

    const safeName = String(client.displayName || 'cliente').replace(/[^a-zA-Z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 40);
    const fileName = `PDA_${template.id}_${safeName}_${localDay()}.pdf`;
    res.setHeader('X-Pda-Filled', String(result.filled));
    res.setHeader('X-Pda-Warnings', encodeURIComponent(JSON.stringify([...result.warnings, ...result.missingFields.map((f) => `Campo non trovato: ${f}`)])));

    if (b.save) {
      const clientDir = path.join(UPLOADS_DIR, String(clientId));
      fs.mkdirSync(clientDir, { recursive: true });
      const stored = `${Date.now()}_${crypto.randomBytes(4).toString('hex')}_${fileName}`;
      const absPath = path.join(clientDir, stored);
      fs.writeFileSync(absPath, result.bytes);
      const now = new Date().toISOString();
      const inserted = await db
        .insert(mediaFiles)
        .values({
          clientId,
          supplyPointId: null,
          contractId: null,
          category: 'PDA_PRECOMPILATA',
          originalName: fileName,
          storedPath: path.relative(UPLOADS_DIR, absPath),
          mimeType: 'application/pdf',
          sizeBytes: result.bytes.length,
          notes: `${template.label} precompilata dal gestionale (da firmare)`,
          uploadedByUserId: req.user!.id,
          createdAt: now
        })
        .returning({ id: mediaFiles.id });
      await db.insert(timelineEvents).values({
        clientId,
        eventDate: localDayOf(now),
        eventType: 'PDF_GENERATO',
        supplierName: template.supplierLabel,
        offerCte: [data.offertaLuce, data.offertaGas].filter(Boolean).join(' + ') || null,
        title: `Precompilata ${template.label}`,
        documentRef: fileName,
        createdByUserId: req.user!.id,
        createdAt: now
      });
      res.json({ mediaId: inserted[0]?.id, fileName, filled: result.filled, warnings: result.warnings, missingFields: result.missingFields });
      return;
    }

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="${fileName}"`);
    res.send(Buffer.from(result.bytes));
  } catch (err) {
    next(err);
  }
});
