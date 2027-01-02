import { Router, type Request } from 'express';
import { contractPortalName } from '../services/contracts/commissions.js';
import { and, asc, desc, eq } from 'drizzle-orm';
import { db, inTransaction, runNow, sqlite } from '../db/connection.js';
import { LIKE_TEXT, likeContains } from '../db/like.js';
import { styled } from '../db/text-case.js';
import { phoneDigits, phoneMatch } from '../db/phone.js';
import { anyPdaUsable } from '../pda/pda-version.js';
import { getSettings } from '../services/system/settings.js';
import { clients, contracts, mediaFiles, supplyPoints, timelineEvents, users } from '../db/schema.js';
import {
  activeAssignee, assertClientAccess, assertContractOfClient, assertSupplyPointOfClient, can, canAccessAll, HttpError, requireAuth, requirePermission, resolveAssignee
} from '../middleware/auth.js';
import { SUPPLY_ADDRESS_COLUMNS, SUPPLY_ADDRESS_SQL, supplyAddressFromRow } from '../services/clients/address.js';
import { CONTACT_COLUMNS } from '../services/clients/client-contact.js';
import { NOT_RENEWED, renewedIds } from '../services/contracts/renewals.js';
import { clientCallbacks, finishCallback, recordContact } from '../services/clients/callbacks.js';
import { contactWarnings } from '../services/clients/shared-contacts.js';
import { bulkTag, readClientTags, usedTags } from '../services/clients/tags.js';
import { contractOrigin, viewerOf } from '../services/clients/data-scope.js';
import { moveClient, reassignClient } from '../services/clients/portfolio.js';
import { setAsideFiles, storedFilesOf } from '../services/files/removed-files.js';
import { CLIENT_TO_COMPLETE } from '../../../shared/src/missing-data.js';
import { checkClientIdentity, displayNameAfterEdit, normalizeClientFields } from '../services/clients/client-identity.js';
import { parseDateFlexible } from '../../../shared/src/validators.js';
import { localDayOf } from '../../../shared/src/local-day.js';

export const clientsRouter = Router();
clientsRouter.use(requireAuth);

type SupplySummary = { commodity: string; code: string | null; address: string };

/** Utenze dei clienti indicati con l'indirizzo di fornitura effettivo (proprio o ereditato dalla residenza/sede). */
function supplyAddressesByClient(clientIds: number[]): Map<number, SupplySummary[]> {
  const out = new Map<number, SupplySummary[]>();
  if (clientIds.length === 0) return out;
  const wanted = new Set(clientIds);
  const rows = sqlite
    .prepare(
      `SELECT sp.client_id as clientId, sp.commodity, sp.code, ${SUPPLY_ADDRESS_COLUMNS}
       FROM supply_points sp JOIN clients cl ON cl.id = sp.client_id
       ORDER BY sp.client_id, sp.id`
    )
    .all() as Array<Record<string, unknown>>;
  for (const r of rows) {
    const clientId = Number(r.clientId);
    if (!wanted.has(clientId)) continue;
    const list = out.get(clientId) || [];
    list.push({ commodity: String(r.commodity), code: (r.code as string | null) ?? null, address: supplyAddressFromRow(r) });
    out.set(clientId, list);
  }
  return out;
}

function computeDisplayName(b: Record<string, unknown>): string {
  if (b.displayName && String(b.displayName).trim()) return String(b.displayName).trim().toUpperCase();
  if (b.clientType === 'PRIVATE') {
    const full = `${b.cognome || ''} ${b.nome || ''}`.trim();
    return (full || CLIENT_TO_COMPLETE).toUpperCase();
  }
  return (String(b.ragioneSociale || '').trim() || CLIENT_TO_COMPLETE).toUpperCase();
}

