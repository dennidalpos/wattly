import { Router } from 'express';
import { CONTACT_COLUMNS, contactColumns } from '../services/clients/client-contact.js';
import { sqlite } from '../db/connection.js';
import { canAccessAll, requireAuth, type AuthUser } from '../middleware/auth.js';
import { listMandates } from '../services/suppliers/mandates.js';
import { endingMandates, endingRecordFiles } from '../services/suppliers/supplier-info.js';
import { getSettings } from '../services/system/settings.js';
import { affiliationChoices, contractFilter, contractOrigin, documentFilter, listedPortalRow, mandateOwner, portalRowFilter, portalRowOrigin, scopeOf, visibleClient, viewerOf, visibleContract, type Scope } from '../services/clients/data-scope.js';
import { availableDocument, visibleDocument } from '../services/modules/module-scope.js';
import { issueGroups } from '../services/clients/issues.js';
import { affiliationFigures, heldRows, koToHandle } from '../services/contracts/commissions.js';
import { dueCallbacks, PUT_OFF } from '../services/clients/callbacks.js';
import { NOT_RENEWED, renewedIds } from '../services/contracts/renewals.js';
import { waitingContracts } from '../services/contracts/waiting.js';
import { localDay } from '../../../shared/src/local-day.js';
import { portalGroup } from '../../../shared/src/portal-rows.js';

export const dashboardRouter = Router();
dashboardRouter.use(requireAuth);

/** Provvigioni → Riepilogo: le cifre di ogni provenienza, divise per mandato e per fornitore. Con una scelta in alto resta solo quella, e il totale è il suo. */
dashboardRouter.get('/', (req, res) => {
  const user = viewerOf(req);
  const all = canAccessAll(user);
  const scope = scopeOf(req);
  const figures = affiliationFigures(all ? null : user.id);
  const mandates = new Map(listMandates({ userId: all ? null : user.id }).map((m) => [m.id, m]));
  res.json({
    total: scope ? figures.of(scope) : figures.total,
    affiliations: affiliationChoices(user).filter((c) => !scope || c.key === scope).map((c) => ({
      ...c,
      figures: figures.of(c.key),
      mandates: figures.mandates(c.key).map(({ id, ...rest }) => {
        const m = id === null ? undefined : mandates.get(id);
        return { id, label: m?.label ?? null, userName: m?.userName ?? null, agentCode: m?.agentCode ?? null, ...rest };
      })
    }))
  });
});

/**
 * Righe del portale senza Pay di chi guarda. Per chi vede tutto una pratica conta una volta sola, come nei totali:
 * dopo un cambio di agente vale la riga di chi la segue oggi, e una riga con il codice di prima, sostituita da quella nuova, non conta.
 * Le righe senza pratica restano tutte. Pratiche dal portale segue la stessa regola.
 */
const PORTAL_ROWS = `WITH ${heldRows('NOT portal_is_pay(pc.tipologia)')}`;
const ownRows = (all: boolean) => (all ? ' AND pc.conta' : ' AND pc.user_id = ?');
/**
 * Con il modulo spento, o con un portale senza agenzia o senza account, le righe non si vedono, come in Pratiche dal portale che dice quante sono;
 * quelle con una pratica restano come pratica, con il suo stato.
 */
const PORTAL_ON = listedPortalRow('pc');

/** Pratiche KO da gestire (recenti dal portale e tutte quelle del gestionale) e forniture da ricontattare: Oggi e contatori del menu. */
export function toHandle(user: AuthUser, scope: Scope) {
  const all = canAccessAll(user);
  const horizon = localDay(getSettings().expiryWarningDays);
  const cScope = (all ? '' : ' AND c.assigned_agent_id = ?') + contractFilter(scope);
  const args = all ? [] : [user.id];

  const allPortalKo = sqlite
    .prepare(
      `${PORTAL_ROWS}
       SELECT pc.id, ${visibleClient(user)} as clientId, pc.ragione_sociale as cliente, pc.gestore, pc.tipologia, pc.stato, pc.esito_partner as esito,
              pc.data_contratto as dataContratto, pc.pod_pdr as podPdr, pc.status_changed_at as dal,
              ${visibleContract(user)} as contractId, 'portale' as source, ${portalRowOrigin('pc')} as origin
       FROM lette pc
       WHERE ${koToHandle(all ? null : user.id, 'pc')} AND ${PORTAL_ON}
       ORDER BY COALESCE(pc.status_changed_at, pc.data_contratto) DESC`
    )
    .all() as Array<{ contractId: number | null; origin: string; stato: string }>;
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
  // Una fornitura già rinnovata non si ricontatta
  const renewed = JSON.stringify(renewedIds());
  const day = localDay();
  // expiringCount: tutte quelle entro il preavviso, come Scadenze; contactCount: senza quelle rimandate da un richiamo
  const { n: expiringCount, putOff } = sqlite
    .prepare(`SELECT COUNT(*) as n, COALESCE(SUM(${PUT_OFF}), 0) as putOff FROM contracts c WHERE c.expiry_date IS NOT NULL AND c.expiry_date <= ? AND c.status IN ('ATTIVO','SCADUTO') AND ${NOT_RENEWED}${cScope}`)
    .get(day, day, horizon, renewed, ...args) as { n: number; putOff: number };
  const expiredCount = (sqlite
    .prepare(`SELECT COUNT(*) as n FROM contracts c WHERE c.expiry_date IS NOT NULL AND c.expiry_date < ? AND c.status IN ('ATTIVO','SCADUTO') AND ${NOT_RENEWED}${cScope}`)
    .get(day, renewed, ...args) as { n: number }).n;
  // koOnPortal: tutte le KO arrivano dal portale, quindi si aprono in Pratiche dal portale e non in Contratti
  // Gli storni non stanno nel gruppo KO del portale né in Contratti: le pagine dicono quanti sono e dove vederli
  const koReversals = portalKo.filter((k) => portalGroup(k.stato) === 'storno').length;
  return { ko: [...portalKo, ...ownKo], koOnPortal: portalKo.length > 0 && ownKo.length === 0, koReversals, expiringCount, contactCount: expiringCount - putOff, expiredCount, horizon, renewed };
}

