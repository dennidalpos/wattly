import { styled } from '../db/text-case.js';
import { Router } from 'express';
import { inTransaction, sqlite } from '../db/connection.js';
import { preserveSupplierOverridesForFirstAgency } from '../db/rule-levels.js';
import { isWebAddress, parseDateFlexible } from '../../../shared/src/validators.js';
import { companyContacts } from '../services/suppliers/company-checks.js';
import { recordFilesOf, setAsideFiles } from '../services/files/removed-files.js';
import { can, canAccessAll, HttpError, requireAuth, type AuthUser } from '../middleware/auth.js';
import { affiliationChoices, mandateOwner, scopeChoices, viewerOf } from '../services/clients/data-scope.js';
import { assertPortalVisible, assertSupplierVisible, hiddenSupplier, visiblePortal } from '../services/modules/module-scope.js';
import { affiliationFigures } from '../services/contracts/commissions.js';
import { agencySupplierList, directSuppliers, getMandate, listMandates, MANDATE_STATUSES, setMandateCodes, setMandateLevels, visibleOnly } from '../services/suppliers/mandates.js';
import { assertSingleMandateAllowed } from '../services/system/agent-rules.js';

/**
 * Mandati degli agenti e anagrafica agenzie / terzisti (lotto v7).
 * - Agente: vede e gestisce i propri mandati; può inserire agenzie e modificare quelle che ha inserito.
 * - Admin / backoffice: tutti i mandati di tutti gli agenti e tutte le agenzie; solo loro collegano un portale a un'agenzia.
 */
export const mandatesRouter = Router();
mandatesRouter.use(requireAuth);

/** Voci del selettore di portali e mandati nella barra in alto. */
mandatesRouter.get('/scope', (req, res) => {
  res.json({ choices: scopeChoices(viewerOf(req)) });
});

/**
 * Pagina Agenzie: ogni provenienza con le sue cifre e i suoi fornitori, più il totale generale. Mostra sempre tutto: la scelta del
 * selettore (X-Wattly-Scope) qui non si legge apposta, e la pagina lo dice.
 */
mandatesRouter.get('/affiliations', (req, res) => {
  const user = viewerOf(req);
  const figures = affiliationFigures(canAccessAll(user) ? null : user.id);
  const direct = directSuppliers(canAccessAll(user) || can(user, 'mandates.manage') ? null : user.id);
  res.json({
    total: figures.total,
    // Le agenzie sono di tutti: chi le gestisce le trova anche guardando i dati di un solo agente
    affiliations: affiliationChoices(req.user!).map((c) => ({ ...c, figures: figures.of(c.key), ...(c.kind === 'agenzia' ? shownSuppliers(Number(c.key.slice(2))) : { suppliers: c.kind === 'diretto' ? direct : [], anySupplier: false }) }))
  });
});

/** Fornitori di un'agenzia da mostrare; `anySupplier` = l'agenzia non ne indica nessuno e li ammette tutti. */
function shownSuppliers(agencyId: number) {
  const all = agencySupplierList(agencyId);
  return { suppliers: visibleOnly(all), anySupplier: all.length === 0 };
}

const str = (v: unknown): string | null => {
  const s = typeof v === 'string' ? v.trim() : v == null ? '' : String(v).trim();
  return s ? s : null;
};
const isoDate = (v: unknown, field: string): string | null => {
  const s = str(v);
  if (!s) return null;
  if (parseDateFlexible(s)?.iso !== s) throw new HttpError(400, `Data non valida: ${s}`, { field });
  return s;
};
/** `current` = fornitore che il mandato ha già: si salva di nuovo anche con il suo modulo spento. */
function assertSupplier(id: unknown, current: number | null): number {
  const n = Number(id);
  if (!Number.isInteger(n) || !sqlite.prepare('SELECT 1 FROM suppliers WHERE id = ?').get(n)) throw new HttpError(400, 'Fornitore inesistente');
  if (n !== current) assertSupplierVisible('id', n, 'supplierId');
  return n;
}
function assertAgency(id: unknown): number {
  const n = Number(id);
  if (!Number.isInteger(n) || !sqlite.prepare('SELECT 1 FROM agencies WHERE id = ?').get(n)) throw new HttpError(400, 'Agenzia inesistente');
  return n;
}
function targetUser(user: AuthUser, requested: unknown): number {
  if (!can(user, 'mandates.manage') || requested === undefined || requested === null || requested === '') return user.id;
  const id = Number(requested);
  const row = sqlite.prepare('SELECT id FROM users WHERE id = ?').get(id);
  if (!row) throw new HttpError(400, 'Utente inesistente');
  return id;
}
function assertMandateAccess(user: AuthUser, id: number) {
  const m = getMandate(id);
  if (!m || (!can(user, 'mandates.manage') && m.userId !== user.id)) throw new HttpError(404, 'Mandato non trovato');
  return m;
}

