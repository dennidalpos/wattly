import fs from 'node:fs';
import path from 'node:path';
import { Router } from 'express';
import { z } from 'zod';
import { PORTAL_FILES_DIR, sqlite } from '../db/connection.js';
import { canAccessAll, requireAuth, requirePermission } from '../middleware/auth.js';
import { encryptSecret } from '../services/secrets.js';
import { plugin } from '../plugins/index.js';
import { getAccount, getPortal, lastRun, LINK_ONLY, listPortals } from '../services/portal-accounts.js';
import { ensurePortalMandate } from '../services/mandates.js';

export const portalRouter = Router();
portalRouter.use(requireAuth);

function publicJob(userId: number, portalId: number) {
  const j = plugin.portal?.getJob(userId, portalId);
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

// Stato portali + account dell'utente corrente
portalRouter.get('/', (req, res) => {
  const user = req.user!;
  const portals = listPortals(true).map((p) => {
    const a = getAccount(user.id, p.id);
    const run = lastRun(user.id, p.id);
    return {
      id: p.id,
      slug: p.slug,
      name: p.name,
      baseUrl: p.base_url,
      linkOnly: p.adapter === LINK_ONLY,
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
      lastRun: run ? { ...run, summary: run.summary_json ? JSON.parse(String(run.summary_json)) : null, summary_json: undefined } : null
    };
  });
  res.json({ portals, connector: Boolean(plugin.portal) });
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
    if (!portal || !portal.active) { res.status(404).json({ error: 'Portale non trovato' }); return; }
    if (portal.adapter === LINK_ONLY) { res.status(409).json({ error: 'Portale di solo collegamento: si apre dal browser, il gestionale non salva le credenziali' }); return; }
    const parsed = accountSchema.safeParse(req.body);
    if (!parsed.success) { res.status(400).json({ error: parsed.error.issues[0]?.message || 'Dati non validi' }); return; }
    const d = parsed.data;
    if (!plugin.portal) { res.status(501).json({ error: 'Nessun connettore del portale installato' }); return; }
    const check = await plugin.portal.testLogin(portal, d.username, d.password);
    if (!check.ok) {
      res.status(check.code === 'UNREACHABLE' ? 503 : 401).json({ error: check.message || 'Accesso al portale non riuscito' });
      return;
    }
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
  if (typeof req.body?.autoSync === 'boolean') {
    sqlite.prepare('UPDATE portal_accounts SET auto_sync = ?, updated_at = ? WHERE id = ?').run(req.body.autoSync && a.secret_enc ? 1 : 0, new Date().toISOString(), a.id);
  }
  res.json({ ok: true });
});

portalRouter.delete('/:portalId/account', (req, res) => {
  sqlite.prepare('DELETE FROM portal_accounts WHERE user_id = ? AND portal_id = ?').run(req.user!.id, Number(req.params.portalId));
  res.json({ ok: true });
});

portalRouter.post('/:portalId/sync', (req, res) => {
  const portalId = Number(req.params.portalId);
  const a = getAccount(req.user!.id, portalId);
  if (!a) { res.status(400).json({ error: 'Collega prima il tuo account del portale (Mandati e portali → I miei accessi)' }); return; }
  const password = typeof req.body?.password === 'string' && req.body.password ? String(req.body.password) : undefined;
  if (!a.secret_enc && !password) { res.status(400).json({ error: 'Password del portale richiesta', code: 'PASSWORD_REQUIRED' }); return; }
  const steps = Array.isArray(req.body?.steps) ? req.body.steps : undefined;
  if (!plugin.portal) { res.status(501).json({ error: 'Nessun connettore del portale installato' }); return; }
  plugin.portal.startSync(req.user!.id, portalId, { trigger: 'manuale', password, steps, forceDocuments: Boolean(req.body?.forceDocuments) });
  res.status(202).json({ job: publicJob(req.user!.id, portalId) });
});

portalRouter.get('/:portalId/job', (req, res) => {
  res.json({ job: publicJob(req.user!.id, Number(req.params.portalId)) });
});

// ---------------- Pratiche dal portale ----------------

portalRouter.get('/contracts', (req, res) => {
  const user = req.user!;
  const all = canAccessAll(user);
  const where: string[] = ['1=1'];
  const params: Array<string | number> = [];
  if (!all) { where.push('pc.user_id = ?'); params.push(user.id); }
  const agent = Number(req.query.agentId);
  if (all && agent) { where.push('pc.user_id = ?'); params.push(agent); }
  const group = String(req.query.group || '');
  if (group === 'ko') where.push("LOWER(pc.stato) LIKE 'ko%'");
  else if (group === 'lavorazione') where.push("LOWER(pc.stato) NOT LIKE 'ko%' AND LOWER(pc.stato) NOT LIKE '%pagat%' AND LOWER(pc.stato) NOT LIKE '%fattur%'");
  else if (group === 'fatturare') where.push("LOWER(pc.stato) LIKE '%fattur%'");
  else if (group === 'pagato') where.push("LOWER(pc.stato) LIKE '%pagat%'");
  const q = String(req.query.q || '').trim().toLowerCase();
  if (q) {
    where.push("(LOWER(COALESCE(pc.ragione_sociale,'')) LIKE ? OR LOWER(COALESCE(pc.pod_pdr,'')) LIKE ? OR LOWER(COALESCE(pc.contract_code,'')) LIKE ? OR LOWER(COALESCE(pc.cf_piva,'')) LIKE ?)");
    params.push(`%${q}%`, `%${q}%`, `%${q}%`, `%${q}%`);
  }
  if (req.query.includePay !== '1') where.push("LOWER(COALESCE(pc.tipologia,'')) NOT IN ('pay')");
  const rows = sqlite
    .prepare(
      `SELECT pc.id, pc.contract_code as contractCode, pc.data_contratto as dataContratto, pc.ragione_sociale as cliente, pc.cf_piva as cfPiva,
              pc.gestore, pc.profilo, pc.tipologia, pc.offerta, pc.pod_pdr as podPdr, pc.stato, pc.previous_stato as statoPrecedente,
              pc.status_changed_at as statoCambiatoIl, pc.esito_partner as esitoPartner, pc.note, pc.provvigione, pc.data_pagamento as dataPagamento,
              pc.client_id as clientId, pc.contract_id as contractId, pc.last_seen_at as lastSeenAt, u.full_name as agente, p.name as portale
       FROM portal_contracts pc JOIN users u ON u.id = pc.user_id JOIN portals p ON p.id = pc.portal_id
       WHERE ${where.join(' AND ')}
       ORDER BY COALESCE(pc.status_changed_at, '') DESC, COALESCE(pc.data_contratto, '') DESC
       LIMIT 2000`
    )
    .all(...params);
  const counts = sqlite
    .prepare(
      `SELECT
         SUM(CASE WHEN LOWER(stato) LIKE 'ko%' THEN 1 ELSE 0 END) as ko,
         SUM(CASE WHEN LOWER(stato) LIKE '%fattur%' THEN 1 ELSE 0 END) as fatturare,
         SUM(CASE WHEN LOWER(stato) LIKE '%pagat%' THEN 1 ELSE 0 END) as pagato,
         SUM(CASE WHEN LOWER(stato) NOT LIKE 'ko%' AND LOWER(stato) NOT LIKE '%pagat%' AND LOWER(stato) NOT LIKE '%fattur%' THEN 1 ELSE 0 END) as lavorazione,
         COUNT(*) as totale
       FROM portal_contracts WHERE LOWER(COALESCE(tipologia,'')) <> 'pay' ${all ? '' : 'AND user_id = ?'}`
    )
    .get(...(all ? [] : [user.id]));
  res.json({ rows, counts });
});

// ---------------- Provvigioni ----------------

/**
 * Righe con provvigione: quelle del portale più le pratiche dei mandati senza portale (D5).
 * Una pratica già presente tra le righe del portale non si conta due volte; le bozze sono escluse.
 */
const COMMISSION_ROWS = `
  WITH righe AS (
    SELECT user_id, gestore, provvigione as importo, data_pagamento,
           CASE WHEN stato IS NULL THEN NULL
                WHEN LOWER(stato) LIKE 'ko%' THEN 'ko'
                WHEN LOWER(stato) LIKE '%pagat%' THEN 'pagato'
                WHEN LOWER(stato) LIKE '%fattur%' THEN 'fatturare'
                ELSE 'lavorazione' END as gruppo
    FROM portal_contracts
    UNION ALL
    SELECT c.assigned_agent_id, c.supplier_name,
           CASE WHEN c.status = 'PAGATO' THEN COALESCE(c.commission_paid, c.commission_expected)
                WHEN c.status <> 'KO' AND c.commission_paid > 0 THEN c.commission_paid
                ELSE c.commission_expected END,
           c.payment_date,
           CASE WHEN c.status = 'KO' THEN 'ko'
                WHEN c.status = 'PAGATO' OR c.commission_paid > 0 THEN 'pagato'
                WHEN c.status = 'DA_FATTURARE' THEN 'fatturare'
                ELSE 'lavorazione' END
    FROM contracts c
    JOIN agent_mandates m ON m.id = c.mandate_id
    LEFT JOIN agencies a ON a.id = m.agency_id
    LEFT JOIN portals p ON p.id = a.portal_id
    WHERE (p.id IS NULL OR p.adapter = 'solo-link') AND c.status <> 'BOZZA'
      AND NOT EXISTS (SELECT 1 FROM portal_contracts pc WHERE pc.contract_id = c.id)
  )`;

portalRouter.get('/commissions', (req, res) => {
  const user = req.user!;
  const all = canAccessAll(user);
  const agent = Number(req.query.agentId);
  const scope = all ? (agent ? 'user_id = ?' : '1=1') : 'user_id = ?';
  const args = all ? (agent ? [agent] : []) : [user.id];
  const year = String(req.query.year || new Date().getFullYear());

  const totals = sqlite
    .prepare(
      `${COMMISSION_ROWS}
       SELECT
         COALESCE(SUM(CASE WHEN gruppo = 'pagato' THEN importo END),0) as pagate,
         COALESCE(SUM(CASE WHEN gruppo = 'fatturare' THEN importo END),0) as daFatturare,
         COALESCE(SUM(CASE WHEN gruppo = 'lavorazione' THEN importo END),0) as inLavorazione,
         COALESCE(SUM(CASE WHEN gruppo = 'ko' THEN importo END),0) as perseKo,
         COALESCE(SUM(CASE WHEN gruppo = 'pagato' AND substr(COALESCE(data_pagamento, ''),1,4) = ? THEN importo END),0) as pagateAnno
       FROM righe WHERE ${scope}`
    )
    .get(year, ...args);
  const byMonth = sqlite
    .prepare(
      `${COMMISSION_ROWS}
       SELECT substr(data_pagamento,1,7) as mese, COUNT(*) as righe, ROUND(SUM(importo),2) as importo
       FROM righe WHERE ${scope} AND data_pagamento IS NOT NULL AND gruppo = 'pagato'
       GROUP BY 1 ORDER BY 1 DESC LIMIT 24`
    )
    .all(...args);
  const bySupplier = sqlite
    .prepare(
      `${COMMISSION_ROWS}
       SELECT gestore, COUNT(*) as righe,
         ROUND(COALESCE(SUM(CASE WHEN gruppo = 'pagato' THEN importo END),0),2) as pagate,
         ROUND(COALESCE(SUM(CASE WHEN gruppo = 'fatturare' THEN importo END),0),2) as daFatturare,
         ROUND(COALESCE(SUM(CASE WHEN gruppo = 'lavorazione' THEN importo END),0),2) as inLavorazione
       FROM righe WHERE ${scope} GROUP BY gestore ORDER BY pagate DESC`
    )
    .all(...args);
  const plans = sqlite
    .prepare(
      `SELECT id, gestore, profilo, tipologia, offerta, livello, importo, importo_text as importoText, pdf_path IS NOT NULL as hasPdf, synced_at as syncedAt
       FROM commission_plans WHERE user_id = ? ORDER BY gestore, profilo, tipologia, offerta`
    )
    .all(agent && all ? agent : user.id);
  res.json({ year, totals, byMonth, bySupplier, plans });
});

portalRouter.get('/plans/:id/pdf', (req, res) => {
  const row = sqlite.prepare('SELECT user_id, gestore, pdf_path FROM commission_plans WHERE id = ?').get(Number(req.params.id)) as
    | { user_id: number; gestore: string; pdf_path: string | null }
    | undefined;
  if (!row?.pdf_path || (row.user_id !== req.user!.id && !canAccessAll(req.user!))) { res.status(404).json({ error: 'PDF non disponibile' }); return; }
  const full = path.resolve(PORTAL_FILES_DIR, row.pdf_path);
  if (!full.startsWith(path.resolve(PORTAL_FILES_DIR)) || !fs.existsSync(full)) { res.status(404).json({ error: 'PDF non disponibile' }); return; }
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `inline; filename="${path.basename(full)}"`);
  fs.createReadStream(full).pipe(res);
});

