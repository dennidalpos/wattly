import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { Router } from 'express';
import multer from 'multer';
import { eq } from 'drizzle-orm';
import { db, inTransaction, runNow, sqlite, TEMPLATES_DIR, UPLOADS_DIR } from '../db/connection.js';
import { LIKE_TEXT, likeContains } from '../db/like.js';
import { clients, contracts, mediaFiles, pdfTemplateSettings, supplyPoints, timelineEvents, users } from '../db/schema.js';
import { assertClientAccess, assertContractOfClient, canAccessAll, requireAuth, requirePermission, resolveAssignee } from '../middleware/auth.js';
import { viewerOf } from '../services/clients/data-scope.js';
import { extractPdfFormFields, fillPdfTemplateBytes } from '../../../shared/src/pdf-filler.js';
import { computePdfValidationState, normIt } from '../../../shared/src/validators.js';
// @ts-expect-error ESM mjs module
import { buildUniversalTemplates } from '../pdf/build-moduli-v3.mjs';
import { buildPrefill } from '../pdf/scheda-prefill.js';
import { assertFormMatchesClient, buildClientPayloadFromPdf, noteVolture, pdfSupplyCodes, syncSupplyPointsFromPdf } from '../pdf/scheda-to-client.js';
import { templatesReady } from '../services/documents/pdf-templates.js';
import { checkClientIdentity, checkSupplyCodesForClient, normalizeClientFields } from '../services/clients/client-identity.js';
import { localDayOf } from '../../../shared/src/local-day.js';

export const pdfFormsRouter = Router();
pdfFormsRouter.use(requireAuth);

const pdfMemUpload = multer({ defParamCharset: 'utf8', storage: multer.memoryStorage(), limits: { fileSize: 20 * 1024 * 1024 } });

type PdfFormMode = 'privati' | 'condomini' | 'business';

function parsePdfMode(v: unknown): PdfFormMode {
  return v === 'business' ? 'business' : v === 'condomini' ? 'condomini' : 'privati';
}

function getTemplatePath(mode: PdfFormMode): string {
  const file = mode === 'business'
    ? 'modulo-business-luce-gas-v3.pdf'
    : mode === 'condomini'
      ? 'modulo-condomini-luce-gas-v3.pdf'
      : 'modulo-privati-luce-gas-v3.pdf';
  return path.join(TEMPLATES_DIR, file);
}

const MODE_LABEL: Record<PdfFormMode, string> = { privati: 'Privato', condomini: 'Condominio', business: 'Azienda' };
const MODE_FILE: Record<PdfFormMode, string> = {
  privati: 'modulo-privati-universale-v3.pdf',
  condomini: 'modulo-condomini-universale-v3.pdf',
  business: 'modulo-aziende-universale-v3.pdf'
};

/** Pratica per cui si compila il modulo, del cliente indicato; senza, il modulo è del solo cliente. */
async function contractFor(contractId: unknown, clientId: number) {
  const id = assertContractOfClient(contractId, clientId);
  return id === null ? null : (await db.select().from(contracts).where(eq(contracts.id, id)).limit(1))[0];
}

pdfFormsRouter.get('/templates/settings', async (_req, res, next) => {
  try {
    const rows = await db.select().from(pdfTemplateSettings).limit(1);
    res.json({ settings: rows[0] || null });
  } catch (err) {
    next(err);
  }
});

pdfFormsRouter.put('/templates/settings', requirePermission('settings.manage'), async (req, res, next) => {
  try {
    const b = req.body || {};
    const cfg = {
      agencyName: String(b.agencyName || '').trim(),
      subtitle: String(b.subtitle || 'SCHEDA UNIVERSALE RACCOLTA DATI LUCE & GAS').trim(),
      versionLabel: String(b.versionLabel || '3.0').trim(),
      defaultFooterNote: String(b.defaultFooterNote || 'Modulo universale raccolta dati conforme ai requisiti dei mandanti Energia & Gas.').trim()
    };
    await templatesReady();
    const buildRes = buildUniversalTemplates(cfg, TEMPLATES_DIR);
    const now = new Date().toISOString();
    await db
      .update(pdfTemplateSettings)
      .set({
        ...cfg,
        privatiUpdatedAt: now,
        businessUpdatedAt: now
      })
      .where(eq(pdfTemplateSettings.id, 1));
    const updated = await db.select().from(pdfTemplateSettings).limit(1);
    res.json({ settings: updated[0], buildRes });
  } catch (err) {
    next(err);
  }
});