export function pickClientFields(b: Record<string, unknown>, isCreate = false) {
  const fields: Record<string, unknown> = {};
  const keys = [
    'clientType', 'cognome', 'nome', 'sesso', 'birthDate', 'birthPlace', 'birthProv', 'codiceFiscale',
    'cittadinanza', 'permessoSoggiornoNum', 'permessoSoggiornoScad', 'tesseraSanitariaFlag',
    'vulnerabileFlag', 'vulnerabileMotivo', 'bonusSocialeFlag',
    'ragioneSociale', 'formaGiuridica', 'partitaIva', 'cfAzienda', 'ateco', 'sdi', 'pec', 'emailAmm',
    'telAziendale', 'referenteOperativo', 'referenteInVisura', 'regimeIva', 'acciseAgevolate',
    'timbroDisponibile', 'visuraDate', 'reaNumber', 'condominioConAmm', 'studioAmmNome',
    'studioAmmPiva', 'studioAmmContatti', 'numUnitaImmobiliari',
    'rappCognome', 'rappNome', 'rappSesso', 'rappQualifica', 'rappBirthDate', 'rappBirthPlace',
    'rappBirthProv', 'rappCf', 'rappCellulare', 'rappDocTipo', 'rappDocNumero', 'rappDocEmessoDa',
    'rappDocRilascio', 'rappDocScadenza', 'rappResVia', 'rappResCiv', 'rappResCap', 'rappResComune', 'rappResProv',
    'email', 'cellulare', 'telefonoFisso', 'docTipo', 'docNumero', 'docEmessoDa', 'docRilascio', 'docScadenza',
    'delegatoFlag', 'delegatoNome', 'delegatoCf', 'delegatoRelazione', 'delegatoDocNum',
    'residenzaVia', 'residenzaCiv', 'residenzaCap', 'residenzaComune', 'residenzaProv',
    'fatturazioneDiversa', 'fatturazioneVia', 'fatturazioneCiv', 'fatturazioneCap', 'fatturazioneComune', 'fatturazioneProv',
    'modalitaPagamento', 'bollettaModalita', 'iban', 'ccIntestatarioTipo', 'ccIntestatarioNome', 'ccIntestatarioCf',
    'ccIntestatarioRelazione', 'ccIntestatarioVia', 'ccIntestatarioCivico', 'ccIntestatarioCap', 'ccIntestatarioComune', 'ccIntestatarioProv',
    'ccIntestatarioDocTipo', 'ccIntestatarioDocNum', 'ccIntestatarioDocEmessoDa', 'ccIntestatarioDocScadenza',
    'ccSecondoIntestatarioNome', 'ccSecondoIntestatarioCf',
    'fasciaOrariaQc', 'modalitaContatto', 'consensoPrivacy', 'consensoMarketing', 'consensoProfilazione',
    'consensoMarketingData', 'consensoMarketingOrigine', 'consensoMarketingFornitoreId',
    'rinunciaRipensamento', 'consensoTerzi', 'settoreMerceologico', 'tipoAbitazione', 'tags', 'notes'
  ];
  for (const k of keys) {
    if (b[k] !== undefined) {
      if (k === 'numUnitaImmobiliari' || k === 'consensoMarketingFornitoreId') {
        fields[k] = b[k] === '' || b[k] === null ? null : Number(b[k]);
      } else if (k === 'tags') {
        fields[k] = readClientTags(b[k]);
      } else {
        fields[k] = b[k] === '' ? null : b[k];
      }
    }
  }
  if (isCreate || b.displayName !== undefined || b.cognome !== undefined || b.nome !== undefined || b.ragioneSociale !== undefined) {
    fields.displayName = computeDisplayName(b);
  }
  return fields;
}

