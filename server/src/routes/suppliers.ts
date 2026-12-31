import { styled } from '../db/text-case.js';
import { Router } from 'express';
import { asc, eq, sql } from 'drizzle-orm';
import { db, inTransaction, sqlite } from '../db/connection.js';
import { suppliers } from '../db/schema.js';
import { can, canAccessAll, HttpError, requireAuth, requirePermission } from '../middleware/auth.js';
import { mandateOwner, viewerOf } from '../services/clients/data-scope.js';
import { checkTerritorialSellability } from '../services/suppliers/territorial.js';
import { MANDATE_TO_CONFIGURE, ruleSourcesInfo, supplierMandates, territorialSources, UNUSED_SUPPLIERS } from '../services/suppliers/supplier-info.js';
import { affiliationKey, agencyOfKey, agentAffiliations, assertRulesVersion, hasRules, isPlaceholder, mergeDifferences, rulesFor, rulesLevel, rulesVersion, saveDifferences, savedDifferences, visibleAffiliations, zoneAffiliations } from '../services/suppliers/affiliations.js';
import { rulesOrigins } from '../services/suppliers/module-rules.js';
import { activeModules } from '../plugins/index.js';
import { RULES_TO_COMPLETE, defaultSupplierRules, refreshCodesText, uniqueSupplierSlug } from '../services/suppliers/mandates.js';
import { LOGO_DATA_URL_RE } from '../services/system/settings.js';
import { findSiteLogos } from '../services/suppliers/site-logos.js';
import { getSupplierLogo, isKnownSupplier, listSupplierLogos, mergeSupplierLogos, removeSupplierLogo, saveSupplierLogo } from '../services/suppliers/supplier-logos.js';
import { companyContacts } from '../services/suppliers/company-checks.js';
import { computeCatalogDivergences } from '../services/suppliers/supplier-catalog.js';
import { assertNotHiddenName, assertSupplierVisible, availableDocument, visibleDocument, visibleSupplier } from '../services/modules/module-scope.js';
import { recordFilesOf, setAsideFiles } from '../services/files/removed-files.js';
import { onlyDifferences, readRuleValue, RULE_FIELD_OF, type RuleField } from '../../../shared/src/supplier-rule-fields.js';
import { localDay } from '../../../shared/src/local-day.js';

export const suppliersRouter = Router();
suppliersRouter.use(requireAuth);