/** Contatori del menu e degli avvisi in alto: gli stessi numeri di Oggi. `waiting` è solo per gli avvisi: il menu non lo somma. */
dashboardRouter.get('/counts', (req, res) => {
  const { ko, koOnPortal, koReversals, contactCount } = toHandle(viewerOf(req), scopeOf(req));
  const toFix = issueGroups(viewerOf(req), scopeOf(req)).filter((g) => g.level === 'correggere' && !g.accepted).length;
  res.json({ expiring: contactCount, ko: ko.length, koOnPortal, koReversals, toFix, waiting: waitingContracts(viewerOf(req), scopeOf(req)).length });
});

/**
 * "Oggi": solo ciò su cui l'agente deve agire, in ordine di urgenza.
 */
dashboardRouter.get('/today', (req, res) => {
  const user = viewerOf(req);
  const all = canAccessAll(user);
  const settings = getSettings();
  const today = localDay();
  const in30 = localDay(30);
  const ago7 = new Date(Date.now() - 7 * 86400000).toISOString();
  const scope = scopeOf(req);
  const cScope = all ? '' : ' AND c.assigned_agent_id = ?'; // anche per i clienti: la scelta di portale o mandato si aggiunge solo alle pratiche
  const args = all ? [] : [user.id];

  // 1. Pratiche KO e quante forniture da ricontattare
  const { ko, koOnPortal, expiringCount, contactCount, expiredCount, horizon, renewed } = toHandle(user, scope);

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

  // 3. Forniture in scadenza (o scadute) da ricontattare, senza quelle rimandate da un richiamo
  const expiring = sqlite
    .prepare(
      `SELECT c.id, c.client_id as clientId, cl.display_name as cliente, ${CONTACT_COLUMNS}, c.supplier_name as fornitore, c.offer_name as offerta,
              c.commodity, c.expiry_date as scadenza, sp.code as podPdr, ${contractOrigin('c')} as origin
       FROM contracts c JOIN clients cl ON cl.id = c.client_id LEFT JOIN supply_points sp ON sp.id = c.supply_point_id
       WHERE c.expiry_date IS NOT NULL AND c.expiry_date <= ? AND c.status IN ('ATTIVO','SCADUTO') AND ${NOT_RENEWED} AND NOT ${PUT_OFF}${cScope}${contractFilter(scope)}
       ORDER BY c.expiry_date ASC LIMIT 60`
    )
    .all(horizon, renewed, today, today, ...args) as Array<{ scadenza: string }>;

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

  // 6. Pratiche ferme prima dell'attivazione
  const waiting = waitingContracts(user, scope);

  const cte = sqlite
    .prepare(
      `SELECT COUNT(*) as n FROM modulistica_items WHERE category = 'CTE' AND ${availableDocument()} AND expiry_date <> '' AND expiry_date <= ? AND ${visibleDocument()}${documentFilter(scope, user)}`
    )
    .get(in30) as { n: number };

  res.json({
    today,
    horizonDays: settings.expiryWarningDays,
    ko: ko.slice(0, 30),
    koCount: ko.length,
    koOnPortal,
    changes,
    expiring,
    expiringCount,
    contactCount,
    callbacks: dueCallbacks(all ? null : user.id, CONTACT_COLUMNS),
    expiredCount,
    docs,
    openOnPortal: open.n,
    waiting: waiting.slice(0, 30),
    waitingCount: waiting.length,
    cteExpiring: cte.n,
    mandates: endingMandates(mandateOwner(req), horizon),
    recordFiles: endingRecordFiles(mandateOwner(req), horizon)
  });
});