clientsRouter.get('/', (req, res) => {
  const user = viewerOf(req);
  const all = canAccessAll(user);
  const q = String(req.query.q || '').trim().toLowerCase();
  const type = String(req.query.type || '').trim();
  const agentFilterId = req.query.agentId ? parseInt(String(req.query.agentId), 10) : null;

  const whereParts: string[] = ['1=1'];
  const params: Array<string | number | null> = [];

  if (!all) {
    whereParts.push('cl.assigned_agent_id = ?');
    params.push(user.id);
  } else if (agentFilterId && !isNaN(agentFilterId)) {
    whereParts.push('cl.assigned_agent_id = ?');
    params.push(agentFilterId);
  }

  if (type && ['PRIVATE', 'BUSINESS', 'CONDOMINIUM'].includes(type)) {
    whereParts.push('cl.client_type = ?');
    params.push(type);
  }

  if (q) {
    const like = likeContains(q);
    const digits = phoneDigits(q);
    const phone = digits ? phoneMatch('cl', digits) : null;
    whereParts.push(`(
      LOWER(cl.display_name) ${LIKE_TEXT} OR LOWER(COALESCE(cl.ragione_sociale,'')) ${LIKE_TEXT} OR
      LOWER(COALESCE(cl.codice_fiscale,'')) ${LIKE_TEXT} OR LOWER(COALESCE(cl.partita_iva,'')) ${LIKE_TEXT} OR
      LOWER(COALESCE(cl.cf_azienda,'')) ${LIKE_TEXT} OR LOWER(COALESCE(cl.studio_amm_nome,'')) ${LIKE_TEXT} OR
      LOWER(COALESCE(cl.cellulare,'')) ${LIKE_TEXT} OR LOWER(COALESCE(cl.email,'')) ${LIKE_TEXT} OR
      LOWER(COALESCE(cl.telefono_fisso,'')) ${LIKE_TEXT} OR LOWER(COALESCE(cl.tel_aziendale,'')) ${LIKE_TEXT} OR
      LOWER(COALESCE(cl.rapp_cellulare,'')) ${LIKE_TEXT} OR
      EXISTS (SELECT 1 FROM supply_points sp WHERE sp.client_id = cl.id AND (
        LOWER(COALESCE(sp.code,'')) ${LIKE_TEXT} OR LOWER(${SUPPLY_ADDRESS_SQL}) ${LIKE_TEXT}
      ))${phone ? ` OR ${phone.sql}` : ''}
    )`);
    params.push(...Array<string>(13).fill(like), ...(phone?.params || []));
  }

  const renewedJson = JSON.stringify(renewedIds());
  const rows = sqlite
    .prepare(
      `SELECT cl.id, cl.assigned_agent_id as assignedAgentId, u.full_name as agentName,
         cl.client_type as clientType, cl.display_name as displayName,
         cl.codice_fiscale as codiceFiscale, cl.partita_iva as partitaIva,
         cl.cf_azienda as cfAzienda, cl.studio_amm_nome as studioAmmNome, cl.num_unita_immobiliari as numUnitaImmobiliari,
         cl.cellulare, cl.email, ${CONTACT_COLUMNS}, cl.pec, cl.iban,
         CASE WHEN cl.client_type = 'PRIVATE' THEN cl.doc_scadenza ELSE cl.rapp_doc_scadenza END as docScadenza,
         cl.tags, cl.updated_at as updatedAt,
         (SELECT COUNT(*) FROM supply_points sp WHERE sp.client_id = cl.id) as supplyPointsCount,
         (SELECT COUNT(*) FROM contracts c WHERE c.client_id = cl.id) as contractsCount,
         (SELECT MIN(c.expiry_date) FROM contracts c WHERE c.client_id = cl.id AND c.expiry_date IS NOT NULL AND c.status IN ('ATTIVO','SCADUTO') AND ${NOT_RENEWED}) as nextExpiryDate,
         (SELECT GROUP_CONCAT(sp.code, ', ') FROM supply_points sp WHERE sp.client_id = cl.id AND sp.code IS NOT NULL) as podPdrList
       FROM clients cl
       LEFT JOIN users u ON cl.assigned_agent_id = u.id
       WHERE ${whereParts.join(' AND ')}
       ORDER BY cl.display_name ASC`
    )
    .all(renewedJson, ...params) as Array<Record<string, unknown> & { id: number }>;

  const countWhere: string[] = ['1=1'];
  const countParams: Array<string | number> = [];
  if (!all) {
    countWhere.push('assigned_agent_id = ?');
    countParams.push(user.id);
  } else if (agentFilterId && !isNaN(agentFilterId)) {
    countWhere.push('assigned_agent_id = ?');
    countParams.push(agentFilterId);
  }
  const countRows = sqlite
    .prepare(`SELECT client_type as t, COUNT(*) as c FROM clients WHERE ${countWhere.join(' AND ')} GROUP BY client_type`)
    .all(...countParams) as Array<{ t: string; c: number }>;
  const counts = { all: 0, PRIVATE: 0, CONDOMINIUM: 0, BUSINESS: 0 };
  for (const r of countRows) {
    const n = Number(r.c) || 0;
    counts.all += n;
    if (r.t === 'PRIVATE' || r.t === 'CONDOMINIUM' || r.t === 'BUSINESS') counts[r.t] = n;
  }

  const supplies = supplyAddressesByClient(rows.map((r) => Number(r.id)));
  res.json({
    expiryWarningDays: getSettings().expiryWarningDays,
    counts,
    clients: rows.map((r) => {
      const list = supplies.get(Number(r.id)) || [];
      const addresses = Array.from(new Set(list.map((s) => s.address).filter(Boolean)));
      return { ...r, supplies: list, supplyAddresses: addresses };
    })
  });
});