pdfFormsRouter.get('/templates/:mode/blank', async (req, res, next) => {
  await templatesReady();
  const mode = parsePdfMode(req.params.mode);
  const filePath = getTemplatePath(mode);
  const name = MODE_FILE[mode];
  if (!fs.existsSync(filePath)) {
    res.status(404).json({ error: 'Template PDF non ancora generato' });
    return;
  }
  if (req.query.inline === '1') {
    res.sendFile(filePath, { dotfiles: 'allow', headers: { 'Content-Type': 'application/pdf', 'Content-Disposition': `inline; filename="${name}"` } }, (err) => { if (err && !res.headersSent) next(err); });
    return;
  }
  res.download(filePath, name, { dotfiles: 'allow' });
});

pdfFormsRouter.get('/prefill/:clientId', async (req, res, next) => {
  try {
    const clientId = parseInt(req.params.clientId, 10);
    if (isNaN(clientId)) { res.status(400).json({ error: 'ID non valido' }); return; }
    const client = await assertClientAccess(clientId, req.user!);
    if (!client) { res.status(404).json({ error: 'Cliente non trovato o accesso negato' }); return; }

    const sps = await db.select().from(supplyPoints).where(eq(supplyPoints.clientId, clientId));
    const luceSp = req.query.luceSpId ? sps.find((s) => s.id === Number(req.query.luceSpId)) : sps.find((s) => s.commodity === 'LUCE');
    const gasSp = req.query.gasSpId ? sps.find((s) => s.id === Number(req.query.gasSpId)) : sps.find((s) => s.commodity === 'GAS');

    const agent = (await db.select({ fullName: users.fullName }).from(users).where(eq(users.id, client.assignedAgentId)).limit(1))[0];
    const { mode, values, checkboxes } = buildPrefill(client, luceSp, gasSp, {
      // Agente del cliente, non chi stampa (come nelle PDA)
      agente: agent?.fullName || req.user!.fullName,
      supplierName: String(req.query.supplierName || ''),
      offerName: String(req.query.offerName || ''),
      contract: await contractFor(req.query.contractId, clientId)
    });
    res.json({ mode, values, checkboxes, supplyPoints: sps });
  } catch (err) {
    next(err);
  }
});

/** Cliente, forniture, allegato e cronologia insieme, o niente: con un errore si toglie anche il file scritto da `work`. */
function saveWithFile<T>(work: (writeFile: (clientId: number, name: string, bytes: Uint8Array) => string) => T): T {
  let written: string | null = null;
  try {
    return inTransaction(() => work((clientId, name, bytes) => {
      const dir = path.join(UPLOADS_DIR, String(clientId));
      fs.mkdirSync(dir, { recursive: true });
      written = path.join(dir, name);
      fs.writeFileSync(written, bytes);
      return path.relative(UPLOADS_DIR, written);
    }));
  } catch (e) {
    if (written) fs.rmSync(written, { force: true });
    throw e;
  }
}

/** Parti compresse di un PDF caricato: con un limite per tutto il file, perché pochi KB possono diventare gigabyte. */
const inflater = () => {
  let left = 64 * 1024 * 1024;
  return (buf: Uint8Array) => {
    const out = zlib.inflateSync(buf, { maxOutputLength: left });
    left -= out.length;
    return new Uint8Array(out);
  };
};

