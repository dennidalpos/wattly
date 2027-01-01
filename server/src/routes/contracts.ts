import { Router } from 'express';
import { eq } from 'drizzle-orm';
import { db, sqlite } from '../db/connection.js';
import { LIKE_TEXT, likeContains } from '../db/like.js';
import { styled } from '../db/text-case.js';
import { contracts, mediaFiles, suppliers, supplyPoints, timelineEvents } from '../db/schema.js';
import { assertClientAccess, assertSupplyPointOfClient, canAccessAll, HttpError, requireAuth } from '../middleware/auth.js';
import { SUPPLY_ADDRESS_COLUMNS, SUPPLY_ADDRESS_SQL, supplyAddressFromRow, supplyAddressParts } from '../services/clients/address.js';

const DEFAULT_MANDATE_CHANNEL = 'Senza mandato';
import { addMonthsIso } from '../../../shared/src/validators.js';
import { evaluateSupplierRules, type SupplierRulesConfig } from '../../../shared/src/supplier-rules-engine.js';
import { checkTerritorialSellability } from '../services/suppliers/territorial.js';
import { contractFilter, contractOrigin, mandateOwner, scopeOf, viewerOf } from '../services/clients/data-scope.js';
import { CONTACT_COLUMNS } from '../services/clients/client-contact.js';
import { assertSupplierVisible } from '../services/modules/module-scope.js';
import { hasRules, rulesFor, rulesLevel } from '../services/suppliers/affiliations.js';
import { getMandate, resolveContractMandate } from '../services/suppliers/mandates.js';
import { endingMandates, endingRecordFiles, ruleSourcesInfo, territorialSources } from '../services/suppliers/supplier-info.js';
import { contractPortalName, reversedContracts } from '../services/contracts/commissions.js';
import { findPlan } from '../services/contracts/mandate-plans.js';
import { lastContactId } from '../services/clients/callbacks.js';
import { NOT_RENEWED, renewedIds } from '../services/contracts/renewals.js';
import { getSettings } from '../services/system/settings.js';
import { latestBillDate } from '../services/documents/bill-date.js';
import { toPriceType } from '../services/contracts/price-type.js';
import { checkContractFields, supplierNameOf, yesNo } from '../services/contracts/contract-checks.js';
import { assertAgentCanCreateWork } from '../services/system/agent-rules.js';
import { copyModulisticaToClientMedia } from '../services/documents/pdf-ops.js';
import { localDay, localDayOf } from '../../../shared/src/local-day.js';
import { contactTypeFromClient } from '../../../shared/src/withdrawal.js';

const styleManual = (v: unknown): string | null => {
  const s = String(v ?? '').trim();
  return s ? styled('TESTO', s) : null;
};

/** Tipo prezzo da salvare; un valore non previsto si rifiuta, perché i filtri non lo troverebbero. */
function priceTypeForContract(v: unknown): string {
  const type = toPriceType(String(v));
  if (!type) throw new HttpError(400, 'Tipo prezzo non valido: usare FIX, VAR, MISTA, TUTELA o STG', { field: 'priceType' });
  return type;
}

/** CTE scelta dall'elenco: se intanto è stata tolta lo si dice, invece di un errore del database. */
function cteForContract(v: unknown): number | null {
  if (!v) return null;
  const id = Number(v);
  if (!Number.isInteger(id) || !sqlite.prepare('SELECT 1 FROM modulistica_items WHERE id = ?').get(id)) {
    throw new HttpError(400, 'La CTE scelta non c\'è più: aggiorna la pagina e scegline un\'altra', { field: 'cteModulisticaId' });
  }
  return id;
}

/** Utenza della pratica: del cliente, e luce con luce, gas con gas (una pratica dual può stare su entrambe). */
function supplyPointForContract(supplyPointId: unknown, clientId: number, commodity: string): number | null {
  const id = assertSupplyPointOfClient(supplyPointId, clientId);
  if (!id || commodity === 'DUAL') return id;
  const sp = sqlite.prepare('SELECT commodity FROM supply_points WHERE id = ?').get(id) as { commodity: string };
  if (sp.commodity === commodity) return id;
  throw new HttpError(400, commodity === 'GAS'
    ? 'La pratica è per il gas ma la fornitura scelta è un POD luce: scegli un PDR o cambia la commodity.'
    : 'La pratica è per la luce ma la fornitura scelta è un PDR gas: scegli un POD o cambia la commodity.', { field: 'supplyPointId' });
}