clientsRouter.post('/', async (req, res, next) => {
  try {
    const user = req.user!;
    const b = req.body || {};
    const now = new Date().toISOString();
    const assignedAgentId = resolveAssignee(user, b.assignedAgentId || viewerOf(req).id);

    const fields = normalizeClientFields(pickClientFields(b, true));
    checkClientIdentity(fields, { user });
    const inserted = await db
      .insert(clients)
      .values({
        assignedAgentId,
        clientType: (fields.clientType as string) || 'PRIVATE',
        displayName: fields.displayName as string,
        consensoPrivacy: Boolean(fields.consensoPrivacy),
        ...fields,
        createdAt: now,
        updatedAt: now
      })
      .returning();

    const created = inserted[0];
    await db.insert(timelineEvents).values({
      clientId: created.id,
      eventDate: localDayOf(now),
      eventType: 'NOTA',
      title: 'Creazione scheda cliente',
      description: `Cliente creato da ${user.fullName}`,
      createdByUserId: user.id,
      createdAt: now
    });

    res.status(201).json({ client: created, contactWarnings: contactWarnings(created.id, user) });
  } catch (err) {
    next(err);
  }
});

/** Etichette già usate, per i suggerimenti: seguono l'agente scelto come l'elenco. */
clientsRouter.get('/tags', (req, res) => {
  res.json({ tags: usedTags(viewerOf(req)) });
});

clientsRouter.post('/bulk-tags', async (req, res, next) => {
  try {
    res.json(await bulkTag(req.user!, req.body || {}));
  } catch (err) {
    next(err);
  }
});

clientsRouter.get('/:id', async (req, res, next) => {
  try {
    const id = parseInt(String(req.params.id), 10);
    if (isNaN(id)) { res.status(400).json({ error: 'ID non valido' }); return; }

    const client = await assertClientAccess(id, req.user!);
    if (!client) { res.status(404).json({ error: 'Cliente non trovato o accesso negato' }); return; }

    const [agentRow, spRows, ctRows, tlRows, mdRows] = await Promise.all([
      db.select({ id: users.id, fullName: users.fullName }).from(users).where(eq(users.id, client.assignedAgentId)).limit(1),
      db.select().from(supplyPoints).where(eq(supplyPoints.clientId, id)).orderBy(asc(supplyPoints.id)),
      db.select().from(contracts).where(eq(contracts.clientId, id)).orderBy(desc(contracts.signDate), desc(contracts.expiryDate), desc(contracts.id)),
      db.select().from(timelineEvents).where(eq(timelineEvents.clientId, id)).orderBy(desc(timelineEvents.eventDate), desc(timelineEvents.id)),
      db.select().from(mediaFiles).where(eq(mediaFiles.clientId, id)).orderBy(desc(mediaFiles.createdAt))
    ]);

    const origins = new Map((sqlite.prepare(`SELECT c.id, ${contractOrigin('c')} as origin, EXISTS (SELECT 1 FROM portal_contracts pc WHERE pc.contract_id = c.id) as fromPortal, ${contractPortalName('c')} as portalName FROM contracts c WHERE c.client_id = ?`).all(id) as Array<{ id: number; origin: string; fromPortal: number; portalName: string | null }>).map((r) => [r.id, r]));
    res.json({
      client,
      contactWarnings: contactWarnings(id, req.user!),
      agent: agentRow[0] || null,
      supplyPoints: spRows,
      contracts: ctRows.map((c) => ({ ...c, origin: origins.get(c.id)?.origin, fromPortal: Boolean(origins.get(c.id)?.fromPortal), portalName: origins.get(c.id)?.portalName ?? null })),
      timeline: tlRows,
      callbacks: clientCallbacks(id),
      media: mdRows,
      expiryWarningDays: getSettings().expiryWarningDays,
      pdaAvailable: anyPdaUsable()
    });
  } catch (err) {
    next(err);
  }
});

