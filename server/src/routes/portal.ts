import path from 'node:path';
import { Router } from 'express';
import { z } from 'zod';
import { inTransaction, PORTAL_FILES_DIR, sqlite } from '../db/connection.js';
import { LIKE_TEXT, likeContains } from '../db/like.js';
import { isWebAddress } from '../../../shared/src/validators.js';
import { type AuthUser, canAccessAll, HttpError, requireAuth, requirePermission } from '../middleware/auth.js';
import { contentDisposition } from '../middleware/security.js';
import { automaticsPaused } from '../services/system/restore-outcome.js';
import { encryptSecret } from '../services/system/secrets.js';
import { connectorOf, readableAdapters } from '../plugins/index.js';
import { ADDRESS_MISSING, connectorFor, jobOf } from '../services/portals/connectors.js';
import { getAccount, getPortal, lastRun, LINK_ONLY, listPortals, loginSite } from '../services/portals/portal-accounts.js';
import { nextRunFor, scheduleOf } from '../services/portals/portal-schedule.js';
import { ensurePortalMandate } from '../services/suppliers/mandates.js';
import { commissionFilter, commissionRows, commissionsBySource, heldRows, koToHandle, portalTotals, uncountedContracts } from '../services/contracts/commissions.js';
import { listedPortalRow, portalHasAccount, portalHasAgency, portalRowAgency, portalRowFilter, portalRowOrigin, scopeOf, viewerOf, visibleClient, visibleContract } from '../services/clients/data-scope.js';
import { assertPortalVisible, visiblePortal } from '../services/modules/module-scope.js';
import { portalPlansOf } from '../services/portals/portal-plans.js';
import { fileInside, sendStoredFile } from '../services/files/stored-files.js';

export const portalRouter = Router();
portalRouter.use(requireAuth);

function publicJob(userId: number, portalId: number) {
  const j = jobOf(userId, portalId);
  if (!j) return null;
  return {
    status: j.status,
    trigger: j.trigger,
    startedAt: j.startedAt,
    finishedAt: j.finishedAt,
    currentStep: j.currentStep,
    log: j.log.slice(-60),
    result: j.result
  };
}

// Portali in funzione + account dell'utente corrente: quelli di un modulo spento restano salvi ma non si vedono
portalRouter.get('/', (req, res) => {
  const user = req.user!;
  const paused = automaticsPaused();
  const portals = listPortals(true).filter((p) => connectorOf(p.adapter)).map((p) => {
    const a = getAccount(user.id, p.id);
    const run = lastRun(user.id, p.id);
    return {
      id: p.id,
      slug: p.slug,
      name: p.name,
      baseUrl: p.base_url,
      schedule: scheduleOf(p),
      nextSyncAt: !paused ? nextRunFor(p, a)?.toISOString() ?? null : null,
      account: a
        ? {
            username: a.username,
            hasSavedPassword: Boolean(a.secret_enc),
            autoSync: Boolean(a.auto_sync),
            displayName: a.portal_display_name,
            lastLoginAt: a.last_login_at,
            lastSyncAt: a.last_sync_at,
            lastSyncStatus: a.last_sync_status,
            lastError: a.last_error
          }
        : null,
      job: publicJob(user.id, p.id),
      lastRun: run
        ? {
            id: run.id,
            trigger_kind: run.trigger_kind,
            status: run.status,
            started_at: run.started_at,
            finished_at: run.finished_at,
            summary: run.summary_json ? JSON.parse(String(run.summary_json)) : null,
            log: run.log_text ? String(run.log_text).split(/\r?\n/).filter(Boolean).slice(-120) : []
          }
        : null
    };
  });
  const readers = readableAdapters();
  res.json({ portals, connector: readers.length > 0, readers, paused });
});

const accountSchema = z.object({
  username: z.string().trim().min(1, 'Inserisci il nome utente del portale'),
  password: z.string().min(1, 'Inserisci la password del portale'),
  savePassword: z.boolean().default(true),
  autoSync: z.boolean().default(true)
});