export const contractsRouter = Router();
contractsRouter.use(requireAuth);

contractsRouter.get('/', (req, res) => {
  const user = viewerOf(req);
  const all = canAccessAll(user);
  const status = String(req.query.status || '').trim();
  const supplier = String(req.query.supplier || '').trim();
  const commodity = String(req.query.commodity || '').trim();
  const priceType = String(req.query.priceType || '').trim();
  const q = String(req.query.q || '').trim().toLowerCase();
  const onlyExpiring = req.query.onlyExpiring === '1';
  const onlyPending = req.query.onlyPending === '1';
  const onlyDue = req.query.onlyDue === '1';
  const onlySchedule = req.query.onlySchedule === '1';
  const agentFilterId = req.query.agentId ? parseInt(String(req.query.agentId), 10) : null;

  const where: string[] = ['1=1'];
  const params: Array<string | number | null> = [];

  if (!all) {
    where.push('c.assigned_agent_id = ?');
    params.push(user.id);
  } else if (agentFilterId && !isNaN(agentFilterId)) {
    where.push('c.assigned_agent_id = ?');
    params.push(agentFilterId);
  }

  const scope = scopeOf(req);
  if (scope) where.push(contractFilter(scope).slice(5));
  if (status) { where.push('c.status = ?'); params.push(status); }
  const mandateFilter = String(req.query.mandateId || '').trim();
  if (mandateFilter === 'none') where.push('c.mandate_id IS NULL');
  else if (mandateFilter) { where.push('c.mandate_id = ?'); params.push(Number(mandateFilter)); }
  if (supplier) { where.push(`LOWER(c.supplier_name) ${LIKE_TEXT}`); params.push(likeContains(supplier.toLowerCase())); }
  if (commodity) { where.push('c.commodity = ?'); params.push(commodity); }
  if (priceType) { where.push('c.price_type = ?'); params.push(priceType); }
  if (onlyExpiring) { where.push('c.expiry_date IS NOT NULL'); }
  // Stesso criterio di «Scadenze entro N giorni» in Oggi, comprese quelle rimandate da un richiamo: scadute o in scadenza entro i giorni di preavviso
  if (onlyDue) {
    where.push("c.expiry_date IS NOT NULL AND c.expiry_date <= ? AND c.status IN ('ATTIVO','SCADUTO')");
    params.push(localDay(getSettings().expiryWarningDays));
  }
  // Scadenze: solo forniture in corso o scadute con una data di scadenza
  if (onlySchedule) where.push("c.expiry_date IS NOT NULL AND c.status IN ('ATTIVO','SCADUTO')");
  // Scadenze entro N giorni e Scadenze non mostrano le forniture già rinnovate; l'elenco normale sì
  if (onlyDue || onlySchedule) { where.push(NOT_RENEWED); params.push(JSON.stringify(renewedIds())); }
  if (onlyPending) { where.push("c.expiry_date IS NULL AND c.is_indefinite = 0 AND c.status NOT IN ('KO','CHIUSO','SUPERATO')"); }
  if (q) {
    const like = likeContains(q);
    where.push(`(LOWER(cl.display_name) ${LIKE_TEXT} OR LOWER(c.supplier_name) ${LIKE_TEXT} OR LOWER(COALESCE(c.offer_name,'')) ${LIKE_TEXT} OR LOWER(COALESCE(sp.code,'')) ${LIKE_TEXT} OR LOWER(COALESCE(c.crm_contract_code,'')) ${LIKE_TEXT}
      OR (sp.id IS NOT NULL AND LOWER(${SUPPLY_ADDRESS_SQL}) ${LIKE_TEXT}))`);
    params.push(like, like, like, like, like, like);
  }

  const rows = sqlite
    .prepare(
      `SELECT c.id, c.client_id as clientId, c.supply_point_id as supplyPointId,
              c.assigned_agent_id as assignedAgentId, c.supplier_id as supplierId,
              c.supplier_name as supplierName, c.mandate_channel as mandateChannel, c.mandate_id as mandateId, ${contractOrigin('c')} as origin,
              EXISTS (SELECT 1 FROM portal_contracts pc WHERE pc.contract_id = c.id) as fromPortal, ${contractPortalName('c')} as portalName, c.commodity, c.operation_type as operationType, c.offer_name as offerName,
              c.cte_code as cteCode, c.price_type as priceType, c.status,
              c.sign_date as signDate, c.portal_upload_date as portalUploadDate,
              c.activation_date as activationDate, c.duration_months as durationMonths,
              c.expiry_date as expiryDate, c.is_indefinite as isIndefinite,
              c.crm_contract_code as crmContractCode, c.partner_outcome as partnerOutcome,
              c.ko_reason as koReason, c.rid_flag as ridFlag, c.web_flag as webFlag,
              c.commission_expected as commissionExpected, c.commission_paid as commissionPaid,
              c.payment_date as paymentDate, c.commission_reversed as commissionReversed, c.reversal_date as reversalDate, c.contact_type as contactType, c.early_execution as earlyExecution, c.summary_sheet_date as summarySheetDate, c.contract_copy_date as contractCopyDate, c.notes,
              cl.display_name as clientName, cl.client_type as clientType, ${CONTACT_COLUMNS},
              sp.code as podPdr, u.full_name as agentName, ${SUPPLY_ADDRESS_COLUMNS}${onlySchedule ? ', lc.event_date as lastContactDate, lc.outcome as lastContactOutcome, r.due_date as callbackDate' : ''}
       FROM contracts c
       INNER JOIN clients cl ON c.client_id = cl.id
       LEFT JOIN supply_points sp ON c.supply_point_id = sp.id
       LEFT JOIN users u ON c.assigned_agent_id = u.id
       ${onlySchedule ? `LEFT JOIN callbacks r ON r.client_id = c.client_id AND r.done_at IS NULL LEFT JOIN timeline_events lc ON lc.id = ${lastContactId('c.client_id')}` : ''}
       WHERE ${where.join(' AND ')}
       ORDER BY CASE WHEN c.expiry_date IS NULL THEN 1 ELSE 0 END, c.expiry_date ASC, c.sign_date DESC, c.id DESC`
    )
    .all(...params) as Array<Record<string, unknown>>;

  const reversed = reversedContracts(all ? null : user.id);

  // Scadenze mostra anche i mandati e i loro documenti che finiscono
  const until = localDay(getSettings().expiryWarningDays);
  const followed = mandateOwner(req);
  res.json({
    ...(onlySchedule ? { mandates: endingMandates(followed, until), recordFiles: endingRecordFiles(followed, until) } : {}),
    expiryWarningDays: getSettings().expiryWarningDays,
    contracts: rows.map((r) => {
      // reversal: le cifre di Provvigioni per una pratica con uno storno, anche di una sola parte o di una sola fornitura
      const out: Record<string, unknown> = { supplyAddress: supplyAddressFromRow(r), reversal: reversed.get(Number(r.id)) ?? null };
      for (const [k, v] of Object.entries(r)) if (!/^(sp|cl)[A-Z]/.test(k)) out[k] = v;
      return out;
    })
  });
});