clientsRouter.put('/:id', async (req, res, next) => {
  try {
    const id = parseInt(String(req.params.id), 10);
    if (isNaN(id)) { res.status(400).json({ error: 'ID non valido' }); return; }
    const existing = await assertClientAccess(id, req.user!);
    if (!existing) { res.status(404).json({ error: 'Cliente non trovato o accesso negato' }); return; }

    const b = req.body || {};
    // Etichette non toccate: non si ricontrollano, così un valore di prima non blocca il salvataggio del resto
    const tags = b.tags === existing.tags ? undefined : b.tags;
    const fields = normalizeClientFields(pickClientFields({ ...existing, ...b, tags, displayName: displayNameAfterEdit(existing, b) }, false));
    checkClientIdentity(fields, { user: req.user!, clientId: id, previous: existing as unknown as Record<string, unknown> });
    // Il cambio assegnatario passa sempre da reassignClient (cliente + pratiche insieme) e vuole il suo permesso: senza, non si salva niente
    const changesAgent = Boolean(b.assignedAgentId) && Number(b.assignedAgentId) !== existing.assignedAgentId;
    if (changesAgent && !can(req.user, 'clients.assign')) {
      throw new HttpError(403, 'Per cambiare l\'agente del cliente serve il permesso di riassegnare i clienti', { field: 'assignedAgentId' });
    }
    const newOwner = changesAgent ? activeAssignee(b.assignedAgentId) : null;
    fields.updatedAt = new Date().toISOString();

    // Dati e agente insieme, o nessuno dei due
    inTransaction(() => {
      runNow(db.update(clients).set(fields).where(eq(clients.id, id)));
      if (newOwner) moveClient(id, newOwner, req.user!.id);
    });
    const updated = await db.select().from(clients).where(eq(clients.id, id)).limit(1);
    res.json({ client: updated[0], contactWarnings: contactWarnings(id, req.user!) });
  } catch (err) {
    next(err);
  }
});

clientsRouter.patch('/:id/assign', requirePermission('clients.assign'), async (req, res, next) => {
  try {
    const id = parseInt(String(req.params.id), 10);
    if (isNaN(id) || !req.body?.assignedAgentId) { res.status(400).json({ error: 'Parametri non validi' }); return; }
    const assignedAgentId = activeAssignee(req.body.assignedAgentId);
    const existing = await assertClientAccess(id, req.user!);
    if (!existing) { res.status(404).json({ error: 'Cliente non trovato' }); return; }
    const r = reassignClient(id, assignedAgentId, req.user!.id);
    res.json({ ok: true, ...r });
  } catch (err) {
    next(err);
  }
});

/** Tipi che la cronologia sa mostrare e filtrare (ClientTimelineTab.tsx). */
const EVENT_TYPES = new Set(['SWITCH_FIRMATO', 'VOLTURA', 'SUBENTRO', 'ATTIVAZIONE', 'PAGAMENTO', 'KO', 'AGGIORNAMENTO_PORTALE', 'PDF_GENERATO', 'PDF_IMPORTATO', 'CONTATTO', 'NOTA']);

/** Campi di una nota in cronologia, controllati; `previous` è l'evento com'era. */
function timelineFields(b: Record<string, unknown>, previous: typeof timelineEvents.$inferSelect | null) {
  const text = (k: 'title' | 'description' | 'supplierName' | 'offerCte' | 'documentRef', kind?: 'TESTO' | 'NOME') => {
    if (b[k] === undefined) return previous?.[k] ?? null;
    const v = String(b[k] ?? '').trim();
    if (!v) return null;
    return kind ? styled(kind, v) : v;
  };
  const title = text('title', 'TESTO');
  if (!title) throw new HttpError(400, 'Titolo evento obbligatorio', { field: 'title' });
  let eventDate = previous?.eventDate ?? localDayOf(new Date().toISOString());
  if (b.eventDate && b.eventDate !== eventDate) {
    const iso = parseDateFlexible(String(b.eventDate))?.iso;
    if (!iso) throw new HttpError(400, `Data non valida: ${String(b.eventDate)}`, { field: 'eventDate' });
    eventDate = iso;
  }
  return {
    title,
    eventDate,
    description: text('description', 'TESTO'),
    supplierName: text('supplierName', 'NOME'),
    offerCte: text('offerCte', 'TESTO'),
    documentRef: text('documentRef')
  };
}