// Collega (o aggiorna) l'account del portale: verifica le credenziali prima di salvarle
portalRouter.put('/:portalId/account', async (req, res, next) => {
  try {
    const portalId = Number(req.params.portalId);
    const portal = getPortal(portalId);
    if (!portal || !portal.active || portal.adapter === LINK_ONLY) { res.status(404).json({ error: 'Portale non trovato' }); return; }
    assertPortalVisible(portalId);
    const parsed = accountSchema.safeParse(req.body);
    if (!parsed.success) { res.status(400).json({ error: parsed.error.issues[0]?.message || 'Dati non validi' }); return; }
    const d = parsed.data;
    const connector = connectorOf(portal.adapter)!;
    if (!isWebAddress(portal.base_url)) { res.status(409).json({ error: ADDRESS_MISSING }); return; }
    const check = await connector.testLogin(portal, d.username, d.password);
    if (!check.ok) {
      res.status(check.code === 'UNREACHABLE' ? 503 : 401).json({ error: check.message || 'Accesso al portale non riuscito' });
      return;
    }
    const current = getPortal(portalId);
    if (!current || loginSite(current) !== loginSite(portal)) { res.status(409).json({ error: 'L\'indirizzo del portale è cambiato durante la verifica: controllalo e riprova' }); return; }
    const now = new Date().toISOString();
    const enc = d.savePassword ? encryptSecret(d.password) : null;
    sqlite
      .prepare(
        `INSERT INTO portal_accounts (user_id, portal_id, username, secret_enc, auto_sync, portal_display_name, last_login_at, created_at, updated_at)
         VALUES (?,?,?,?,?,?,?,?,?)
         ON CONFLICT(user_id, portal_id) DO UPDATE SET username = excluded.username, secret_enc = excluded.secret_enc, auto_sync = excluded.auto_sync,
           portal_display_name = COALESCE(excluded.portal_display_name, portal_display_name), last_login_at = excluded.last_login_at, last_error = NULL,
           updated_at = excluded.updated_at`
      )
      .run(req.user!.id, portalId, d.username, enc, d.savePassword && d.autoSync ? 1 : 0, check.displayName ?? null, now, now, now);
    // Modulo portale: chi collega l'account ha il mandato verso l'agenzia di questo portale (creato se manca)
    const mandate = ensurePortalMandate(req.user!.id, portalId);
    res.json({ ok: true, displayName: check.displayName ?? null, mandate });
  } catch (err) {
    next(err);
  }
});

portalRouter.patch('/:portalId/account', (req, res) => {
  const portalId = Number(req.params.portalId);
  const a = getAccount(req.user!.id, portalId);
  if (!a) { res.status(404).json({ error: 'Account portale non collegato' }); return; }
  assertPortalVisible(portalId);
  if (typeof req.body?.autoSync === 'boolean') {
    sqlite.prepare('UPDATE portal_accounts SET auto_sync = ?, updated_at = ? WHERE id = ?').run(req.body.autoSync && a.secret_enc ? 1 : 0, new Date().toISOString(), a.id);
  }
  res.json({ ok: true });
});

// Anche con il modulo spento: togliere la propria password salvata si può sempre
portalRouter.delete('/:portalId/account', (req, res) => {
  sqlite.prepare('DELETE FROM portal_accounts WHERE user_id = ? AND portal_id = ?').run(req.user!.id, Number(req.params.portalId));
  res.json({ ok: true });
});