contractsRouter.post('/validate-rules', async (req, res, next) => {
  try {
    const b = req.body || {};
    const clientId = Number(b.clientId);
    const supplierSlug = String(b.supplierSlug || '').trim();
    const supplierId = b.supplierId ? Number(b.supplierId) : null;

    let supRow;
    if (supplierId) {
      const rows = await db.select().from(suppliers).where(eq(suppliers.id, supplierId)).limit(1);
      supRow = rows[0];
    } else if (supplierSlug) {
      const rows = await db.select().from(suppliers).where(eq(suppliers.slug, supplierSlug)).limit(1);
      supRow = rows[0];
    }
    if (!supRow) {
      res.status(404).json({ error: 'Fornitore non trovato per la verifica regole' });
      return;
    }
    assertSupplierVisible('id', supRow.id, 'supplierId');

    let clientObj = b.clientOverride || null;
    let mediaCats: string[] = Array.isArray(b.mediaCategories) ? b.mediaCategories : [];
    let spObj = b.supplyPointOverride || null;
    let agentId = req.user!.id;

    if (clientId) {
      const client = await assertClientAccess(clientId, req.user!);
      if (!client) { res.status(404).json({ error: 'Cliente non trovato o accesso negato' }); return; }
      clientObj = { ...client, ...b.clientOverride };
      agentId = client.assignedAgentId;

      const mRows = await db.select({ category: mediaFiles.category }).from(mediaFiles).where(eq(mediaFiles.clientId, clientId));
      mediaCats = mRows.map((m) => m.category);

      if (b.supplyPointId) {
        const spRows = await db.select().from(supplyPoints).where(eq(supplyPoints.id, Number(b.supplyPointId))).limit(1);
        if (spRows[0] && spRows[0].clientId === clientId) {
          spObj = { ...spRows[0], ...b.supplyPointOverride };
        }
      }
    }

    if (!clientObj) {
      res.status(400).json({ error: 'Dati cliente mancanti per la verifica' });
      return;
    }

    // Regole dell'affiliazione della pratica: il mandato si controlla come al salvataggio
    const mandate = resolveContractMandate(b.mandateId, agentId);
    const { rulesOf, note } = rulesFor({ user: req.user!, supplier: supRow, agentId, mandate: mandate && getMandate(mandate.id), asked: b.affiliation });
    const rules = rulesLevel(supRow.id, rulesOf.key).rules as unknown as SupplierRulesConfig;
    const commodity = b.commodity || spObj?.commodity || 'LUCE';
    const billDate = b.latestBillDate || (clientId && rules.maxBillAgeMonths ? await latestBillDate(clientId, commodity, spObj?.id ?? null, rules.maxBillAgeMonths) : null);
    const report = evaluateSupplierRules({
      supplierSlug: supRow.slug,
      supplierRules: rules,
      client: clientObj,
      supplyPoint: spObj,
      contract: {
        commodity,
        operationType: b.operationType || 'SWITCH',
        priceType: b.priceType || 'FIX',
        ridFlag: b.ridFlag ?? (clientObj.modalitaPagamento === 'SDD'),
        contactType: b.contactType || null,
        multisiteCount: b.multisiteCount ? Number(b.multisiteCount) : 1
      },
      mediaCategories: mediaCats,
      latestBillDate: billDate
    });

    const main = { via: clientObj.residenzaVia || null, civico: clientObj.residenzaCiv || null, cap: clientObj.residenzaCap || null, comune: clientObj.residenzaComune || null, provincia: clientObj.residenzaProv || null };
    // Comune, provincia e CAP dallo stesso indirizzo: quello dell'utenza o, se non ne ha uno suo, la residenza
    const place = spObj && (spObj.via || spObj.comune || spObj.cap) ? supplyAddressParts({ ...spObj, sameAsMain: spObj.indirizzoUgualePrincipale ?? false }, main) : main;
    const terr = checkTerritorialSellability({
      affiliation: rulesOf.key,
      supplierSlug: supRow.slug,
      commodity,
      comune: place.comune || null,
      provincia: place.provincia || null,
      cap: place.cap || null,
      remiCode: spObj?.gasRemi || null
    });
    if (terr.status !== 'NOT_APPLICABLE') {
      report.blockers.push(...terr.blockers);
      report.warnings.push(...terr.warnings);
      report.info.push(...terr.info);
      report.status = report.blockers.length > 0 ? 'BLOCKED' : report.warnings.length > 0 ? 'WARNING' : 'OK';
    }

    // Senza regole non si può dire che va bene: si dice che mancano
    if (!hasRules(rules)) {
      report.warnings.unshift({
        severity: 'WARNING', code: 'NESSUNA_REGOLA', title: 'Nessuna regola registrata per questo fornitore',
        detail: rulesOf.key ? 'Né il fornitore né l\'agenzia o il mandato scelti hanno regole: controlla sui documenti del fornitore.' : 'Il fornitore non ha regole sue: scegli l\'agenzia o il mandato, oppure controlla sui documenti del fornitore.'
      });
      if (report.status === 'OK') report.status = 'WARNING';
    }
    // Solo un avviso: l'esito resta quello delle regole
    if (note) report.info.unshift(note);

    res.json({ supplier: { id: supRow.id, name: supRow.name, slug: supRow.slug }, rulesOf, report, territorial: terr, sources: ruleSourcesInfo(supRow.slug, rules, territorialSources()(supRow.slug, rulesOf.key ?? undefined)) });
  } catch (err) {
    next(err);
  }
});