/** Campi del mandato da body (comuni a creazione e modifica). */
function mandateFields(b: Record<string, unknown>, currentSupplier: number | null = null) {
  const kind = b.kind === 'DIRETTO' ? 'DIRETTO' : b.kind === 'AGENZIA' ? 'AGENZIA' : null;
  if (!kind) throw new HttpError(400, 'Tipo di mandato non valido (DIRETTO o AGENZIA)');
  const status = MANDATE_STATUSES.includes(String(b.status || 'ATTIVO') as never) ? String(b.status || 'ATTIVO') : 'ATTIVO';
  const [startDate, endDate] = [isoDate(b.startDate, 'startDate'), isoDate(b.endDate, 'endDate')];
  if (startDate && endDate && endDate < startDate) throw new HttpError(400, 'La fine del mandato è prima dell\'inizio', { field: 'endDate' });
  return {
    kind,
    supplierId: kind === 'DIRETTO' ? assertSupplier(b.supplierId, currentSupplier) : null,
    agencyId: kind === 'AGENZIA' ? assertAgency(b.agencyId) : null,
    startDate,
    endDate,
    status,
    notes: str(b.notes)
  };
}

/** Un agente ha un solo mandato attivo o sospeso per fornitore (diretto) o agenzia; `exceptId` è il mandato in modifica. */
function assertNoDuplicateMandate(userId: number, f: ReturnType<typeof mandateFields>, exceptId = 0) {
  if (f.status === 'CESSATO') return;
  const dup = sqlite
    .prepare("SELECT id FROM agent_mandates WHERE user_id = ? AND kind = ? AND COALESCE(supplier_id,0) = ? AND COALESCE(agency_id,0) = ? AND status <> 'CESSATO' AND id <> ?")
    .get(userId, f.kind, f.supplierId ?? 0, f.agencyId ?? 0, exceptId);
  if (dup) {
    throw new HttpError(409, 'Esiste già un mandato attivo o sospeso con lo stesso fornitore/agenzia per questo agente', { field: f.kind === 'DIRETTO' ? 'supplierId' : 'agencyId' });
  }
}

mandatesRouter.get('/', (req, res) => {
  const user = req.user!;
  const userId = can(user, 'mandates.manage') && req.query.userId ? Number(req.query.userId) : mandateOwner(req);
  res.json({ mandates: listMandates({ userId, activeOnly: req.query.active === '1' }) });
});

/**
 * Mandati non cessati (solo attivi con `active=1`) tra cui scegliere quello di una pratica: anche di altri agenti per chi vede tutti i
 * clienti. Solo ciò che serve a sceglierlo: niente codici, livelli, note, date o piani, che restano a chi gestisce i mandati.
 */
mandatesRouter.get('/choices', (req, res) => {
  const user = req.user!;
  const wide = (u: AuthUser) => can(u, 'mandates.manage') || canAccessAll(u);
  const viewer = viewerOf(req);
  const userId = wide(user) && req.query.userId ? Number(req.query.userId) : wide(viewer) ? null : viewer.id;
  const mandates = listMandates({ userId, activeOnly: req.query.active === '1' }).filter((m) => m.status !== 'CESSATO')
    .map((m) => ({ id: m.id, userId: m.userId, userName: m.userName, label: m.label, status: m.status, suppliers: m.suppliers.map((s) => ({ id: s.id, name: s.name })), anySupplier: m.anySupplier }));
  res.json({ mandates });
});

