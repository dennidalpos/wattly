import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Router } from 'express';
import { db, UPLOADS_DIR } from '../db/connection.js';
import { mediaFiles, timelineEvents } from '../db/schema.js';
import { assertClientAccess, HttpError, requireAuth } from '../middleware/auth.js';
import { fillPdaTemplate } from '../pda/pda-engine.js';
import { applyOverrides, buildPdaData, contractAffiliation, loadPdaContext, PDA_FIELD_LABELS, pdaAffiliations, type PdaContextOptions } from '../pda/pda-data.js';
import { checkPdaVersion, resolvePdaTemplateFile } from '../pda/pda-version.js';
import { pdaTemplates } from '../plugins/index.js';
import { rowOrDrop } from '../services/files/stored-files.js';
import type { PdaTemplate } from '../pda/pda-types.js';
import { assertAgentCanCreateWork } from '../services/system/agent-rules.js';
import { applyPdfEdits } from '../services/documents/pdf-ops.js';
import { localDay, localDayOf } from '../../../shared/src/local-day.js';

export const pdaRouter = Router();
pdaRouter.use(requireAuth);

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
  res.json({ templates: pdaTemplates().map(templateMeta) });
});

pdaRouter.get('/context/:clientId', async (req, res, next) => {
  try {
    const clientId = Number(req.params.clientId);
    const client = await assertClientAccess(clientId, req.user!);
    if (!client) { res.status(404).json({ error: 'Cliente non trovato o accesso negato' }); return; }
    const ctx = loadPdaContext(clientId);
    // Affiliazioni con cui l'agente vende ogni fornitore; quella di una pratica può non essere più tra queste
    const named = (a: { key: string; name: string } | null) => a && { key: a.key, name: a.name };
    const affiliations = Object.fromEntries([...new Set(pdaTemplates().map((t) => t.supplierSlug))]
      .map((slug) => [slug, pdaAffiliations(client.assignedAgentId, slug, req.user!).map(named)] as const)
      .filter(([, list]) => list.length));
    res.json({
      affiliations,
      client: { id: client.id, displayName: client.displayName, clientType: client.clientType },
      supplyPoints: ctx.supplyPoints.map((s) => ({
        id: s.id, commodity: s.commodity, code: s.code, comune: s.comune, fornitoreAttuale: s.fornitore_attuale
      })),
      contracts: ctx.contracts.map((c) => ({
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
    const template = pdaTemplates().find((t) => t.id === b.templateId);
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
    assertAgentCanCreateWork(req.user!, client.assignedAgentId);
    const template = pdaTemplates().find((t) => t.id === b.templateId);
    if (!template) { res.status(400).json({ error: 'PDA non riconosciuta' }); return; }
    const file = resolvePdaTemplateFile(template);
    if (!file) {
      res.status(404).json({ error: `Il PDF "${template.sourceFileName}" non è presente nell'archivio Modulistica dell'app` });
      return;
    }
    // Superata da un documento nuovo, cambiato o ritirato: compilata sul modulo vecchio il fornitore la respinge
    const version = checkPdaVersion(template);
    if (version.superseded) throw new HttpError(409, `PDA «${template.label}» non disponibile. ${version.message}`);

    const ctx = loadPdaContext(clientId);
    const base = buildPdaData(ctx, pdaOptions(b, clientId, template), req.user!);
    const data = applyOverrides(base, b.overrides);
    const isPreview = !b.save && b.preview === true;
    const hasEdits = Boolean(b.edits);
    const useEditableOverlay = Boolean(isPreview || hasEdits);
    const result = await fillPdaTemplate(template, fs.readFileSync(file), data, {
      flatten: useEditableOverlay ? false : Boolean(b.flatten),
      editableOverlay: useEditableOverlay
    });

    const safeName = String(client.displayName || 'cliente').replace(/[^a-zA-Z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 40);
    const fileName = `PDA_${template.id}_${safeName}_${localDay()}.pdf`;
    res.setHeader('X-Pda-Filled', String(result.filled));
    res.setHeader('X-Pda-Warnings', encodeURIComponent(JSON.stringify([...result.warnings, ...result.missingFields.map((f) => `Campo non trovato: ${f}`)])));

    const reqContractId = b.contractId ? Number(b.contractId) : null;
    const rawLuceSp = b.luceSpId && b.luceSpId !== 'auto' && b.luceSpId !== 'none' ? b.luceSpId : b.luceSupplyPointId;
    const rawGasSp = b.gasSpId && b.gasSpId !== 'auto' && b.gasSpId !== 'none' ? b.gasSpId : b.gasSupplyPointId;
    const reqSupplyPointId = rawLuceSp ? Number(rawLuceSp) : rawGasSp ? Number(rawGasSp) : null;
    const validContractId = reqContractId && ctx.contracts.some((c) => Number(c.id) === reqContractId) ? reqContractId : null;
    const validSpId = reqSupplyPointId && ctx.supplyPoints.some((s) => Number(s.id) === reqSupplyPointId) ? reqSupplyPointId : null;

    if (hasEdits) {
      const shouldFlatten = Boolean(b.flatten) || (template.mode !== 'acroform');
      result.bytes = await applyPdfEdits(result.bytes, { ...b.edits, flatten: shouldFlatten });
    }

    if (b.save) {
      const clientDir = path.join(UPLOADS_DIR, String(clientId));
      fs.mkdirSync(clientDir, { recursive: true });
      const stored = `${Date.now()}_${crypto.randomBytes(4).toString('hex')}_${fileName}`;
      const absPath = path.join(clientDir, stored);
      fs.writeFileSync(absPath, result.bytes);
      const now = new Date().toISOString();
      const inserted = await rowOrDrop(absPath, () => db
        .insert(mediaFiles)
        .values({
          clientId,
          supplyPointId: validSpId,
          contractId: validContractId,
          category: 'PDA_PRECOMPILATA',
          originalName: fileName,
          storedPath: path.relative(UPLOADS_DIR, absPath),
          mimeType: 'application/pdf',
          sizeBytes: result.bytes.length,
          notes: `${template.label} precompilata dal gestionale (da firmare)`,
          uploadedByUserId: req.user!.id,
          createdAt: now
        })
        .returning({ id: mediaFiles.id }));
      await db.insert(timelineEvents).values({
        clientId,
        supplyPointId: validSpId,
        contractId: validContractId,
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