suppliersRouter.get('/', async (req, res, next) => {
  try {
    const user = req.user!;
    const viewer = viewerOf(req);
    const all = canAccessAll(viewer);
    const list = await db.select().from(suppliers).where(sql.raw(visibleSupplier('suppliers'))).orderBy(asc(suppliers.priorityRank));
    const activeOnly = req.query.activeOnly === '1' || req.query.activeOnly === 'true';
    const filteredList = activeOnly ? list.filter((s) => s.isActive !== false) : list;

    const statsRows = sqlite
      .prepare(
        `SELECT supplier_id, supplier_name, COUNT(*) as total,
           SUM(CASE WHEN status = 'KO' THEN 1 ELSE 0 END) as ko_count,
           SUM(CASE WHEN status IN ('ATTIVO','PAGATO','DA_FATTURARE') THEN 1 ELSE 0 END) as ok_count
         FROM contracts
         ${all ? '' : 'WHERE assigned_agent_id = ?'}
         GROUP BY supplier_id, supplier_name`
      )
      .all(...(all ? [] : [viewer.id])) as Array<{
      supplier_id: number | null;
      supplier_name: string;
      total: number;
      ko_count: number;
      ok_count: number;
    }>;

    const statsMap = new Map<number, { total: number; koCount: number; okCount: number }>();
    for (const r of statsRows) {
      if (r.supplier_id) {
        const cur = statsMap.get(r.supplier_id) || { total: 0, koCount: 0, okCount: 0 };
        cur.total += r.total;
        cur.koCount += r.ko_count;
        cur.okCount += r.ok_count;
        statsMap.set(r.supplier_id, cur);
      }
    }

    // 5B.4 — CTE in scadenza (30 gg) per fornitore, calcolate sulla data di scadenza
    const in30 = localDay(30);
    const cteRows = sqlite
      .prepare(
        `SELECT supplier_slug as slug, SUM(expiry_date <= ?) as expiring, COUNT(*) as total
         FROM modulistica_items WHERE category = 'CTE' AND ${availableDocument()} AND supplier_slug IS NOT NULL AND expiry_date IS NOT NULL AND expiry_date <> '' AND ${visibleDocument()}
         GROUP BY supplier_slug`
      )
      .all(in30) as unknown as Array<{ slug: string; expiring: number; total: number }>;
    const cteMap = new Map(cteRows.map((r) => [r.slug, { expiring: Number(r.expiring || 0), total: Number(r.total || 0) }]));

    // Stato del mandato dai mandati registrati: tutti per chi li gestisce, solo i propri per gli altri
    const mandates = supplierMandates(mandateOwner(req));
    const territorial = territorialSources();
    const origins = can(user, 'suppliers.manage') ? rulesOrigins(activeModules) : null;
    const unused = new Set(can(user, 'suppliers.manage') ? (sqlite.prepare(UNUSED_SUPPLIERS).all() as Array<{ id: number }>).map((s) => s.id) : []);
    const divSummary = computeCatalogDivergences({ includeAcknowledged: false });
    const divCountMap = new Map<number, number>();
    for (const d of divSummary.divergences) divCountMap.set(d.supplierId, (divCountMap.get(d.supplierId) ?? 0) + 1);
    /** Affiliazioni del fornitore che l'utente può leggere, con ciò che vale prima delle modifiche a mano (`base`) e le modifiche; `own` = la vende anche l'utente */
    const affiliations = (s: (typeof list)[number]) => {
      const visible = visibleAffiliations(user, s);
      if (!visible.length) return [];
      const [differences, zones] = [savedDifferences(s.id), zoneAffiliations(s.slug)];
      const own = agentAffiliations(user.id, s.slug);
      return visible.map((a) => {
        const { base, rules, module } = rulesLevel(s.id, a.key);
        const [hand, tables] = [differences.get(a.key) || {}, territorial(s.slug, a.key)];
        return {
          ...a, own: own.some((o) => o.key === a.key), base, differences: hand, fromModule: module !== null, hasRules: hasRules(rules), rulesVersion: rulesVersion(base, hand),
          rulesOrigin: origins?.(s.slug, module, hand) ?? null, sources: ruleSourcesInfo(s.slug, rules, tables), ownZones: zones.has(a.key), territorialSources: tables
        };
      });
    };

    res.json({
      suppliers: filteredList.map((s) => ({ s, level: rulesLevel(s.id) })).map(({ s, level }) => ({
        ...s,
        isActive: s.isActive !== false,
        openDivergencesCount: divCountMap.get(s.id) ?? 0,
        /** Regole del fornitore, il livello più generale: vuote finché non si scrivono */
        rules: level.rules,
        hasRules: hasRules(level.rules),
        rulesVersion: rulesVersion(level.rules),
        /** Modulo che non è di nessuna agenzia da cui vengono le regole, per chi le gestisce; null = scritte a mano */
        rulesOrigin: origins?.(s.slug, level.module, writtenRules(s.rulesJson, level.base)) ?? null,
        sources: ruleSourcesInfo(s.slug, level.rules, territorial(s.slug)),
        mandate: mandates.get(s.id) || null,
        mandateToConfigure: s.category === MANDATE_TO_CONFIGURE && !mandates.has(s.id),
        territorialSources: territorial(s.slug),
        affiliations: affiliations(s),
        canDelete: unused.has(s.id),
        stats: statsMap.get(s.id) || { total: 0, koCount: 0, okCount: 0 },
        cte: cteMap.get(s.slug) || { expiring: 0, total: 0 }
      })),
      openDivergencesTotal: divSummary.openCount,
      catalogLoaded: divSummary.catalogLoaded
    });
  } catch (err) {
    next(err);
  }
});