portalRouter.post('/:portalId/sync', (req, res) => {
  const portalId = Number(req.params.portalId);
  assertPortalVisible(portalId);
  const a = getAccount(req.user!.id, portalId);
  if (!a) { res.status(400).json({ error: 'Collega prima il tuo account del portale (Portali → Accessi ai portali)' }); return; }
  // Collegamento arrivato da un altro utente: il nome utente è ancora da scrivere
  if (!a.username) { res.status(400).json({ error: 'Accedi prima al portale con le tue credenziali: in Accessi ai portali premi Cambia credenziali' }); return; }
  const password = typeof req.body?.password === 'string' && req.body.password ? String(req.body.password) : undefined;
  if (!a.secret_enc && !password) { res.status(400).json({ error: 'Password del portale richiesta', code: 'PASSWORD_REQUIRED' }); return; }
  const steps = Array.isArray(req.body?.steps) ? req.body.steps : undefined;
  const connector = connectorFor(portalId);
  if (!connector) { res.status(404).json({ error: 'Portale non trovato' }); return; }
  if (!isWebAddress(getPortal(portalId)?.base_url)) { res.status(409).json({ error: ADDRESS_MISSING }); return; }
  connector.startSync(req.user!.id, portalId, { trigger: 'manuale', password, steps, forceDocuments: Boolean(req.body?.forceDocuments) });
  res.status(202).json({ job: publicJob(req.user!.id, portalId) });
});

// ---------------- Pratiche dal portale ----------------

/**
 * Riga da controllare: senza pratica, con quella che può essere la stessa sotto un altro codice (la segna il modulo del portale).
 * Un agente la vede così solo se la pratica indicata è di un suo cliente: altrimenti saprebbe che un altro la segue.
 */
const toCheck = (user: AuthUser) => `pc.contract_id IS NULL AND EXISTS (SELECT 1 FROM contracts kc WHERE kc.id = pc.check_contract_id${canAccessAll(user) ? '' : ` AND kc.assigned_agent_id = ${Number(user.id)}`})`;

/**
 * Elenca tutte le righe. Per chi vede tutto, quelle che non contano nei totali (dell'agente di prima, o con un codice poi sostituito) hanno in
 * `notCounted` il perché, e non sono nei conteggi, uguali così a quelli di Oggi. Il filtro per stato elenca solo ciò che conta, tante righe quante ne
 * dice il suo numero; quelle segnate si vedono con tutte le altre o nel loro gruppo, `escluse`. Le righe di un solo agente contano tutte.
 * Si elencano solo i portali configurati (`listedPortalRow`): delle righe degli altri `notSetUp` dice quante sono e che cosa manca. `agencies` e `states`
 * sono quelli delle righe che si vedono, gli unici che i filtri offrono.
 * `gestire` sono le KO che Oggi e il menu contano e che aprono qui: solo le recenti, storni senza pratica compresi (`koToHandle`).
 */