/** Id del cliente nell'indirizzo, solo se chi chiede può aprirlo. */
async function clientIdOf(req: Request): Promise<number> {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) throw new HttpError(400, 'ID non valido');
  if (!(await assertClientAccess(id, req.user!))) throw new HttpError(404, 'Cliente non trovato o accesso negato');
  return id;
}

async function timelineEventOf(req: Request) {
  const [id, eventId] = [Number(req.params.id), Number(req.params.eventId)];
  if (!Number.isInteger(id) || !Number.isInteger(eventId)) throw new HttpError(400, 'ID non valido');
  if (!(await assertClientAccess(id, req.user!))) throw new HttpError(404, 'Cliente non trovato o accesso negato');
  const [event] = await db.select().from(timelineEvents).where(and(eq(timelineEvents.id, eventId), eq(timelineEvents.clientId, id))).limit(1);
  if (!event) throw new HttpError(404, 'Nota non trovata');
  return event;
}

clientsRouter.put('/:id/timeline/:eventId', async (req, res, next) => {
  try {
    const event = await timelineEventOf(req);
    const [updated] = await db.update(timelineEvents).set(timelineFields(req.body || {}, event)).where(eq(timelineEvents.id, event.id)).returning();
    res.json({ event: updated });
  } catch (err) {
    next(err);
  }
});

clientsRouter.delete('/:id/timeline/:eventId', async (req, res, next) => {
  try {
    const event = await timelineEventOf(req);
    await db.delete(timelineEvents).where(eq(timelineEvents.id, event.id));
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

clientsRouter.post('/:id/timeline', async (req, res, next) => {
  try {
    const id = parseInt(String(req.params.id), 10);
    if (isNaN(id)) { res.status(400).json({ error: 'ID non valido' }); return; }
    const existing = await assertClientAccess(id, req.user!);
    if (!existing) { res.status(404).json({ error: 'Cliente non trovato o accesso negato' }); return; }

    const b = req.body || {};
    const fields = timelineFields(b, null);
    const eventType = b.eventType || 'NOTA';
    if (!EVENT_TYPES.has(eventType)) throw new HttpError(400, 'Tipo di evento non valido', { field: 'eventType' });
    const now = new Date().toISOString();
    const inserted = await db
      .insert(timelineEvents)
      .values({
        clientId: id,
        supplyPointId: assertSupplyPointOfClient(b.supplyPointId, id),
        contractId: assertContractOfClient(b.contractId, id),
        ...fields,
        eventType,
        createdByUserId: req.user!.id,
        createdAt: now
      })
      .returning();

    res.status(201).json({ event: inserted[0] });
  } catch (err) {
    next(err);
  }
});

/** Contatto dopo una telefonata o un messaggio: esito, nota e, se serve, il giorno in cui richiamare. */
clientsRouter.post('/:id/contacts', async (req, res, next) => {
  try {
    res.status(201).json(recordContact(await clientIdOf(req), req.user!.id, req.body || {}));
  } catch (err) {
    next(err);
  }
});

clientsRouter.post('/:id/callbacks/:callbackId/done', async (req, res, next) => {
  try {
    finishCallback(await clientIdOf(req), Number(req.params.callbackId) || 0, req.user!.id);
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

clientsRouter.delete('/:id', async (req, res, next) => {
  try {
    const id = parseInt(String(req.params.id), 10);
    if (isNaN(id)) { res.status(400).json({ error: 'ID non valido' }); return; }
    const existing = await assertClientAccess(id, req.user!);
    if (!existing) { res.status(404).json({ error: 'Cliente non trovato o accesso negato' }); return; }

    const files = storedFilesOf(id);
    await db.delete(clients).where(eq(clients.id, id));
    setAsideFiles(files);
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});