mandatesRouter.post('/', (req, res) => {
  const user = req.user!;
  const b = req.body || {};
  const userId = targetUser(user, b.userId);
  const f = mandateFields(b);
  assertNoDuplicateMandate(userId, f);
  assertSingleMandateAllowed(userId, f.status);
  const now = new Date().toISOString();
  const id = inTransaction(() => {
    const newId = Number(sqlite
      .prepare(
        `INSERT INTO agent_mandates (user_id, kind, supplier_id, agency_id, start_date, end_date, status, notes, created_at, updated_at)
         VALUES (?,?,?,?,?,?,?,?,?,?)`
      )
      .run(userId, f.kind, f.supplierId, f.agencyId, f.startDate, f.endDate, f.status, f.notes, now, now).lastInsertRowid);
    setMandateCodes(newId, b.codes);
    setMandateLevels(newId, b.levels);
    return newId;
  });
  res.status(201).json({ mandate: getMandate(id) });
});

mandatesRouter.put('/:id', (req, res) => {
  const user = req.user!;
  const m = assertMandateAccess(user, Number(req.params.id));
  const f = mandateFields({ ...m, ...req.body }, m.supplierId);
  assertNoDuplicateMandate(m.userId, f, m.id);
  assertSingleMandateAllowed(m.userId, f.status, m.id);
  const now = new Date().toISOString();
  const updated = inTransaction(() => {
    sqlite
      .prepare(
        `UPDATE agent_mandates SET kind = ?, supplier_id = ?, agency_id = ?, start_date = ?, end_date = ?, status = ?, notes = ?, updated_at = ?
         WHERE id = ?`
      )
      .run(f.kind, f.supplierId, f.agencyId, f.startDate, f.endDate, f.status, f.notes, now, m.id);
    setMandateCodes(m.id, req.body?.codes);
    setMandateLevels(m.id, req.body?.levels);
    const after = getMandate(m.id)!;
    // Le pratiche già collegate mostrano il nome aggiornato del canale
    sqlite.prepare('UPDATE contracts SET mandate_channel = ? WHERE mandate_id = ?').run(after.label, m.id);
    return after;
  });
  res.json({ mandate: updated });
});

mandatesRouter.delete('/:id', (req, res) => {
  const user = req.user!;
  const m = assertMandateAccess(user, Number(req.params.id));
  if (m.contracts > 0) throw new HttpError(409, `Il mandato ha ${m.contracts} pratiche collegate: impostalo come CESSATO invece di eliminarlo`);
  // Il database li toglierebbe insieme al mandato
  const { n: statements } = sqlite.prepare('SELECT COUNT(*) as n FROM commission_statements WHERE mandate_id = ?').get(m.id) as { n: number };
  if (statements > 0) throw new HttpError(409, `Il mandato ha estratti conto trimestrali registrati (${statements}): impostalo come CESSATO invece di eliminarlo`);
  const files = recordFilesOf('mandate', m.id);
  sqlite.prepare('DELETE FROM agent_mandates WHERE id = ?').run(m.id);
  setAsideFiles(files);
  res.json({ ok: true });
});

// ---------- Agenzie / terzisti ----------

function agencyRows(user: AuthUser) {
  const rows = sqlite
    .prepare(
      `SELECT a.id, a.name, a.partita_iva as partitaIva, a.referente, a.email, a.telefono, a.website, p.id as portalId, p.name as portalName,
              a.notes, a.active, a.created_by_user_id as createdByUserId, u.full_name as createdByName,
              (SELECT COUNT(*) FROM agent_mandates m WHERE m.agency_id = a.id AND m.status <> 'CESSATO') as activeMandates,
              (SELECT COUNT(*) FROM agent_mandates m WHERE m.agency_id = a.id AND m.user_id = ? AND m.status <> 'CESSATO') as myMandates
       FROM agencies a LEFT JOIN portals p ON p.id = a.portal_id AND ${visiblePortal('p')} LEFT JOIN users u ON u.id = a.created_by_user_id
       ORDER BY a.active DESC, a.name`
    )
    .all(user.id) as Array<Record<string, unknown>>;
  return rows.map((r) => ({
    ...r,
    id: Number(r.id),
    active: Boolean(r.active),
    activeMandates: Number(r.activeMandates || 0),
    myMandates: Number(r.myMandates || 0),
    ...shownSuppliers(Number(r.id)),
    canEdit: can(user, 'mandates.manage') || Number(r.createdByUserId) === user.id
  }));
}

