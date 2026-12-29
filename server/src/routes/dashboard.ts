import { Router } from 'express';
import { CONTACT_COLUMNS, contactColumns } from '../services/clients/client-contact.js';
import { sqlite } from '../db/connection.js';
import { can, canAccessAll, requireAuth, type AuthUser } from '../middleware/auth.js';
import { endingMandates, endingRecordFiles } from '../services/suppliers/supplier-info.js';
import { getSettings } from '../services/system/settings.js';
import { contractFilter, contractOrigin, documentFilter, portalRowFilter, portalRowOrigin, scopeOf, visibleClient, visibleContract, type Scope } from '../services/clients/data-scope.js';
import { visibleDocument, visiblePortal } from '../services/modules/module-scope.js';
import { issueGroups } from '../services/clients/issues.js';
import { commissionSummary, heldRows } from '../services/contracts/commissions.js';
import { localDay } from '../../../shared/src/local-day.js';
import { portalGroup } from '../../../shared/src/portal-rows.js';

export const dashboardRouter = Router();
dashboardRouter.use(requireAuth);

dashboardRouter.get('/', (req, res) => {
  const user = req.user!;
  const all = canAccessAll(user);
  const agentFilter = all ? '' : ' AND assigned_agent_id = ?';
  const agentParams = all ? [] : [user.id];
  const scope = scopeOf(req);
  // I clienti si contano sempre tutti: la scelta di portale o mandato vale per le pratiche
  const ctFilter = agentFilter + contractFilter(scope, 'contracts');

  const today = localDay();
  const in30 = localDay(30);
  const in60 = localDay(60);
  const in90 = localDay(90);

  const clientsCount = (sqlite.prepare(`SELECT COUNT(*) as c FROM clients WHERE 1=1${agentFilter}`).get(...agentParams) as { c: number }).c;
  const spCount = (sqlite.prepare(
    all
      ? 'SELECT COUNT(*) as c FROM supply_points'
      : 'SELECT COUNT(*) as c FROM supply_points sp INNER JOIN clients cl ON sp.client_id = cl.id WHERE cl.assigned_agent_id = ?'
  ).get(...agentParams) as { c: number }).c;

  const expiredActiveCount = (sqlite.prepare(
    `SELECT COUNT(*) as c FROM contracts WHERE expiry_date IS NOT NULL AND expiry_date < ? AND status IN ('ATTIVO','SCADUTO')${ctFilter}`
  ).get(today, ...agentParams) as { c: number }).c;

  const expiring30 = (sqlite.prepare(
    `SELECT COUNT(*) as c FROM contracts WHERE expiry_date >= ? AND expiry_date <= ? AND status IN ('ATTIVO','SCADUTO')${ctFilter}`
  ).get(today, in30, ...agentParams) as { c: number }).c;

  const expiring60 = (sqlite.prepare(
    `SELECT COUNT(*) as c FROM contracts WHERE expiry_date >= ? AND expiry_date <= ? AND status IN ('ATTIVO','SCADUTO')${ctFilter}`
  ).get(today, in60, ...agentParams) as { c: number }).c;

  // La scheda apre «Da ricontattare»: conta con lo stesso preavviso
  const warnDays = getSettings().expiryWarningDays;
  const expiringDue = (sqlite.prepare(
    `SELECT COUNT(*) as c FROM contracts WHERE expiry_date >= ? AND expiry_date <= ? AND status IN ('ATTIVO','SCADUTO')${ctFilter}`
  ).get(today, localDay(warnDays), ...agentParams) as { c: number }).c;

  const expiring90 = (sqlite.prepare(
    `SELECT COUNT(*) as c FROM contracts WHERE expiry_date >= ? AND expiry_date <= ? AND status IN ('ATTIVO','SCADUTO')${ctFilter}`
  ).get(today, in90, ...agentParams) as { c: number }).c;

  const pendingActivationCount = (sqlite.prepare(
    `SELECT COUNT(*) as c FROM contracts WHERE expiry_date IS NULL AND is_indefinite = 0 AND status IN ('FIRMATO','IN_LAVORAZIONE','QUALITY_CALL_OTP','PAGATO','DA_FATTURARE')${ctFilter}`
  ).get(...agentParams) as { c: number }).c;

  const koCount = (sqlite.prepare(
    `SELECT COUNT(*) as c FROM contracts WHERE status = 'KO'${ctFilter}`
  ).get(...agentParams) as { c: number }).c;

  const inLavorazioneCount = (sqlite.prepare(
    `SELECT COUNT(*) as c FROM contracts WHERE status IN ('IN_LAVORAZIONE','QUALITY_CALL_OTP','FIRMATO')${ctFilter}`
  ).get(...agentParams) as { c: number }).c;

  // Stesse righe di Provvigioni → Importi, così le due pagine coincidono
  const commissions = commissionSummary(all ? null : user.id, scope);

  const bySupplier = sqlite.prepare(
    // Raggruppa per fornitore censito (supplier_id) quando presente, così le varianti del nome
    // ("Alfa"/"ALFA", "Alfa"/"Alfa Energia") finiscono nella stessa riga.
    `SELECT COALESCE(s.name, c.supplier_name) as supplier_name, COUNT(*) as total,
      SUM(CASE WHEN c.status = 'ATTIVO' THEN 1 ELSE 0 END) as attivi,
      SUM(CASE WHEN c.status = 'PAGATO' THEN 1 ELSE 0 END) as pagati,
      SUM(CASE WHEN c.status = 'KO' THEN 1 ELSE 0 END) as ko
     FROM contracts c LEFT JOIN suppliers s ON s.id = c.supplier_id
     WHERE 1=1${all ? '' : ' AND c.assigned_agent_id = ?'}${contractFilter(scope)}
     GROUP BY COALESCE(s.name, c.supplier_name)
     ORDER BY total DESC
     LIMIT 12`
  ).all(...agentParams);

  // 5B.4 — CTE della Modulistica: stato calcolato sulla data di scadenza (non sul valore salvato al sync)
  const cte = sqlite.prepare(
    `SELECT SUM(expiry_date < ?) as expired, SUM(expiry_date >= ? AND expiry_date <= ?) as expiring, SUM(expiry_date > ?) as valid, COUNT(*) as total
     FROM modulistica_items WHERE category = 'CTE' AND removed_at IS NULL AND expiry_date IS NOT NULL AND expiry_date <> '' AND ${visibleDocument()}${documentFilter(scope, user)}`
  ).get(today, today, in30, in30) as { expired: number | null; expiring: number | null; valid: number | null; total: number };

  res.json({
    cte: { expired: cte.expired || 0, expiring: cte.expiring || 0, valid: cte.valid || 0, total: cte.total || 0 },
    kpis: {
      clientsCount,
      supplyPointsCount: spCount,
      expiredActiveCount,
      expiring30,
      expiring60,
      expiring90,
      expiringDue,
      warnDays,
      pendingActivationCount,
      koCount,
      inLavorazioneCount,
      commissionPaid: Math.round(commissions.paid * 100) / 100,
      commissionExpected: Math.round(commissions.expected * 100) / 100,
      commissionReversed: Math.round(commissions.reversed * 100) / 100,
      lastReversal: commissions.lastReversal
    },
    bySupplier: bySupplier.map((s) => ({ ...s, provvigioni: Math.round((commissions.paidBySupplier.get(String(s.supplier_name)) || 0) * 100) / 100 }))
  });
});