// ---------------- Amministrazione portali ----------------

portalRouter.get('/admin/portals', requirePermission('settings.manage'), (_req, res) => {
  const rows = listPortals(false).map((p) => ({
    id: p.id,
    slug: p.slug,
    name: p.name,
    baseUrl: p.base_url,
    adapter: p.adapter,
    active: Boolean(p.active),
    config: JSON.parse(p.config_json || '{}'),
    accounts: (sqlite.prepare('SELECT COUNT(*) as c FROM portal_accounts WHERE portal_id = ?').get(p.id) as { c: number }).c
  }));
  res.json({ portals: rows });
});

const portalSchema = z.object({
  name: z.string().trim().min(2, 'Nome del portale: almeno 2 caratteri'),
  baseUrl: z.string().trim().url('Indirizzo non valido: scrivilo per intero, es. https://portale.example.com')
    .refine((v) => /^https?:\/\//i.test(v), 'Indirizzo non valido: scrivilo per intero, es. https://portale.example.com'),
  adapter: z.enum(['filament-report', LINK_ONLY]).default('filament-report'),
  active: z.boolean().default(true),
  config: z
    .object({
      loginPath: z.string().optional(),
      contractPages: z.array(z.string()).optional(),
      plansPage: z.string().optional(),
      documentsPage: z.string().optional(),
      documentSections: z.array(z.string()).optional()
    })
    .default({})
});

portalRouter.post('/admin/portals', requirePermission('settings.manage'), (req, res) => {
  const parsed = portalSchema.safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ error: parsed.error.issues[0]?.message || 'Dati non validi', field: parsed.error.issues[0]?.path[0] }); return; }
  const d = parsed.data;
  const slug = d.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || `portale-${Date.now()}`;
  const now = new Date().toISOString();
  try {
    const info = sqlite
      .prepare('INSERT INTO portals (slug, name, base_url, adapter, config_json, active, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?)')
      .run(slug, d.name, d.baseUrl.replace(/\/$/, ''), d.adapter, JSON.stringify(d.config), d.active ? 1 : 0, now, now);
    res.status(201).json({ id: Number(info.lastInsertRowid) });
  } catch {
    res.status(409).json({ error: 'Esiste già un portale con questo nome', field: 'name' });
  }
});

portalRouter.put('/admin/portals/:id', requirePermission('settings.manage'), (req, res) => {
  const parsed = portalSchema.safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ error: parsed.error.issues[0]?.message || 'Dati non validi', field: parsed.error.issues[0]?.path[0] }); return; }
  const d = parsed.data;
  const id = Number(req.params.id);
  const linked = (sqlite.prepare('SELECT COUNT(*) as c FROM portal_accounts WHERE portal_id = ?').get(id) as { c: number }).c;
  if (d.adapter === LINK_ONLY && linked > 0) {
    res.status(409).json({ error: 'Ci sono agenti collegati a questo portale: prima devono scollegare il loro accesso', field: 'adapter' });
    return;
  }
  sqlite
    .prepare('UPDATE portals SET name = ?, base_url = ?, adapter = ?, config_json = ?, active = ?, updated_at = ? WHERE id = ?')
    .run(d.name, d.baseUrl.replace(/\/$/, ''), d.adapter, JSON.stringify(d.config), d.active ? 1 : 0, new Date().toISOString(), id);
  res.json({ ok: true });
});