function assertAgencyEdit(user: AuthUser, id: number) {
  const row = sqlite.prepare('SELECT id, created_by_user_id as createdBy, portal_id as portalId FROM agencies WHERE id = ?').get(id) as
    | { id: number; createdBy: number | null; portalId: number | null }
    | undefined;
  if (!row) throw new HttpError(404, 'Agenzia non trovata');
  if (!can(user, 'mandates.manage') && row.createdBy !== user.id) throw new HttpError(403, "Puoi modificare solo le agenzie che hai inserito tu (le altre le gestisce l'amministrazione)");
  return row;
}

/** Il nome di un'agenzia è unico (maiuscole e spazi ai lati non contano); `exceptId` è l'agenzia in modifica. */
function assertAgencyNameFree(name: string, exceptId = 0) {
  const same = sqlite.prepare('SELECT id FROM agencies WHERE LOWER(TRIM(name)) = LOWER(?) AND id <> ?').get(name, exceptId);
  if (same) throw new HttpError(409, 'Esiste già un\'agenzia con questo nome: usala nel tuo mandato', { field: 'name' });
}

function setAgencySuppliers(agencyId: number, ids: unknown) {
  if (!Array.isArray(ids)) return;
  const valid = ids.map(Number).filter((n) => Number.isInteger(n) && sqlite.prepare('SELECT 1 FROM suppliers WHERE id = ?').get(n));
  // Quelli di un modulo spento la pagina non li mostra: restano dell'agenzia, ma non se ne aggiungono
  const hidden = agencySupplierList(agencyId).map((s) => s.id).filter((s) => hiddenSupplier('id', s));
  for (const s of valid) if (!hidden.includes(s)) assertSupplierVisible('id', s, 'supplierIds');
  sqlite.prepare('DELETE FROM agency_suppliers WHERE agency_id = ?').run(agencyId);
  const ins = sqlite.prepare('INSERT OR IGNORE INTO agency_suppliers (agency_id, supplier_id) VALUES (?, ?)');
  for (const s of [...valid, ...hidden]) ins.run(agencyId, s);
}

function portalFor(user: AuthUser, v: unknown, current: number | null): number | null {
  if (v === undefined) return current;
  const id = v === null || v === '' ? null : Number(v);
  if (id === current) return current;
  // Con il modulo spento la pagina non mostra il portale e manda "nessuno": l'abbinamento resta per quando il modulo torna acceso
  if (id === null && !sqlite.prepare(`SELECT 1 FROM portals p WHERE p.id = ? AND ${visiblePortal('p')}`).get(current)) return current;
  if (!can(user, 'mandates.manage')) throw new HttpError(403, "Il collegamento di un portale lo imposta l'amministrazione");
  if (id !== null && !sqlite.prepare("SELECT 1 FROM portals WHERE id = ? AND adapter <> 'solo-link'").get(id)) throw new HttpError(400, 'Portale inesistente');
  if (id !== null) assertPortalVisible(id);
  return id;
}

/** Un sito già salvato non si ricontrolla; uno nuovo si deve poter aprire dall'elenco. */
function websiteFor(v: unknown, current: string | null): string | null {
  if (v === undefined) return current;
  const site = str(v);
  if (site && site !== current && !isWebAddress(site)) throw new HttpError(400, 'Sito web non valido: scrivilo per intero, es. https://www.example.com', { field: 'website' });
  return site;
}

mandatesRouter.get('/agencies', (req, res) => {
  const portals = sqlite.prepare(`SELECT p.id, p.name, p.active, p.base_url as baseUrl FROM portals p WHERE ${visiblePortal('p')} ORDER BY p.name`).all();
  res.json({ agencies: agencyRows(req.user!), portals });
});