// ---------------- Loghi ----------------

suppliersRouter.get('/logos', (_req, res) => {
  res.json(listSupplierLogos());
});

/** Un SVG aperto da solo non può eseguire script: CSP sandbox e nessuna risorsa esterna (come il logo dell'organizzazione). */
suppliersRouter.get('/logo/:slug', (req, res) => {
  const logo = getSupplierLogo(String(req.params.slug));
  if (!logo) { res.status(404).json({ error: 'Nessun logo impostato' }); return; }
  res.setHeader('Content-Type', logo.type);
  res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; img-src data:; sandbox");
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'private, max-age=86400');
  res.send(logo.data);
});

suppliersRouter.put('/logo/:slug', requirePermission('suppliers.manage'), (req, res) => {
  const slug = String(req.params.slug).toLowerCase();
  if (!isKnownSupplier(slug)) { res.status(404).json({ error: 'Fornitore non trovato' }); return; }
  assertSupplierVisible('slug', slug);
  const m = LOGO_DATA_URL_RE.exec(String(req.body?.image || ''));
  // Scelto tra le immagini del sito del fornitore: si ricorda da quale sito
  const site = typeof req.body?.site === 'string' && /^https:\/\/\S{4,300}$/.test(req.body.site) ? req.body.site : null;
  if (!m || !saveSupplierLogo(slug, Buffer.from(m[2], 'base64'), site ? 'SITO' : 'MANUALE', site)) { res.status(400).json({ error: 'Logo: immagine PNG, JPEG, WebP o SVG fino a 512 KB' }); return; }
  res.json({ ok: true });
});

/** Immagini del sito del fornitore che possono essere il logo: sceglie l'utente, qui non si salva nulla. */
suppliersRouter.post('/logo-from-site', requirePermission('suppliers.manage'), async (req, res) => {
  res.json(await findSiteLogos(String(req.body?.site || '')));
});

suppliersRouter.delete('/logo/:slug', requirePermission('suppliers.manage'), (req, res) => {
  assertSupplierVisible('slug', String(req.params.slug));
  removeSupplierLogo(String(req.params.slug));
  res.json({ ok: true });
});

function cleanWebsite(value: unknown): string | null | undefined {
  if (value === undefined) return undefined;
  const raw = String(value ?? '').trim();
  if (!raw) return null;
  const candidate = /^[a-z]+:\/\//i.test(raw) ? raw : `https://${raw}`;
  let url: URL;
  try { url = new URL(candidate); } catch { throw new HttpError(400, 'Sito web non valido: es. https://www.esempio.it', { field: 'website' }); }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new HttpError(400, 'Il sito web deve iniziare con http:// o https://', { field: 'website' });
  return url.href;
}

function cleanCommodities(value: unknown): string | null | undefined {
  if (value === undefined) return undefined;
  const raw = String(value ?? '').trim().toUpperCase();
  if (!raw) return null;
  if (raw === 'POWER' || raw === 'GAS' || raw === 'DUAL') return raw;
  throw new HttpError(400, 'Fornitura non valida: scegli Luce, Gas o Luce e Gas.', { field: 'commodities' });
}

const optText = (v: unknown): string | null | undefined => (v === undefined ? undefined : String(v ?? '').trim() || null);

/**
 * Nuovo fornitore (lotto v7): qualsiasi utente può aggiungerlo per un mandato diretto o per un'agenzia.
 * Nasce con regole "tutto ammesso" da completare nella sua pagina; se la P.IVA o il nome esistono già restituisce quello.
 */