portalRouter.get('/contracts', (req, res) => {
  const user = viewerOf(req);
  const all = canAccessAll(user);
  const where: string[] = [req.query.includePay === '1' ? '1=1' : 'NOT portal_is_pay(pc.tipologia)'];
  const params: Array<string | number> = [];
  if (!all) { where.push('pc.user_id = ?'); params.push(user.id); }
  const agent = Number(req.query.agentId);
  if (all && agent) { where.push('pc.user_id = ?'); params.push(agent); }
  const notCounted = (t: string) => (all && !agent ? `CASE WHEN ${t}.user_id <> ${t}.titolare THEN 'agente' WHEN ${t}.sostituita THEN 'codice' END` : 'NULL');
  const toHandle = (t: string) => koToHandle(all ? agent || null : user.id, t);
  const scope = scopeOf(req);
  if (scope) where.push(portalRowFilter(scope).slice(5));
  const notSetUp = sqlite
    .prepare(
      `SELECT p.name as portal, ${portalHasAgency('p')} as agency, ${portalHasAccount('p')} as account, COUNT(*) as rows FROM portal_contracts pc JOIN portals p ON p.id = pc.portal_id
       WHERE ${where.join(' AND ')} AND ${visiblePortal('p')} AND NOT ${listedPortalRow('pc')} GROUP BY p.id ORDER BY p.name`
    )
    .all(...params);
  where.push(listedPortalRow('pc'));
  const agencies = sqlite
    .prepare(`SELECT id, name FROM agencies WHERE id IN (SELECT ${portalRowAgency('pc')} FROM portal_contracts pc WHERE ${where.join(' AND ')}) ORDER BY name COLLATE NOCASE`)
    .all(...params);
  const agency = Number(req.query.agency);
  if (agency) { where.push(`${portalRowAgency('pc')} = ?`); params.push(agency); }
  // I conteggi seguono agente, agenzia e portale o mandato scelti, non il gruppo, lo stato e la ricerca
  const countWhere = [...where];
  const countParams = [...params];
  const group = String(req.query.group || '');
  if (['ko', 'storno', 'lavorazione', 'fatturare', 'pagato'].includes(group)) { where.push(`portal_group(pc.stato) = ? AND ${notCounted('held')} IS NULL`); params.push(group); }
  if (group === 'gestire') where.push(toHandle('held'));
  if (group === 'escluse') where.push(`${notCounted('held')} IS NOT NULL`);
  if (group === 'controllo') where.push(toCheck(user));
  // Le righe Pay restano fuori dalla scelta, come in Oggi
  const held = `WITH ${heldRows('NOT portal_is_pay(pc.tipologia)')}`;
  const states = (sqlite
    .prepare(`${held} SELECT DISTINCT pc.stato FROM portal_contracts pc LEFT JOIN lette held ON held.id = pc.id WHERE ${where.join(' AND ')} AND TRIM(pc.stato) <> '' ORDER BY pc.stato COLLATE NOCASE`)
    .all(...params) as Array<{ stato: string }>).map((s) => s.stato);
  const state = String(req.query.state || '');
  if (state) { where.push('pc.stato = ?'); params.push(state); }
  const q = String(req.query.q || '').trim().toLowerCase();
  if (q) {
    where.push(`(LOWER(COALESCE(pc.ragione_sociale,'')) ${LIKE_TEXT} OR LOWER(COALESCE(pc.pod_pdr,'')) ${LIKE_TEXT} OR LOWER(COALESCE(pc.contract_code,'')) ${LIKE_TEXT} OR LOWER(COALESCE(pc.cf_piva,'')) ${LIKE_TEXT})`);
    const like = likeContains(q);
    params.push(like, like, like, like);
  }
  const rows = sqlite
    .prepare(
      `${held}
       SELECT pc.id, pc.contract_code as contractCode, pc.data_contratto as dataContratto, pc.ragione_sociale as cliente, pc.cf_piva as cfPiva,
              pc.gestore, pc.profilo, pc.tipologia, pc.offerta, pc.pod_pdr as podPdr, pc.stato, pc.previous_stato as statoPrecedente,
              pc.status_changed_at as statoCambiatoIl, pc.esito_partner as esitoPartner, pc.note, pc.provvigione, pc.data_pagamento as dataPagamento,
              ${visibleClient(user)} as clientId, ${visibleContract(user)} as contractId, pc.last_seen_at as lastSeenAt, u.full_name as agente, (SELECT name FROM agencies WHERE id = ${portalRowAgency('pc')}) as agenzia, p.name as portale, ${portalRowOrigin('pc')} as origin,
              k.id as checkContractId, k.client_id as checkClientId, k.crm_contract_code as checkCode, k.sign_date as checkDate, k.status as checkStatus,
              kcl.display_name as checkClient, ku.full_name as checkAgent, ${notCounted('held')} as notCounted, hu.full_name as countedAgent
       FROM portal_contracts pc LEFT JOIN lette held ON held.id = pc.id LEFT JOIN users hu ON hu.id = held.titolare AND ${notCounted('held')} = 'agente' JOIN users u ON u.id = pc.user_id JOIN portals p ON p.id = pc.portal_id
       LEFT JOIN contracts k ON k.id = pc.check_contract_id AND ${toCheck(user)}
       LEFT JOIN clients kcl ON kcl.id = k.client_id LEFT JOIN users ku ON ku.id = k.assigned_agent_id
       WHERE ${where.join(' AND ')}
       ORDER BY COALESCE(pc.status_changed_at, '') DESC, COALESCE(pc.data_contratto, '') DESC
       LIMIT 2000`
    )
    .all(...params);
  const counts = sqlite
    .prepare(
      `${held}, contate AS (
         SELECT portal_group(pc.stato) as gruppo, ${toCheck(user)} as controllo, ${notCounted('pc')} IS NOT NULL as esclusa, ${toHandle('pc')} as da_gestire
         FROM lette pc WHERE ${countWhere.join(' AND ')}
       )
       SELECT
         ${['ko', 'storno', 'fatturare', 'pagato', 'lavorazione'].map((g) => `COUNT(*) FILTER (WHERE gruppo = '${g}' AND NOT esclusa) as ${g}`).join(', ')},
         COUNT(*) FILTER (WHERE da_gestire) as gestire, COUNT(*) FILTER (WHERE controllo) as controllo, COUNT(*) FILTER (WHERE esclusa) as escluse, COUNT(*) FILTER (WHERE NOT esclusa) as totale
       FROM contate`
    )
    .get(...countParams);
  res.json({ rows, counts, agencies, states, notSetUp });
});