contractsRouter.post('/', async (req, res, next) => {
  try {
    const user = req.user!;
    const b = req.body || {};
    const clientId = Number(b.clientId);
    if (!clientId) { res.status(400).json({ error: 'clientId obbligatorio' }); return; }

    const client = await assertClientAccess(clientId, user);
    if (!client) { res.status(404).json({ error: 'Cliente non trovato o accesso negato' }); return; }
    assertAgentCanCreateWork(user, client.assignedAgentId);

    const supplierId = b.supplierId ? Number(b.supplierId) : null;
    const listName = supplierNameOf(supplierId);
    const supplierName = String(b.supplierName || '').trim() || listName;
    if (!supplierName) throw new HttpError(400, 'Fornitore obbligatorio', { field: 'supplierId' });
    checkContractFields(b, null);

    const durationMonths = b.durationMonths ? Number(b.durationMonths) : null;
    let expiryDate = b.expiryDate || null;
    if (!expiryDate && b.activationDate && durationMonths && !b.isIndefinite) {
      expiryDate = addMonthsIso(b.activationDate, durationMonths);
    }

    const now = new Date().toISOString();
    // Mandato (lotto v7): deve essere dell'agente che ha in carico il cliente
    const mandate = resolveContractMandate(b.mandateId, client.assignedAgentId);
    // Provvigione attesa lasciata vuota: si prende dal piano del mandato, se c'è (D5)
    const typedCommission = b.commissionExpected !== '' && b.commissionExpected != null ? Number(b.commissionExpected) : null;
    // Data firma lasciata vuota: resta vuota e si vede in Da completare; oggi vale solo se il campo non arriva e per scegliere il piano
    const signDate: string | null = b.signDate === undefined ? localDayOf(now) : b.signDate || null;
    const plan = mandate && typedCommission === null && (b.commissionPaid === '' || b.commissionPaid == null)
      ? findPlan(mandate.id, { supplierId, commodity: b.commodity || 'LUCE', offerName: b.offerName || null, clientType: client.clientType, signDate })
      : null;
    const cteModulisticaId = cteForContract(b.cteModulisticaId);
    const inserted = await db
      .insert(contracts)
      .values({
        clientId,
        supplyPointId: supplyPointForContract(b.supplyPointId, clientId, b.commodity || 'LUCE'),
        // La pratica appartiene sempre all'assegnatario del cliente
        assignedAgentId: client.assignedAgentId,
        supplierId,
        supplierName,
        mandateId: mandate?.id ?? null,
        mandateChannel: mandate?.label || b.mandateChannel || DEFAULT_MANDATE_CHANNEL,
        commodity: b.commodity || 'LUCE',
        operationType: b.operationType || 'SWITCH',
        offerName: cteModulisticaId ? (b.offerName || null) : styleManual(b.offerName),
        cteCode: b.cteCode || null,
        priceType: b.priceType ? priceTypeForContract(b.priceType) : 'FIX',
        status: b.status || 'FIRMATO',
        signDate,
        portalUploadDate: b.portalUploadDate || null,
        activationDate: b.activationDate || null,
        durationMonths,
        expiryDate,
        isIndefinite: Boolean(b.isIndefinite),
        crmContractCode: b.crmContractCode || null,
        partnerOutcome: styleManual(b.partnerOutcome),
        koReason: styleManual(b.koReason),
        ridFlag: Boolean(b.ridFlag),
        webFlag: Boolean(b.webFlag),
        commissionExpected: plan ? plan.amount : typedCommission,
        commissionPaid: b.commissionPaid !== '' && b.commissionPaid != null ? Number(b.commissionPaid) : null,
        paymentDate: b.paymentDate || null,
        prevHolderName: b.prevHolderName || null,
        prevHolderCfPiva: b.prevHolderCfPiva || null,
        // Se non arrivano, la proposta è quella del cliente (la stessa del modulo); il suo «no» può essere solo «mai chiesto»: resta non indicata
        contactType: b.contactType === undefined ? contactTypeFromClient(client.modalitaContatto) : b.contactType || null,
        earlyExecution: b.earlyExecution === undefined ? client.rinunciaRipensamento || null : yesNo(b.earlyExecution),
        summarySheetDate: b.summarySheetDate || null,
        contractCopyDate: b.contractCopyDate || null,
        cteModulisticaId,
        hasPenalties: b.hasPenalties === true || b.hasPenalties === '1' ? true : b.hasPenalties === false || b.hasPenalties === '0' ? false : null,
        penaltiesNotes: styleManual(b.penaltiesNotes),
        sourceSection: 'MANUAL',
        notes: b.notes || null,
        createdAt: now,
        updatedAt: now
      })
      .returning();

    const created = inserted[0];
    let attachedCte: { mediaId: number; fileName: string; filledCount: number } | null = null;
    if (created.cteModulisticaId && b.attachCteToClient !== false) {
      try {
        attachedCte = await copyModulisticaToClientMedia({
          modulisticaItemId: created.cteModulisticaId,
          clientId,
          contractId: created.id,
          supplyPointId: created.supplyPointId,
          category: 'CTE_PRECOMPILATA',
          userId: user.id,
          autoPrefill: b.autoPrefillCte !== false
        });
      } catch {
        // Non blocca la creazione della pratica se il file sorgente manca sul disco
      }
    }
    await db.insert(timelineEvents).values({
      clientId,
      supplyPointId: created.supplyPointId,
      contractId: created.id,
      eventDate: created.signDate || localDayOf(now),
      eventType: created.operationType === 'VOLTURA' ? 'VOLTURA' : created.operationType === 'SUBENTRO' ? 'SUBENTRO' : 'SWITCH_FIRMATO',
      supplierName: created.supplierName,
      offerCte: created.offerName || created.cteCode,
      title: `Nuova pratica ${created.operationType}: ${created.supplierName} (${created.commodity})`,
      description: [created.offerName, `Stato: ${created.status}`, created.hasPenalties ? 'Con penali' : null, created.expiryDate ? `Scadenza: ${created.expiryDate}` : null].filter(Boolean).join(' · '),
      createdByUserId: user.id,
      createdAt: now
    });

    res.status(201).json({ contract: created, commissionFromPlan: plan ? plan.amount : null, attachedCte });
  } catch (err) {
    next(err);
  }
});