/**
 * Righe del portale senza Pay di chi guarda. Per chi vede tutto una pratica conta una volta sola, come nei totali:
 * dopo un cambio di agente vale la riga di chi la segue oggi, e una riga con il codice di prima, sostituita da quella nuova, non conta.
 * Le righe senza pratica restano tutte. Stato sul portale segue la stessa regola.
 */
const PORTAL_ROWS = `WITH ${heldRows('NOT portal_is_pay(pc.tipologia)')}`;
const ownRows = (all: boolean) => (all ? ' AND pc.conta' : ' AND pc.user_id = ?');
/** Con il modulo spento le righe del suo portale non si vedono; quelle con una pratica restano come pratica, con il suo stato. */
const PORTAL_ON = `EXISTS (SELECT 1 FROM portals vp WHERE vp.id = pc.portal_id AND ${visiblePortal('vp')})`;

/** Pratiche KO da gestire (recenti dal portale e tutte quelle del gestionale) e forniture da ricontattare: Oggi e contatori del menu. */
export function toHandle(user: AuthUser, scope: Scope) {
  const all = canAccessAll(user);
  const horizon = localDay(getSettings().expiryWarningDays);
  const ago7 = new Date(Date.now() - 7 * 86400000).toISOString();
  const ago120 = localDay(-120);
  const cScope = (all ? '' : ' AND c.assigned_agent_id = ?') + contractFilter(scope);
  const args = all ? [] : [user.id];

  const allPortalKo = sqlite
    .prepare(
      `${PORTAL_ROWS}
       SELECT pc.id, ${visibleClient(user)} as clientId, pc.ragione_sociale as cliente, pc.gestore, pc.tipologia, pc.stato, pc.esito_partner as esito,
              pc.data_contratto as dataContratto, pc.pod_pdr as podPdr, pc.status_changed_at as dal,
              ${visibleContract(user)} as contractId, 'portale' as source, ${portalRowOrigin('pc')} as origin
       FROM lette pc
       -- Uno storno senza pratica è solo sul portale; con la pratica, quella è già KO
       WHERE (portal_group(pc.stato) = 'ko' OR (portal_group(pc.stato) = 'storno' AND pc.contract_id IS NULL))
         AND (COALESCE(pc.data_contratto, '') >= ? OR COALESCE(pc.status_changed_at, '') >= ?)${ownRows(all)} AND ${PORTAL_ON}
       ORDER BY COALESCE(pc.status_changed_at, pc.data_contratto) DESC`
    )
    .all(ago120, ago7, ...args) as Array<{ contractId: number | null; origin: string; stato: string }>;
  const portalKo = allPortalKo.filter((k) => !scope || k.origin === scope);
  // Una pratica già in elenco come riga del portale non si ripete, nemmeno se la riga è in un'altra scelta: la somma resta "Tutti"
  const listed = new Set(allPortalKo.map((k) => k.contractId).filter((id) => id != null));
  const ownKo = (sqlite
    .prepare(
      `SELECT c.id, c.client_id as clientId, cl.display_name as cliente, c.supplier_name as gestore, c.operation_type as tipologia, 'KO' as stato,
              COALESCE(c.ko_reason, c.partner_outcome) as esito, c.sign_date as dataContratto, sp.code as podPdr, c.updated_at as dal,
              c.id as contractId, 'gestionale' as source, ${contractOrigin('c')} as origin
       FROM contracts c JOIN clients cl ON cl.id = c.client_id LEFT JOIN supply_points sp ON sp.id = c.supply_point_id
       WHERE c.status = 'KO'${cScope}
       ORDER BY COALESCE(c.sign_date, c.updated_at) DESC`
    )
    .all(...args) as Array<{ contractId: number }>).filter((k) => !listed.has(k.contractId));
  const expiringCount = (sqlite
    .prepare(`SELECT COUNT(*) as n FROM contracts c WHERE c.expiry_date IS NOT NULL AND c.expiry_date <= ? AND c.status IN ('ATTIVO','SCADUTO')${cScope}`)
    .get(horizon, ...args) as { n: number }).n;
  const expiredCount = (sqlite
    .prepare(`SELECT COUNT(*) as n FROM contracts c WHERE c.expiry_date IS NOT NULL AND c.expiry_date < ? AND c.status IN ('ATTIVO','SCADUTO')${cScope}`)
    .get(localDay(), ...args) as { n: number }).n;
  // koOnPortal: tutte le KO arrivano dal portale, quindi si aprono in Stato sul portale e non in Contratti
  // Gli storni non stanno nel filtro KO del portale né in Contratti: le pagine dicono quanti sono e dove vederli
  const koReversals = portalKo.filter((k) => portalGroup(k.stato) === 'storno').length;
  return { ko: [...portalKo, ...ownKo], koOnPortal: portalKo.length > 0 && ownKo.length === 0, koReversals, expiringCount, expiredCount, horizon };
}