/**
 * Risposta dell'utente su una riga da controllare. La stessa pratica: la riga si collega a quella indicata, che tiene il suo codice, e le
 * letture seguenti la aggiornano. Un'altra: la pratica nasce alla prossima lettura, come per ogni riga nuova. In tutti e due i casi non si chiede più.
 * La pagina manda la pratica che mostrava: se intanto una lettura ne ha indicata un'altra, la risposta non vale per quella.
 */
portalRouter.post('/contracts/:id/check', (req, res) => {
  const user = req.user!;
  const same = req.body?.same;
  if (typeof same !== 'boolean') throw new HttpError(400, 'Indica se è la stessa pratica o un\'altra', { field: 'same' });
  inTransaction(() => {
    const row = sqlite
      .prepare(
        `SELECT pc.id, pc.portal_id as portalId, k.id as contractId, k.client_id as clientId, k.commodity, ${toCheck(user)} as open FROM portal_contracts pc LEFT JOIN contracts k ON k.id = pc.check_contract_id
         WHERE pc.id = ?${canAccessAll(user) ? '' : ' AND pc.user_id = ?'}`
      )
      .get(Number(req.params.id), ...(canAccessAll(user) ? [] : [user.id])) as { id: number; portalId: number; contractId: number | null; clientId: number; commodity: string; open: number } | undefined;
    if (!row) throw new HttpError(404, 'Riga del portale non trovata');
    assertPortalVisible(row.portalId);
    // Stessa risposta se la pratica indicata è di un cliente che l'utente non vede
    if (!row.open || req.body.checkContractId !== row.contractId) throw new HttpError(409, 'Questa riga non è più da controllare: aggiorna la pagina');
    const now = new Date().toISOString();
    if (same) {
      // Due righe presenti insieme sullo stesso portale sono due pratiche; una pratica luce e gas ne ha una per tipo
      const taken = sqlite
        .prepare(
          `SELECT 1 FROM portal_contracts pc JOIN portal_contracts o ON o.portal_id = pc.portal_id AND o.user_id = pc.user_id AND o.id <> pc.id
           WHERE pc.id = ? AND o.contract_id = ? AND o.last_seen_at >= pc.first_seen_at AND (? <> 'DUAL' OR LOWER(COALESCE(o.tipologia, '')) = LOWER(COALESCE(pc.tipologia, '')))`
        )
        .get(row.id, row.contractId, row.commodity);
      if (taken) throw new HttpError(409, 'La pratica indicata è già collegata a un\'altra riga dello stesso accesso al portale: questa è un\'altra pratica');
      sqlite.prepare('UPDATE portal_contracts SET contract_id = ?, client_id = ?, check_contract_id = NULL, checked_at = ? WHERE id = ?').run(row.contractId, row.clientId, now, row.id);
    } else {
      sqlite.prepare('UPDATE portal_contracts SET check_contract_id = NULL, checked_at = ? WHERE id = ?').run(now, row.id);
    }
  });
  res.json({ ok: true });
});

// ---------------- Provvigioni ----------------