/**
 * Collegamento in blocco (lotto v10, 5I.3): collega le pratiche scelte a un mandato, oppure le scollega (mandateId null).
 * Il mandato deve essere dell'agente che ha in carico ciascuna pratica: le pratiche di altri agenti vengono saltate
 * e conteggiate nella risposta. Tutto in una transazione.
 */
contractsRouter.post('/bulk-mandate', (req, res) => {
  const user = req.user!;
  const b = req.body || {};
  const ids: number[] = Array.isArray(b.contractIds) ? [...new Set<number>(b.contractIds.map(Number).filter((n: number) => Number.isInteger(n) && n > 0))] : [];
  if (ids.length === 0) { res.status(400).json({ error: 'Nessuna pratica indicata' }); return; }
  if (ids.length > 5000) { res.status(400).json({ error: 'Troppe pratiche in una sola volta (massimo 5000)' }); return; }
  const unlink = b.mandateId === null || b.mandateId === '' || b.mandateId === undefined;
  const mandate = unlink ? null : getMandate(Number(b.mandateId));
  if (!unlink && !mandate) { res.status(400).json({ error: 'Mandato inesistente' }); return; }
  if (mandate && !canAccessAll(user) && mandate.userId !== user.id) { res.status(404).json({ error: 'Mandato non trovato' }); return; }

  const sel = sqlite.prepare('SELECT c.id, cl.assigned_agent_id as agentId FROM contracts c JOIN clients cl ON cl.id = c.client_id WHERE c.id = ?');
  const upd = unlink
    ? sqlite.prepare('UPDATE contracts SET mandate_id = NULL, mandate_channel = ?, updated_at = ? WHERE id = ?')
    : sqlite.prepare('UPDATE contracts SET mandate_id = ?, mandate_channel = ?, updated_at = ? WHERE id = ?');
  const now = new Date().toISOString();
  let updated = 0;
  let otherAgent = 0;
  let notFound = 0;
  sqlite.exec('BEGIN');
  try {
    for (const id of ids) {
      const r = sel.get(id) as { id: number; agentId: number } | undefined;
      if (!r || (!canAccessAll(user) && Number(r.agentId) !== user.id)) { notFound++; continue; }
      if (mandate && Number(r.agentId) !== mandate.userId) { otherAgent++; continue; }
      if (unlink) upd.run(DEFAULT_MANDATE_CHANNEL, now, id); else upd.run(mandate!.id, mandate!.label, now, id);
      updated++;
    }
    sqlite.exec('COMMIT');
  } catch (e) {
    sqlite.exec('ROLLBACK');
    throw e;
  }
  res.json({ updated, skippedOtherAgent: otherAgent, skippedNotFound: notFound, mandate: mandate ? { id: mandate.id, label: mandate.label } : null });
});