mandatesRouter.post('/agencies', (req, res) => {
  const user = req.user!;
  const b = req.body || {};
  const name = styled('NOME', str(b.name) ?? '');
  if (!name) throw new HttpError(400, "Nome dell'agenzia obbligatorio", { field: 'name' });
  assertAgencyNameFree(name);
  const c = companyContacts(b, null);
  const now = new Date().toISOString();
  const website = websiteFor(b.website, null);
  const portalId = portalFor(user, b.portalId ?? null, null);
  // Con un fornitore rifiutato non resta un'agenzia a metà, che al nuovo tentativo risulterebbe già esistente
  const id = inTransaction(() => {
    const newId = Number(
      sqlite
        .prepare(
          `INSERT INTO agencies (name, partita_iva, referente, email, telefono, website, portal_id, notes, created_by_user_id, active, created_at, updated_at)
           VALUES (?,?,?,?,?,?,?,?,?,1,?,?)`
        )
        .run(name, c.partitaIva ?? null, str(b.referente), c.email ?? null, c.telefono ?? null, website, portalId, str(b.notes), user.id, now, now).lastInsertRowid
    );
    setAgencySuppliers(newId, b.supplierIds);
    if (portalId !== null) preserveSupplierOverridesForFirstAgency(portalId, newId);
    return newId;
  });
  res.status(201).json({ agency: agencyRows(user).find((a) => a.id === id) });
});

mandatesRouter.put('/agencies/:id', (req, res) => {
  const user = req.user!;
  const row = assertAgencyEdit(user, Number(req.params.id));
  const b = req.body || {};
  const cur = sqlite.prepare('SELECT * FROM agencies WHERE id = ?').get(row.id) as Record<string, unknown>;
  const pick = (k: string, col: string) => (b[k] !== undefined ? str(b[k]) : (cur[col] as string | null));
  const name = styled('NOME', pick('name', 'name') ?? '');
  if (!name) throw new HttpError(400, "Nome dell'agenzia obbligatorio", { field: 'name' });
  assertAgencyNameFree(name, row.id);
  const c = companyContacts(b, { partitaIva: cur.partita_iva, email: cur.email, telefono: cur.telefono });
  const contact = (k: 'partitaIva' | 'email' | 'telefono', col: string) => (c[k] !== undefined ? c[k]! : (cur[col] as string | null));
  const now = new Date().toISOString();
  const newPortalId = portalFor(user, b.portalId, row.portalId);
  const website = websiteFor(b.website, cur.website as string | null);
  inTransaction(() => {
    sqlite
      .prepare(
        `UPDATE agencies SET name = ?, partita_iva = ?, referente = ?, email = ?, telefono = ?, website = ?, portal_id = ?, notes = ?, active = ?, updated_at = ? WHERE id = ?`
      )
      .run(name, contact('partitaIva', 'partita_iva'), pick('referente', 'referente'), contact('email', 'email'), contact('telefono', 'telefono'),
        website, newPortalId, pick('notes', 'notes'), b.active !== undefined ? (b.active ? 1 : 0) : Number(cur.active), now, row.id);
    setAgencySuppliers(row.id, b.supplierIds);
    if (newPortalId !== null && newPortalId !== row.portalId) preserveSupplierOverridesForFirstAgency(newPortalId, row.id);
    // Nome del canale aggiornato sulle pratiche già collegate
    sqlite.prepare("UPDATE contracts SET mandate_channel = ? WHERE mandate_id IN (SELECT id FROM agent_mandates WHERE agency_id = ?)").run(name, row.id);
  });
  res.json({ agency: agencyRows(user).find((a) => a.id === row.id) });
});

mandatesRouter.delete('/agencies/:id', (req, res) => {
  const user = req.user!;
  const row = assertAgencyEdit(user, Number(req.params.id));
  const used = sqlite.prepare('SELECT COUNT(*) as n FROM agent_mandates WHERE agency_id = ?').get(row.id) as { n: number };
  if (Number(used.n) > 0) throw new HttpError(409, `L'agenzia è usata da ${used.n} mandati: disattivala invece di eliminarla`);
  const files = recordFilesOf('agency', row.id);
  sqlite.prepare('DELETE FROM agencies WHERE id = ?').run(row.id);
  setAsideFiles(files);
  res.json({ ok: true });
});