portalRouter.get('/commissions', (req, res) => {
  const user = viewerOf(req);
  const all = canAccessAll(user);
  const agent = Number(req.query.agentId);
  const chosen = scopeOf(req);
  const rows = commissionRows(all ? agent || null : user.id);
  const scope = `1=1${commissionFilter(chosen)}`;
  const year = String(req.query.year || new Date().getFullYear());

  const totals = sqlite
    .prepare(
      `${rows}
       SELECT
         COALESCE(SUM(CASE WHEN gruppo = 'pagato' THEN importo END),0) as pagate,
         COALESCE(SUM(CASE WHEN gruppo = 'fatturare' THEN importo END),0) as daFatturare,
         COALESCE(SUM(CASE WHEN gruppo = 'lavorazione' THEN importo END),0) as inLavorazione,
         COALESCE(SUM(CASE WHEN gruppo = 'ko' THEN importo END),0) as perseKo,
         COALESCE(SUM(CASE WHEN gruppo = 'storno' THEN importo END),0) as storni,
         COALESCE(SUM(CASE WHEN gruppo = 'pagato' AND substr(COALESCE(data_pagamento, ''),1,4) = ? THEN importo END),0) as pagateAnno
       FROM righe WHERE ${scope}`
    )
    .get(year);
  const byMonth = sqlite
    .prepare(
      `${rows}
       SELECT substr(data_pagamento,1,7) as mese, COUNT(*) as righe, ROUND(SUM(importo),2) as importo
       FROM righe WHERE ${scope} AND data_pagamento IS NOT NULL AND gruppo = 'pagato'
       GROUP BY 1 ORDER BY 1 DESC LIMIT 24`
    )
    .all();
  const bySupplier = sqlite
    .prepare(
      `${rows}
       SELECT gestore, COUNT(*) as righe,
         ROUND(COALESCE(SUM(CASE WHEN gruppo = 'pagato' THEN importo END),0),2) as pagate,
         ROUND(COALESCE(SUM(CASE WHEN gruppo = 'fatturare' THEN importo END),0),2) as daFatturare,
         ROUND(COALESCE(SUM(CASE WHEN gruppo = 'lavorazione' THEN importo END),0),2) as inLavorazione,
         ROUND(COALESCE(SUM(CASE WHEN gruppo = 'storno' THEN importo END),0),2) as storni
       FROM righe WHERE ${scope} GROUP BY gestore ORDER BY pagate DESC`
    )
    .all();
  const reversals = sqlite
    .prepare(
      `${rows}
       SELECT data_pagamento as data, cliente, gestore, importo FROM righe WHERE ${scope} AND gruppo = 'storno'
       ORDER BY data_pagamento DESC, cliente LIMIT 500`
    )
    .all();
  // Stati scritti in un modo che non si conosce: contano in lavorazione, e la pagina lo dice
  const unknownStates = sqlite
    .prepare(
      `${rows}
       SELECT stato, COUNT(*) as righe FROM righe WHERE ${scope} AND gruppo = 'lavorazione' AND stato IS NOT NULL AND NOT portal_known(stato)
       GROUP BY stato ORDER BY stato`
    )
    .all();
  const plans = portalPlansOf(agent && all ? agent : user.id, connectorOf);
  const whose = all ? agent || null : user.id;
  res.json({ year, totals, byMonth, bySupplier, reversals, unknownStates, plans, bySource: commissionsBySource(whose, chosen), uncounted: uncountedContracts(whose, chosen), portals: portalTotals(whose, chosen) });
});

portalRouter.get('/plans/:id/pdf', (req, res, next) => {
  const row = sqlite.prepare('SELECT user_id, portal_id, pdf_path FROM commission_plans WHERE id = ?').get(Number(req.params.id)) as
    | { user_id: number; portal_id: number; pdf_path: string | null }
    | undefined;
  if (!row?.pdf_path || (row.user_id !== req.user!.id && !canAccessAll(req.user!))) { res.status(404).json({ error: 'PDF non disponibile' }); return; }
  assertPortalVisible(row.portal_id);
  const full = fileInside(PORTAL_FILES_DIR, row.pdf_path);
  if (!full) { res.status(404).json({ error: 'PDF non disponibile' }); return; }
  sendStoredFile(res, next, full, 'application/pdf', contentDisposition(req.query.download === '1' ? 'attachment' : 'inline', path.basename(full)));
});