contractsRouter.put('/:id', async (req, res, next) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (isNaN(id)) { res.status(400).json({ error: 'ID non valido' }); return; }

    const existingRows = await db.select().from(contracts).where(eq(contracts.id, id)).limit(1);
    if (existingRows.length === 0) { res.status(404).json({ error: 'Contratto non trovato' }); return; }
    const existing = existingRows[0];

    const client = await assertClientAccess(existing.clientId, req.user!);
    if (!client) { res.status(403).json({ error: 'Accesso negato' }); return; }

    const b = req.body || {};
    checkContractFields(b, existing);
    const supplierId = b.supplierId !== undefined ? (b.supplierId ? Number(b.supplierId) : null) : existing.supplierId;
    // Con un altro fornitore dell'elenco cambia anche il nome, se non ne arriva uno scritto apposta
    const listName = supplierId !== existing.supplierId ? supplierNameOf(supplierId) : null;
    const supplierName = String(b.supplierName ?? listName ?? existing.supplierName).trim();
    if (!supplierName) throw new HttpError(400, 'Fornitore obbligatorio', { field: 'supplierId' });
    const activationDate = b.activationDate !== undefined ? (b.activationDate || null) : existing.activationDate;
    const durationMonths = b.durationMonths !== undefined ? (b.durationMonths ? Number(b.durationMonths) : null) : existing.durationMonths;
    const isIndefinite = b.isIndefinite !== undefined ? Boolean(b.isIndefinite) : existing.isIndefinite;
    let expiryDate = b.expiryDate !== undefined ? (b.expiryDate || null) : existing.expiryDate;
    const termChanged = activationDate !== existing.activationDate || durationMonths !== existing.durationMonths;
    // Scadenza calcolata dall'app e non ritoccata a mano: segue attivazione e durata corrette
    const autoExpiry = existing.activationDate && existing.durationMonths ? addMonthsIso(existing.activationDate, existing.durationMonths) : null;
    const followsTerm = termChanged && Boolean(expiryDate) && expiryDate === existing.expiryDate && expiryDate === autoExpiry;
    if ((!expiryDate || followsTerm) && activationDate && durationMonths && !isIndefinite) {
      expiryDate = addMonthsIso(activationDate, durationMonths);
    }

    const now = new Date().toISOString();
    const newStatus = b.status ?? existing.status;
    const newCommodity = b.commodity ?? existing.commodity;
    // Storno: sempre un importo positivo; senza importo non resta nemmeno la data
    const commissionReversed = b.commissionReversed === undefined ? existing.commissionReversed
      : b.commissionReversed === '' || b.commissionReversed === null ? null : Math.abs(Number(b.commissionReversed));
    const reversalDate = commissionReversed === null ? null : b.reversalDate !== undefined ? (b.reversalDate || null) : existing.reversalDate;
    const spChanged = (b.supplyPointId !== undefined && Number(b.supplyPointId || 0) !== Number(existing.supplyPointId || 0)) || newCommodity !== existing.commodity;
    const newSupplyPointId = spChanged ? supplyPointForContract(b.supplyPointId !== undefined ? b.supplyPointId : existing.supplyPointId, existing.clientId, newCommodity) : existing.supplyPointId;
    // Mandato: se indicato deve essere dell'agente che ha in carico il cliente; '' / null lo scollega
    const mandate = b.mandateId !== undefined ? resolveContractMandate(b.mandateId, client.assignedAgentId) : undefined;

    const nextCteId = b.cteModulisticaId !== undefined ? cteForContract(b.cteModulisticaId) : existing.cteModulisticaId;
    const pickedNewCte = nextCteId !== null && b.cteModulisticaId !== undefined && Number(b.cteModulisticaId) !== existing.cteModulisticaId;
    await db
      .update(contracts)
      .set({
        supplyPointId: newSupplyPointId,
        assignedAgentId: client.assignedAgentId,
        supplierId,
        supplierName,
        mandateId: mandate === undefined ? existing.mandateId : mandate?.id ?? null,
        // Scollegato dal mandato, il nome di quello di prima direbbe che c'è ancora
        mandateChannel: mandate ? mandate.label : b.mandateChannel ?? (mandate === null && existing.mandateId !== null ? DEFAULT_MANDATE_CHANNEL : existing.mandateChannel),
        commodity: newCommodity,
        operationType: b.operationType ?? existing.operationType,
        offerName: b.offerName !== undefined && b.offerName !== existing.offerName
          ? (pickedNewCte ? (b.offerName || null) : styleManual(b.offerName))
          : existing.offerName,
        cteCode: b.cteCode !== undefined ? (b.cteCode || null) : existing.cteCode,
        priceType: b.priceType && b.priceType !== existing.priceType ? priceTypeForContract(b.priceType) : existing.priceType,
        status: newStatus,
        signDate: b.signDate !== undefined ? (b.signDate || null) : existing.signDate,
        portalUploadDate: b.portalUploadDate !== undefined ? (b.portalUploadDate || null) : existing.portalUploadDate,
        activationDate,
        durationMonths,
        expiryDate,
        isIndefinite,
        crmContractCode: b.crmContractCode !== undefined ? (b.crmContractCode || null) : existing.crmContractCode,
        partnerOutcome: b.partnerOutcome !== undefined && b.partnerOutcome !== existing.partnerOutcome ? styleManual(b.partnerOutcome) : existing.partnerOutcome,
        koReason: b.koReason !== undefined && b.koReason !== existing.koReason ? styleManual(b.koReason) : existing.koReason,
        ridFlag: b.ridFlag !== undefined ? Boolean(b.ridFlag) : existing.ridFlag,
        webFlag: b.webFlag !== undefined ? Boolean(b.webFlag) : existing.webFlag,
        commissionExpected: b.commissionExpected !== undefined ? (b.commissionExpected === '' || b.commissionExpected === null ? null : Number(b.commissionExpected)) : existing.commissionExpected,
        commissionPaid: b.commissionPaid !== undefined ? (b.commissionPaid === '' || b.commissionPaid === null ? null : Number(b.commissionPaid)) : existing.commissionPaid,
        paymentDate: b.paymentDate !== undefined ? (b.paymentDate || null) : existing.paymentDate,
        commissionReversed,
        reversalDate,
        prevHolderName: b.prevHolderName !== undefined ? (b.prevHolderName || null) : existing.prevHolderName,
        prevHolderCfPiva: b.prevHolderCfPiva !== undefined ? (b.prevHolderCfPiva || null) : existing.prevHolderCfPiva,
        contactType: b.contactType !== undefined ? (b.contactType || null) : existing.contactType,
        earlyExecution: b.earlyExecution !== undefined ? yesNo(b.earlyExecution) : existing.earlyExecution,
        summarySheetDate: b.summarySheetDate !== undefined ? (b.summarySheetDate || null) : existing.summarySheetDate,
        contractCopyDate: b.contractCopyDate !== undefined ? (b.contractCopyDate || null) : existing.contractCopyDate,
        cteModulisticaId: nextCteId,
        hasPenalties: b.hasPenalties !== undefined
          ? (b.hasPenalties === true || b.hasPenalties === '1' ? true : b.hasPenalties === false || b.hasPenalties === '0' ? false : null)
          : existing.hasPenalties,
        penaltiesNotes: b.penaltiesNotes !== undefined && b.penaltiesNotes !== existing.penaltiesNotes ? styleManual(b.penaltiesNotes) : existing.penaltiesNotes,
        notes: b.notes !== undefined ? (b.notes || null) : existing.notes,
        updatedAt: now
      })
      .where(eq(contracts.id, id));

    if (newStatus !== existing.status || (activationDate && activationDate !== existing.activationDate)) {
      await db.insert(timelineEvents).values({
        clientId: existing.clientId,
        supplyPointId: newSupplyPointId,
        contractId: id,
        // La data di attivazione vale per l'attivazione; ogni altro cambio di stato è di oggi
        eventDate: activationDate && (activationDate !== existing.activationDate || newStatus === 'ATTIVO') ? activationDate : localDayOf(now),
        eventType: newStatus === 'KO' ? 'KO' : newStatus === 'PAGATO' ? 'PAGAMENTO' : newStatus === 'ATTIVO' ? 'ATTIVAZIONE' : 'NOTA',
        supplierName,
        offerCte: b.offerName ?? existing.offerName,
        title: `Aggiornamento pratica: ${existing.status} → ${newStatus}`,
        description: [b.koReason, expiryDate ? `Scadenza CE: ${expiryDate}` : null].filter(Boolean).join(' · ') || 'Stato pratica aggiornato',
        createdByUserId: req.user!.id,
        createdAt: now
      });
    }

    const updated = await db.select().from(contracts).where(eq(contracts.id, id)).limit(1);
    res.json({ contract: updated[0] });
  } catch (err) {
    next(err);
  }
});

contractsRouter.delete('/:id', async (req, res, next) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (isNaN(id)) { res.status(400).json({ error: 'ID non valido' }); return; }
    const existingRows = await db.select().from(contracts).where(eq(contracts.id, id)).limit(1);
    if (existingRows.length === 0) { res.status(404).json({ error: 'Contratto non trovato' }); return; }
    const client = await assertClientAccess(existingRows[0].clientId, req.user!);
    if (!client) { res.status(403).json({ error: 'Accesso negato' }); return; }

    await db.delete(contracts).where(eq(contracts.id, id));
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});