/** Contatori del menu: gli stessi numeri di Oggi. */
dashboardRouter.get('/counts', (req, res) => {
  const { ko, koOnPortal, koReversals, expiringCount } = toHandle(req.user!, scopeOf(req));
  const toFix = issueGroups(req.user!, scopeOf(req)).filter((g) => g.level === 'correggere' && !g.accepted).length;
  res.json({ expiring: expiringCount, ko: ko.length, koOnPortal, koReversals, toFix });
});

/**
 * "Oggi": solo ciò su cui l'agente deve agire, in ordine di urgenza.
 */
dashboardRouter.get('/today', (req, res) => {
  const user = req.user!;
  const all = canAccessAll(user);
  const settings = getSettings();
  const today = localDay();
  const in30 = localDay(30);
  const ago7 = new Date(Date.now() - 7 * 86400000).toISOString();
  const scope = scopeOf(req);
  const cScope = all ? '' : ' AND c.assigned_agent_id = ?'; // anche per i clienti: la scelta di portale o mandato si aggiunge solo alle pratiche
  const args = all ? [] : [user.id];

  // 1. Pratiche KO e quante forniture da ricontattare
  const { ko, koOnPortal, expiringCount, expiredCount, horizon } = toHandle(user, scope);

  // 2. Cambi di stato degli ultimi 7 giorni: lo stesso cambiamento letto nei portali di due agenti è uno solo
  const changes = sqlite
    .prepare(
      `${PORTAL_ROWS}
       SELECT pc.id, ${visibleClient(user)} as clientId, pc.ragione_sociale as cliente, pc.gestore, pc.tipologia, pc.previous_stato as da, pc.stato as a, pc.status_changed_at as quando, ${portalRowOrigin('pc')} as origin
       FROM lette pc
       WHERE pc.previous_stato IS NOT NULL AND pc.status_changed_at >= ?${ownRows(all)} AND (${PORTAL_ON} OR ${visibleContract(user)} IS NOT NULL)${portalRowFilter(scope)}
       ORDER BY pc.status_changed_at DESC LIMIT 30`
    )
    .all(ago7, ...args);

  // 3. Forniture in scadenza (o scadute) da ricontattare
  const expiring = sqlite
    .prepare(
      `SELECT c.id, c.client_id as clientId, cl.display_name as cliente, ${CONTACT_COLUMNS}, c.supplier_name as fornitore, c.offer_name as offerta,
              c.commodity, c.expiry_date as scadenza, sp.code as podPdr, ${contractOrigin('c')} as origin
       FROM contracts c JOIN clients cl ON cl.id = c.client_id LEFT JOIN supply_points sp ON sp.id = c.supply_point_id
       WHERE c.expiry_date IS NOT NULL AND c.expiry_date <= ? AND c.status IN ('ATTIVO','SCADUTO')${cScope}${contractFilter(scope)}
       ORDER BY c.expiry_date ASC LIMIT 60`
    )
    .all(horizon, ...args) as Array<{ scadenza: string }>;

  // 4. Documenti d'identità in scadenza
  const docs = sqlite
    .prepare(
      `SELECT c.id as clientId, c.display_name as cliente, ${contactColumns('c')}, CASE WHEN c.client_type = 'PRIVATE' THEN c.doc_scadenza ELSE COALESCE(c.rapp_doc_scadenza, c.doc_scadenza) END as scadenza
       FROM clients c WHERE CASE WHEN c.client_type = 'PRIVATE' THEN c.doc_scadenza ELSE COALESCE(c.rapp_doc_scadenza, c.doc_scadenza) END IS NOT NULL AND CASE WHEN c.client_type = 'PRIVATE' THEN c.doc_scadenza ELSE COALESCE(c.rapp_doc_scadenza, c.doc_scadenza) END <= ?${cScope}
       ORDER BY scadenza ASC LIMIT 20`
    )
    .all(in30, ...args);

  // 5. Pratiche ancora aperte sul portale
  const open = sqlite
    .prepare(
      `${PORTAL_ROWS} SELECT COUNT(*) as n FROM lette pc WHERE portal_group(pc.stato) = 'lavorazione'${ownRows(all)} AND ${PORTAL_ON}${portalRowFilter(scope)}`
    )
    .get(...args) as { n: number };

  const cte = sqlite
    .prepare(
      `SELECT COUNT(*) as n FROM modulistica_items WHERE category = 'CTE' AND removed_at IS NULL AND expiry_date IS NOT NULL AND expiry_date >= ? AND expiry_date <= ? AND ${visibleDocument()}${documentFilter(scope, user)}`
    )
    .get(today, in30) as { n: number };

  res.json({
    today,
    horizonDays: settings.expiryWarningDays,
    ko: ko.slice(0, 30),
    koCount: ko.length,
    koOnPortal,
    changes,
    expiring,
    expiringCount,
    expiredCount,
    docs,
    openOnPortal: open.n,
    cteExpiring: cte.n,
    mandates: endingMandates(can(user, 'mandates.manage') ? null : user.id, horizon),
    recordFiles: endingRecordFiles(can(user, 'mandates.manage') ? null : user.id, horizon)
  });
});