// ---------------- Amministrazione portali ----------------

// I portali li porta il loro modulo (services/portals/module-portals.ts): qui si vedono e si impostano, non si creano e non si eliminano

portalRouter.get('/admin/portals', requirePermission('settings.manage'), (_req, res) => {
  const modules = new Map((sqlite.prepare('SELECT id, name FROM modules').all() as Array<{ id: string; name: string }>).map((m) => [m.id, m.name]));
  const rows = listPortals(false).filter((p) => connectorOf(p.adapter)).map((p) => ({
    id: p.id,
    slug: p.slug,
    name: p.name,
    baseUrl: p.base_url,
    adapter: p.adapter,
    /** Modulo che lo legge: null se non si sa */
    moduleId: p.module_id,
    module: modules.get(p.module_id ?? '') ?? null,
    active: Boolean(p.active),
    config: JSON.parse(p.config_json || '{}'),
    schedule: scheduleOf(p),
    accounts: (sqlite.prepare('SELECT COUNT(*) as c FROM portal_accounts WHERE portal_id = ?').get(p.id) as { c: number }).c
  }));
  res.json({ portals: rows });
});

const portalSchema = z.object({
  name: z.string().trim().min(2, 'Nome del portale: almeno 2 caratteri'),
  baseUrl: z.string().trim().refine(isWebAddress, 'Indirizzo non valido: scrivilo per intero, es. https://portale.example.com'),
  /** Se manca: come prima */
  active: z.boolean().optional(),
  /** Pagine da leggere. Se manca restano quelle salvate; se c'è le sostituisce tutte. */
  config: z
    .object({
      loginPath: z.string().optional(),
      contractPages: z.array(z.string()).optional(),
      plansPage: z.string().optional(),
      documentsPage: z.string().optional(),
      documentSections: z.array(z.string()).optional()
    })
    .optional(),
  /** Aggiornamento automatico: attivo o no, ora del server. Se manca resta la regola di prima. */
  schedule: z.object({ enabled: z.boolean(), hour: z.number().int().min(0).max(23) }).optional()
});

/** Il tipo non si cambia: lo dà il modulo che legge il portale. */
portalRouter.put('/admin/portals/:id', requirePermission('settings.manage'), (req, res) => {
  const parsed = portalSchema.safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ error: parsed.error.issues[0]?.message || 'Dati non validi', field: parsed.error.issues[0]?.path[0] }); return; }
  const d = parsed.data;
  const id = Number(req.params.id);
  const portal = getPortal(id);
  if (!portal || portal.adapter === LINK_ONLY) { res.status(404).json({ error: 'Portale inesistente' }); return; }
  assertPortalVisible(id);
  const stored = JSON.parse(portal.config_json || '{}') as { schedule?: unknown };
  const next = { base_url: d.baseUrl.replace(/\/$/, ''), config_json: JSON.stringify({ ...(d.config ?? stored), schedule: d.schedule ?? stored.schedule }) };
  const now = new Date().toISOString();
  let passwordsRemoved = 0;
  sqlite.exec('BEGIN IMMEDIATE');
  try {
    // Le password valgono per il sito su cui gli agenti le hanno scritte: su un altro non si mandano, si riscrivono
    if (loginSite(next) !== loginSite(portal)) {
      passwordsRemoved = Number(sqlite.prepare('UPDATE portal_accounts SET secret_enc = NULL, last_error = ?, updated_at = ? WHERE portal_id = ? AND secret_enc IS NOT NULL')
        .run('L\'indirizzo del portale è cambiato: controllalo e riscrivi la password', now, id).changes);
    }
    sqlite
      .prepare('UPDATE portals SET name = ?, base_url = ?, config_json = ?, active = ?, updated_at = ? WHERE id = ?')
      .run(d.name, next.base_url, next.config_json, (d.active ?? Boolean(portal.active)) ? 1 : 0, now, id);
    sqlite.exec('COMMIT');
  } catch (e) {
    sqlite.exec('ROLLBACK');
    throw e;
  }
  res.json({ ok: true, passwordsRemoved });
});