suppliersRouter.post('/', (req, res) => {
  const name = styled('NOME', String(req.body?.name || '').trim().replace(/\s+/g, ' '));
  if (name.length < 2) { res.status(400).json({ error: 'Nome del fornitore obbligatorio' }); return; }
  assertNotHiddenName(name, 'name');
  const contacts = companyContacts(req.body || {}, null);
  const existingByVat = contacts.partitaIva
    ? (sqlite.prepare('SELECT id, slug, name FROM suppliers WHERE partita_iva = ?').get(contacts.partitaIva) as Record<string, unknown> | undefined)
    : undefined;
  const existing = existingByVat ?? (sqlite.prepare('SELECT * FROM suppliers WHERE LOWER(TRIM(name)) = LOWER(?)').get(name) as Record<string, unknown> | undefined);
  if (existing) { res.json({ supplier: { id: existing.id, slug: existing.slug, name: existing.name }, existing: true }); return; }
  const website = cleanWebsite(req.body?.website) ?? null;
  const commodities = cleanCommodities(req.body?.commodities) ?? null;
  const legalName = optText(req.body?.legalName) ?? null;
  const address = optText(req.body?.address) ?? null;
  const customerContacts = optText(req.body?.customerContacts) ?? null;
  const isActive = req.body?.isActive === undefined ? 1 : req.body.isActive ? 1 : 0;
  const slug = uniqueSupplierSlug(name);
  const now = new Date().toISOString();
  const info = sqlite
    .prepare(
      `INSERT INTO suppliers (slug, name, category, priority_rank, is_active_mandate, rules_json, notes, partita_iva, referente, email, pec, telefono, legal_name, website, address, customer_contacts, commodities, is_active, updated_at)
       VALUES (?, ?, 'MANDATE_AVAILABLE', 99, 1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(slug, name, JSON.stringify(defaultSupplierRules(slug, name)), String(req.body?.notes || '').trim() || `Inserito da ${req.user!.fullName}`,
      contacts.partitaIva ?? null, String(req.body?.referente || '').trim() || null, contacts.email ?? null, contacts.pec ?? null, contacts.telefono ?? null,
      legalName, website, address, customerContacts, commodities, isActive, now);
  res.status(201).json({ supplier: { id: Number(info.lastInsertRowid), slug, name }, existing: false });
});

/** Attiva o disattiva in blocco (non trattati) i fornitori selezionati. */
suppliersRouter.patch('/bulk-active', requirePermission('suppliers.manage'), (req, res) => {
  const ids = Array.isArray(req.body?.ids) ? [...new Set((req.body.ids as unknown[]).map((x) => Number(x)).filter((n) => Number.isInteger(n) && n > 0))] : [];
  if (!ids.length) throw new HttpError(400, 'Seleziona almeno un fornitore.');
  if (ids.length > 500) throw new HttpError(400, 'Troppi fornitori selezionati.');
  const isActive = req.body?.isActive ? 1 : 0;
  const now = new Date().toISOString();
  let updated = 0;
  inTransaction(() => {
    const stmt = sqlite.prepare('UPDATE suppliers SET is_active = ?, updated_at = ? WHERE id = ?');
    for (const id of ids) {
      assertSupplierVisible('id', id);
      updated += Number(stmt.run(isActive, now, id).changes);
    }
  });
  res.json({ updated, isActive: Boolean(isActive) });
});

suppliersRouter.put('/:id', requirePermission('suppliers.manage'), async (req, res, next) => {
  try {
    const id = parseInt(String(req.params.id), 10);
    if (isNaN(id)) { res.status(400).json({ error: 'ID non valido' }); return; }
    const existing = (await db.select().from(suppliers).where(eq(suppliers.id, id)).limit(1))[0];
    if (!existing) { res.status(404).json({ error: 'Fornitore non trovato' }); return; }
    assertSupplierVisible('id', id);
    const b = (req.body || {}) as Record<string, unknown>;
    const { isActiveMandate, notes, rules } = b;
    const now = new Date().toISOString();
    const update: Partial<typeof suppliers.$inferInsert> = { ...companyContacts(b, existing as unknown as Record<string, unknown>) };
    if (typeof isActiveMandate === 'boolean') update.isActiveMandate = isActiveMandate;
    if (typeof b.isActive === 'boolean') update.isActive = b.isActive;
    if (typeof notes === 'string') update.notes = notes.trim() || null;
    if (typeof b.referente === 'string') update.referente = b.referente.trim() || null;
    const legalName = optText(b.legalName);
    if (legalName !== undefined) update.legalName = legalName;
    const website = cleanWebsite(b.website);
    if (website !== undefined) update.website = website;
    const address = optText(b.address);
    if (address !== undefined) update.address = address;
    const customerContacts = optText(b.customerContacts);
    if (customerContacts !== undefined) update.customerContacts = customerContacts;
    const commodities = cleanCommodities(b.commodities);
    if (commodities !== undefined) update.commodities = commodities;
    const name = b.name === undefined ? existing.name : styled('NOME', String(b.name || '').trim().replace(/\s+/g, ' '));
    if (name.length < 2) throw new HttpError(400, 'Nome del fornitore obbligatorio', { field: 'name' });
    const savedRules = JSON.parse(existing.rulesJson) as Record<string, unknown>;
    if (name !== existing.name) {
      assertNotHiddenName(name, 'name');
      const same = sqlite.prepare('SELECT 1 FROM suppliers WHERE LOWER(TRIM(name)) = LOWER(?) AND id <> ?').get(name, id);
      if (same) throw new HttpError(409, 'Esiste già un fornitore con questo nome: se sono lo stesso, usa Unisci', { field: 'name' });
      update.name = name;
    }
    // Voci per cui l'utente è tornato al valore del modulo
    const fromModule = Array.isArray(b.fromModule) ? b.fromModule.filter((k): k is string => typeof k === 'string') : [];
    const edited = (rules && typeof rules === 'object' ? rules : null) as Record<string, unknown> | null;
    if (edited || fromModule.length) {
      const level = rulesLevel(id);
      assertRulesVersion(b.rulesVersion, level.rules);
      // Si salva solo ciò che cambia rispetto a quello che c'è sotto: senza un modulo, le voci scritte
      const written = writtenRules(existing.rulesJson, level.base);
      for (const k of fromModule) delete written[k];
      const kept = Object.fromEntries(Object.entries(savedRules).filter(([k]) => !RULE_FIELD_OF.has(k)));
      update.rulesJson = JSON.stringify({ ...kept, ...onlyDifferences(level.base, { ...written, ...readRules(edited ?? {}) }, written), name });
    } else if (update.name) update.rulesJson = JSON.stringify({ ...savedRules, name });
    sqlite.exec('BEGIN');
    try {
      // Dentro la transazione solo istruzioni sincrone: `db` è asincrono
      const next = { ...existing, ...update };
      sqlite.prepare('UPDATE suppliers SET name = ?, is_active_mandate = ?, is_active = ?, rules_json = ?, notes = ?, partita_iva = ?, referente = ?, email = ?, pec = ?, telefono = ?, legal_name = ?, website = ?, address = ?, customer_contacts = ?, commodities = ?, updated_at = ? WHERE id = ?')
        .run(next.name, next.isActiveMandate ? 1 : 0, next.isActive === false ? 0 : 1, next.rulesJson, next.notes, next.partitaIva, next.referente, next.email, next.pec, next.telefono, next.legalName ?? null, next.website ?? null, next.address ?? null, next.customerContacts ?? null, next.commodities ?? null, now, id);
      // Le pratiche collegate mostrano il nome nuovo; "Diretto …" è il canale dei mandati con il fornitore
      if (update.name) {
        sqlite.prepare('UPDATE contracts SET supplier_name = ? WHERE supplier_id = ?').run(name, id);
        sqlite.prepare("UPDATE contracts SET mandate_channel = ? WHERE mandate_id IN (SELECT id FROM agent_mandates WHERE kind = 'DIRETTO' AND supplier_id = ?)").run(`Diretto ${name}`, id);
      }
      sqlite.exec('COMMIT');
    } catch (e) {
      sqlite.exec('ROLLBACK');
      throw e;
    }
    const updated = await db.select().from(suppliers).where(eq(suppliers.id, id)).limit(1);
    res.json({ supplier: { ...updated[0], rules: rulesLevel(id).rules } });
  } catch (err) {
    next(err);
  }
});

/**
 * Modifiche a mano di un'affiliazione, rispetto alle regole del fornitore e del modulo della sua agenzia: l'elenco inviato sostituisce quello salvato. Una voce
 * non inviata, o uguale a quella sotto senza essere già salvata così, la segue; una inviata vuota resta vuota anche se sotto c'è un valore.
 */
suppliersRouter.put('/:id/affiliations/:key', requirePermission('suppliers.manage'), (req, res) => {
  const id = Number(req.params.id);
  if (!sqlite.prepare('SELECT 1 FROM suppliers WHERE id = ?').get(id)) throw new HttpError(404, 'Fornitore non trovato');
  assertSupplierVisible('id', id);
  const agencyId = agencyOfKey(String(req.params.key));
  if (agencyId !== null && !sqlite.prepare('SELECT 1 FROM agencies WHERE id = ?').get(agencyId)) throw new HttpError(404, 'Agenzia non trovata');
  const edited = req.body?.rules as Record<string, unknown> | undefined;
  if (!edited || typeof edited !== 'object' || Array.isArray(edited)) throw new HttpError(400, 'Dati inviati non validi');
  const { base } = rulesLevel(id, affiliationKey(agencyId));
  assertRulesVersion(req.body.rulesVersion, base, savedDifferences(id).get(affiliationKey(agencyId)) || {});
  res.json({ differences: inTransaction(() => saveDifferences(id, agencyId, base, readRules(edited))) });
});

function checkedRule(key: string, field: RuleField, value: unknown): unknown {
  const v = readRuleValue(field, value);
  if (v === null) throw new HttpError(400, 'Regola non valida: controlla il valore scritto.', { field: key });
  return v;
}
/** Voci arrivate dalla pagina, controllate; vuota = `null`. L'avviso messo alla creazione del fornitore non serve più. */
function readRules(edited: Record<string, unknown>): Record<string, unknown> {
  const values: Record<string, unknown> = {};
  for (const [k, field] of RULE_FIELD_OF) if (k in edited) values[k] = checkedRule(k, field, edited[k]) ?? null;
  if (Array.isArray(values.borderlineNotes)) { const notes = values.borderlineNotes.filter((n) => n !== RULES_TO_COMPLETE); values.borderlineNotes = notes.length ? notes : null; }
  return values;
}
/** Voci scritte a mano sul fornitore; quelle date alla creazione, mai toccate, non sono scritte da nessuno. */
function writtenRules(json: string, base: object): Record<string, unknown> {
  const saved = JSON.parse(json) as Record<string, unknown>;
  return isPlaceholder(saved) ? {} : onlyDifferences(base, saved, saved);
}

/** Un fornitore del catalogo iniziale tolto dall'utente non torna al prossimo avvio. */
function rememberRemoved(slug: string, name: string) {
  sqlite.prepare('INSERT OR REPLACE INTO removed_suppliers (slug, name, removed_at) VALUES (?, ?, ?)').run(slug, name, new Date().toISOString());
}

/** Elimina un fornitore che non ha pratiche, mandati, piani, codici, livelli o consensi (gli stessi di `UNUSED_SUPPLIERS`): con quelli si unisce a un altro o si lascia. */
suppliersRouter.delete('/:id', requirePermission('suppliers.manage'), (req, res) => {
  const id = Number(req.params.id);
  const s = sqlite.prepare('SELECT id, slug, name FROM suppliers WHERE id = ?').get(id) as { id: number; slug: string; name: string } | undefined;
  if (!s) throw new HttpError(404, 'Fornitore non trovato');
  assertSupplierVisible('id', id);
  const used = sqlite.prepare(`SELECT (SELECT COUNT(*) FROM contracts WHERE supplier_id = ?) as contracts,
    (SELECT COUNT(*) FROM agent_mandates m WHERE m.supplier_id = ? OR EXISTS (SELECT 1 FROM mandate_plans p WHERE p.mandate_id = m.id AND p.supplier_id = ?)
      OR EXISTS (SELECT 1 FROM mandate_codes c WHERE c.mandate_id = m.id AND c.supplier_id = ?)
      OR EXISTS (SELECT 1 FROM mandate_levels l WHERE l.mandate_id = m.id AND l.supplier_id = ?)) as mandates,
    (SELECT COUNT(*) FROM clients WHERE consenso_marketing_fornitore_id = ?) as consents`).get(id, id, id, id, id, id) as { contracts: number; mandates: number; consents: number };
  if (used.contracts || used.mandates || used.consents) {
    throw new HttpError(409, `Il fornitore ha ${used.contracts} pratiche, ${used.mandates} mandati e ${used.consents} consensi di clienti collegati: uniscilo a un altro fornitore, oppure togli prima quelli.`, { code: 'FORNITORE_IN_USO' });
  }
  const files = recordFilesOf('supplier', id);
  sqlite.exec('BEGIN');
  try {
    sqlite.prepare('DELETE FROM territorial_rules WHERE supplier_slug = ?').run(s.slug);
    sqlite.prepare('DELETE FROM suppliers WHERE id = ?').run(id);
    rememberRemoved(s.slug, s.name);
    sqlite.exec('COMMIT');
  } catch (e) {
    sqlite.exec('ROLLBACK');
    throw e;
  }
  setAsideFiles(files);
  removeSupplierLogo(s.slug);
  res.json({ ok: true });
});

/**
 * Unione di due fornitori doppi (G4, solo amministratore): es. "Alfa" inserito da un agente e "Alfa Energia" del catalogo.
 * Pratiche, mandati, consensi dei clienti, agenzie, regole diverse per affiliazione, regole territoriali e modulistica passano al fornitore che resta; il doppione viene eliminato.
 */
suppliersRouter.post('/:id/merge-into/:targetId', requirePermission('suppliers.manage'), (req, res) => {
  const fromId = Number(req.params.id);
  const toId = Number(req.params.targetId);
  if (!fromId || !toId || fromId === toId) { res.status(400).json({ error: 'Scegliere due fornitori diversi' }); return; }
  const from = sqlite.prepare('SELECT id, slug, name FROM suppliers WHERE id = ?').get(fromId) as { id: number; slug: string; name: string } | undefined;
  const to = sqlite.prepare('SELECT id, slug, name FROM suppliers WHERE id = ?').get(toId) as { id: number; slug: string; name: string } | undefined;
  if (!from || !to) { res.status(404).json({ error: 'Fornitore non trovato' }); return; }
  for (const s of [from, to]) assertSupplierVisible('id', s.id);
  const now = new Date().toISOString();
  const counts: Record<string, number> = {};
  sqlite.exec('BEGIN');
  try {
    counts.pratiche = Number(sqlite.prepare('UPDATE contracts SET supplier_id = ?, supplier_name = ?, updated_at = ? WHERE supplier_id = ? OR (supplier_id IS NULL AND LOWER(TRIM(supplier_name)) = LOWER(?))').run(to.id, to.name, now, from.id, from.name).changes);
    counts.consensi = Number(sqlite.prepare('UPDATE clients SET consenso_marketing_fornitore_id = ? WHERE consenso_marketing_fornitore_id = ?').run(to.id, from.id).changes);
    counts.mandati = Number(sqlite.prepare('UPDATE agent_mandates SET supplier_id = ?, updated_at = ? WHERE supplier_id = ?').run(to.id, now, from.id).changes);
    sqlite.prepare("UPDATE contracts SET mandate_channel = ? WHERE mandate_id IN (SELECT id FROM agent_mandates WHERE kind = 'DIRETTO' AND supplier_id = ?)").run(`Diretto ${to.name}`, to.id);
    counts.pianiProvvigionali = Number(sqlite.prepare('UPDATE mandate_plans SET supplier_id = ?, updated_at = ? WHERE supplier_id = ?').run(to.id, now, from.id).changes);
    // Codici e livelli dell'agente per il fornitore tolto; se per lo stesso giorno c'è già un livello vale quello
    const coded = sqlite.prepare('SELECT DISTINCT mandate_id as id FROM mandate_codes WHERE supplier_id IN (?, ?)').all(from.id, to.id) as Array<{ id: number }>;
    sqlite.prepare('UPDATE mandate_codes SET supplier_id = ? WHERE supplier_id = ?').run(to.id, from.id);
    sqlite.prepare(`DELETE FROM mandate_levels WHERE supplier_id = ? AND EXISTS (SELECT 1 FROM mandate_levels k
      WHERE k.mandate_id = mandate_levels.mandate_id AND k.supplier_id = ? AND k.valid_from IS mandate_levels.valid_from)`).run(from.id, to.id);
    sqlite.prepare('UPDATE mandate_levels SET supplier_id = ? WHERE supplier_id = ?').run(to.id, from.id);
    for (const c of coded) refreshCodesText(Number(c.id));
    sqlite.prepare('INSERT OR IGNORE INTO agency_suppliers (agency_id, supplier_id) SELECT agency_id, ? FROM agency_suppliers WHERE supplier_id = ?').run(to.id, from.id);
    counts.agenzie = Number(sqlite.prepare('DELETE FROM agency_suppliers WHERE supplier_id = ?').run(from.id).changes);
    mergeDifferences(from.id, to.id);
    counts.regoleTerritoriali = Number(sqlite.prepare('UPDATE territorial_rules SET supplier_slug = ? WHERE supplier_slug = ?').run(to.slug, from.slug).changes);
    counts.modulistica = Number(sqlite.prepare('UPDATE modulistica_items SET supplier_slug = ?, supplier_label = ? WHERE supplier_slug = ?').run(to.slug, to.name, from.slug).changes);
    mergeSupplierLogos(from.slug, to.slug);
    counts.documenti = Number(sqlite.prepare('UPDATE record_files SET supplier_id = ? WHERE supplier_id = ?').run(to.id, from.id).changes);
    rememberRemoved(from.slug, from.name);
    sqlite.prepare('DELETE FROM suppliers WHERE id = ?').run(from.id);
    sqlite.exec('COMMIT');
  } catch (e) {
    sqlite.exec('ROLLBACK');
    throw e;
  }
  res.json({ ok: true, kept: { id: to.id, slug: to.slug, name: to.name }, removed: from, counts });
});

suppliersRouter.get('/territorial-check', (req, res) => {
  const supplierSlug = String(req.query.supplierSlug || '').trim();
  const commodityRaw = String(req.query.commodity || 'LUCE').toUpperCase();
  const commodity: 'LUCE' | 'GAS' | 'DUAL' =
    commodityRaw === 'GAS' ? 'GAS' : commodityRaw === 'DUAL' ? 'DUAL' : 'LUCE';
  assertSupplierVisible('slug', supplierSlug);
  // Zone dell'affiliazione scelta o dell'unica dell'utente; senza una scelta certa le generali, con una nota
  const supplier = sqlite.prepare('SELECT id, slug FROM suppliers WHERE slug = ?').get(supplierSlug.toLowerCase()) as { id: number; slug: string } | undefined;
  const chosen = supplier && rulesFor({ user: req.user!, supplier, agentId: req.user!.id, asked: req.query.affiliation, zonesOnly: true });
  const result = checkTerritorialSellability({
    affiliation: chosen?.rulesOf.key,
    supplierSlug,
    commodity,
    comune: req.query.comune ? String(req.query.comune) : null,
    provincia: req.query.provincia ? String(req.query.provincia) : null,
    cap: req.query.cap ? String(req.query.cap) : null,
    remiCode: req.query.remiCode ? String(req.query.remiCode) : null
  });
  if (chosen?.note) result.info.unshift(chosen.note);
  res.json({ ...result, rulesOf: chosen?.rulesOf ?? null });
});