pdfFormsRouter.post('/generate', async (req, res, next) => {
  try {
    const b = req.body || {};
    const mode = parsePdfMode(b.mode);
    const values: Record<string, string> = b.values || {};
    const checkboxes: Record<string, boolean> = b.checkboxes || {};
    const computedValidation = computePdfValidationState(mode, values);
    const invalidFields: Record<string, boolean> =
      b.invalidFields && Object.keys(b.invalidFields).length > 0 ? b.invalidFields : computedValidation.invalidFields;
    const validFields: Record<string, boolean> =
      b.validFields && Object.keys(b.validFields).length > 0 ? b.validFields : computedValidation.validFields;

    const clientId = b.saveToClientId ? Number(b.saveToClientId) : null;
    // La copia tra gli allegati si può chiedere anche senza aggiornare la scheda
    const attachClientId = b.attachToClient ? clientId || Number(b.attachClientId) || null : null;
    if (attachClientId && attachClientId !== clientId && !(await assertClientAccess(attachClientId, req.user!))) {
      res.status(403).json({ error: 'Cliente non trovato o accesso negato' });
      return;
    }
    const client = clientId ? await assertClientAccess(clientId, req.user!) : null;
    if (clientId) {
      if (!client) { res.status(403).json({ error: 'Cliente non trovato o accesso negato' }); return; }
      assertFormMatchesClient(mode, client, checkboxes);
    }

    const contractId = clientId ? assertContractOfClient(b.contractId, clientId) : null;

    // Prima il PDF, poi i salvataggi: se il modulo non si può fare la scheda resta com'era
    await templatesReady();
    const tplPath = getTemplatePath(mode);
    if (!fs.existsSync(tplPath)) {
      res.status(404).json({ error: 'Template PDF v3.0 non trovato su disco' });
      return;
    }
    const filledBytes = fillPdfTemplateBytes(new Uint8Array(fs.readFileSync(tplPath)), values, checkboxes, invalidFields, validFields);

    const now = new Date().toISOString();
    let saveClient: (() => void) | null = null;
    if (client && clientId) {
      const updateClient = buildClientPayloadFromPdf(mode, values, checkboxes, client);
      delete updateClient.clientType; // Preserve existing clientType unless imported fresh
      if (contractId) {
        // Modulo di una pratica: queste due caselle sono le sue, la scheda cliente tiene i propri valori
        delete updateClient.modalitaContatto;
        delete updateClient.rinunciaRipensamento;
      } else {
        // Anche generando il PDF con «Aggiorna scheda cliente»: tipo di contatto ed esecuzione anticipata
        // della scheda restano com'erano se non si sceglie esplicitamente di prendere quelli del modulo
        // (un tipo di contatto mai indicato sulla scheda si prende comunque dal modulo, come in /import).
        if (client.modalitaContatto && b.contattoDalModulo !== true) delete updateClient.modalitaContatto;
        if (b.esecuzioneDalModulo !== true) delete updateClient.rinunciaRipensamento;
      }
      normalizeClientFields(updateClient as Record<string, unknown>);
      checkClientIdentity(updateClient as Record<string, unknown>, { user: req.user!, clientId, previous: client as unknown as Record<string, unknown> });
      const volture = checkSupplyCodesForClient(pdfSupplyCodes(values), { user: req.user!, clientId, confirmed: b.confermaVoltura === true });
      updateClient.updatedAt = now;
      saveClient = () => {
        runNow(db.update(clients).set(updateClient).where(eq(clients.id, clientId)));
        syncSupplyPointsFromPdf(clientId, mode, values, checkboxes, {
          luceSpId: b.luceSpId ? Number(b.luceSpId) : null,
          gasSpId: b.gasSpId ? Number(b.gasSpId) : null,
          previous: client
        });
        noteVolture(clientId, volture, req.user!.id, now);
      };
    }

    if (saveClient || attachClientId) saveWithFile((writeFile) => {
      saveClient?.();
      if (!attachClientId) return;
      const fileName = `modulo_${mode}_v3_${Date.now()}.pdf`;
      runNow(db.insert(mediaFiles).values({
        clientId: attachClientId,
        category: 'MODULO_UNIVERSALE_PDF',
        originalName: fileName,
        storedPath: writeFile(attachClientId, fileName, filledBytes),
        mimeType: 'application/pdf',
        sizeBytes: filledBytes.length,
        notes: `Generato da compilatore universale v3.0 (${values.fornitore_destinazione || 'Generico'})`,
        uploadedByUserId: req.user!.id,
        createdAt: now
      }));
      runNow(db.insert(timelineEvents).values({
        clientId: attachClientId,
        eventDate: localDayOf(now),
        eventType: 'PDF_GENERATO',
        supplierName: values.fornitore_destinazione || null,
        offerCte: values.offerta_tariffa || null,
        title: `Generato Modulo Universale PDF (${MODE_LABEL[mode]})`,
        documentRef: fileName,
        createdByUserId: req.user!.id,
        createdAt: now
      }));
    });

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="modulo-${mode}-compilato-v3.pdf"`);
    res.send(Buffer.from(filledBytes));
  } catch (err) {
    next(err);
  }
});

pdfFormsRouter.post('/parse', pdfMemUpload.single('file'), (req, res, next) => {
  try {
    if (!req.file || !req.file.buffer) {
      res.status(400).json({ error: 'Caricare un file PDF v3.0 compilato' });
      return;
    }
    const parsed = extractPdfFormFields(
      new Uint8Array(req.file.buffer),
      inflater()
    );
    const validation = computePdfValidationState(parsed.mode, parsed.values);

    // Search possible existing clients visible to this user
    const user = req.user!;
    const all = canAccessAll(user);
    const compact = (v: string | undefined) => (v || '').replace(/\s+/g, '').toUpperCase();
    const cf = compact(parsed.values.codice_fiscale);
    const piva = compact(parsed.values.partita_iva).replace(/^IT/, '');
    const cfAz = compact(parsed.values.cf_azienda);
    const pod = compact(parsed.values.luce_pod);
    const pdr = compact(parsed.values.gas_pdr);
    const nameKey = parsed.mode === 'privati'
      ? normIt(`${parsed.values.cognome || ''} ${parsed.values.nome || ''}`)
      : normIt(parsed.values.ragione_sociale || '');

    const matchedMap = new Map<number, { id: number; displayName: string; clientType: string; reason: string }>();
    const agentClause = all ? '' : ' AND cl.assigned_agent_id = ?';
    const agentArg = all ? [] : [user.id];

    const addMatches = (rows: Array<{ id: number; display_name: string; client_type: string }>, reason: string) => {
      for (const r of rows) {
        if (!matchedMap.has(r.id)) {
          matchedMap.set(r.id, { id: r.id, displayName: r.display_name, clientType: r.client_type, reason });
        }
      }
    };

    if (cf) {
      addMatches(
        sqlite.prepare(`SELECT id, display_name, client_type FROM clients cl WHERE UPPER(REPLACE(COALESCE(codice_fiscale,''),' ','')) = ?${agentClause}`).all(cf, ...agentArg) as any,
        `Codice Fiscale ${cf}`
      );
    }
    if (piva) {
      addMatches(
        sqlite.prepare(`SELECT id, display_name, client_type FROM clients cl WHERE REPLACE(REPLACE(UPPER(COALESCE(partita_iva,'')),' ',''),'IT','') = ?${agentClause}`).all(piva, ...agentArg) as any,
        `Partita IVA ${piva}`
      );
    }
    if (cfAz) {
      addMatches(
        sqlite.prepare(`SELECT id, display_name, client_type FROM clients cl WHERE UPPER(REPLACE(COALESCE(cf_azienda,''),' ','')) = ?${agentClause}`).all(cfAz, ...agentArg) as any,
        `CF Azienda ${cfAz}`
      );
    }
    if (pod || pdr) {
      const codes = [pod, pdr].filter(Boolean);
      for (const code of codes) {
        addMatches(
          sqlite.prepare(
            `SELECT DISTINCT cl.id, cl.display_name, cl.client_type
             FROM supply_points sp
             INNER JOIN clients cl ON sp.client_id = cl.id
             WHERE UPPER(REPLACE(COALESCE(sp.code,''),' ','')) = ?${agentClause}`
          ).all(code, ...agentArg) as any,
          `POD/PDR ${code}`
        );
      }
    }
    if (nameKey && nameKey.length >= 3) {
      addMatches(
        sqlite.prepare(`SELECT id, display_name, client_type FROM clients cl WHERE UPPER(display_name) ${LIKE_TEXT}${agentClause} LIMIT 5`).all(likeContains(nameKey), ...agentArg) as any,
        'Nominativo simile'
      );
    }

    res.json({
      ...parsed,
      validation,
      matchedClients: Array.from(matchedMap.values()).slice(0, 8)
    });
  } catch (err) {
    next(err);
  }
});

pdfFormsRouter.post('/import', pdfMemUpload.single('file'), async (req, res, next) => {
  try {
    let body = req.body || {};
    if (typeof body.payload === 'string') {
      try {
        body = JSON.parse(body.payload);
      } catch {
        res.status(400).json({ error: 'Payload JSON non valido' });
        return;
      }
    }

    let mode = parsePdfMode(body.mode);
    let values: Record<string, string> = body.values || {};
    let checkboxes: Record<string, boolean> = body.checkboxes || {};

    if (req.file && (!body.values || Object.keys(body.values).length === 0)) {
      const parsed = extractPdfFormFields(
        new Uint8Array(req.file.buffer),
        inflater()
      );
      mode = parsed.mode;
      values = parsed.values;
      checkboxes = parsed.checkboxes;
    }

    const now = new Date().toISOString();
    const targetClientId = body.targetClientId ? Number(body.targetClientId) : null;
    const created = !targetClientId;
    let saveClient: () => number;
    let volture: string[] = [];
    let previous: typeof clients.$inferSelect | null = null;

    if (targetClientId) {
      const existing = await assertClientAccess(targetClientId, req.user!);
      if (!existing) { res.status(403).json({ error: 'Cliente non trovato o accesso negato' }); return; }
      assertFormMatchesClient(mode, existing, checkboxes);
      previous = existing;
      const updateData = buildClientPayloadFromPdf(mode, values, checkboxes, existing);
      delete updateData.clientType;
      // Tipo di contatto ed esecuzione anticipata del modulo possono essere di una pratica: la scheda tiene i suoi (sono la proposta
      // per le pratiche nuove) se chi importa non chiede quelli del modulo. Un tipo di contatto mai indicato si prende dal modulo;
      // l'esecuzione anticipata non ha il «non indicato» (la scheda dice sì o no), quindi anche il no resta.
      if (existing.modalitaContatto && body.contattoDalModulo !== true) delete updateData.modalitaContatto;
      if (body.esecuzioneDalModulo !== true) delete updateData.rinunciaRipensamento;
      normalizeClientFields(updateData as Record<string, unknown>);
      checkClientIdentity(updateData as Record<string, unknown>, { user: req.user!, clientId: targetClientId, previous: existing as unknown as Record<string, unknown> });
      volture = checkSupplyCodesForClient(pdfSupplyCodes(values), { user: req.user!, clientId: targetClientId, confirmed: body.confermaVoltura === true });
      updateData.updatedAt = now;
      saveClient = () => {
        runNow(db.update(clients).set(updateData).where(eq(clients.id, targetClientId)));
        return targetClientId;
      };
    } else {
      const insertData = buildClientPayloadFromPdf(mode, values, checkboxes, null);
      normalizeClientFields(insertData as Record<string, unknown>);
      checkClientIdentity(insertData as Record<string, unknown>, { user: req.user! });
      volture = checkSupplyCodesForClient(pdfSupplyCodes(values), { user: req.user!, clientId: null, confirmed: body.confermaVoltura === true });
      const row = {
        ...insertData,
        assignedAgentId: resolveAssignee(req.user!, viewerOf(req).id),
        createdAt: now,
        updatedAt: now
      } as typeof clients.$inferInsert;
      saveClient = () => runNow(db.insert(clients).values(row));
    }

    const clientId = saveWithFile((writeFile) => {
      const id = saveClient();
      syncSupplyPointsFromPdf(id, mode, values, checkboxes, { previous });
      noteVolture(id, volture, req.user!.id, now);

      let savedMediaName: string | null = null;
      if (req.file && body.attachPdf !== false) {
        const origBase = path.basename(req.file.originalname || `modulo_${mode}_importato.pdf`).replace(/[^a-zA-Z0-9._-]/g, '_');
        const fileName = `${Date.now()}_${origBase}`;
        savedMediaName = req.file.originalname || fileName;
        runNow(db.insert(mediaFiles).values({
          clientId: id,
          category: 'MODULO_UNIVERSALE_PDF',
          originalName: savedMediaName,
          storedPath: writeFile(id, fileName, req.file.buffer),
          mimeType: 'application/pdf',
          sizeBytes: req.file.buffer.length,
          notes: `Importato da Modulo PDF Universale v3.0 (${values.fornitore_destinazione || 'Offline'})`,
          uploadedByUserId: req.user!.id,
          createdAt: now
        }));
      }

      runNow(db.insert(timelineEvents).values({
        clientId: id,
        eventDate: localDayOf(now),
        eventType: 'PDF_IMPORTATO',
        supplierName: values.fornitore_destinazione || null,
        offerCte: values.offerta_tariffa || null,
        title: created
          ? `Creato cliente da Modulo PDF v3.0 (${MODE_LABEL[mode]})`
          : `Aggiornato cliente e forniture da Modulo PDF v3.0`,
        documentRef: savedMediaName,
        createdByUserId: req.user!.id,
        createdAt: now
      }));
      return id;
    });

    const clientRows = await db.select().from(clients).where(eq(clients.id, clientId)).limit(1);
    const spRows = await db.select().from(supplyPoints).where(eq(supplyPoints.clientId, clientId));
    res.status(created ? 201 : 200).json({
      created,
      client: clientRows[0],
      supplyPoints: spRows
    });
  } catch (err) {
    next(err);
  }
});
