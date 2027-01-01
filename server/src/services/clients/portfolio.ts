import { inTransaction, sqlite } from '../../db/connection.js';
import { HttpError } from '../../middleware/auth.js';
import { isUpdating } from '../portals/connectors.js';
import { getPortal, listPortals } from '../portals/portal-accounts.js';
import { localDayOf } from '../../../../shared/src/local-day.js';

/**
 * Gestione del portafoglio clienti per utente.
 * Regola unica: cliente e tutte le sue pratiche appartengono SEMPRE allo stesso utente.
 * Ogni spostamento avviene in transazione e lascia traccia nella cronologia del cliente.
 */

function userName(id: number): string {
  const r = sqlite.prepare('SELECT full_name FROM users WHERE id = ?').get(id) as { full_name: string } | undefined;
  return r?.full_name || `utente #${id}`;
}

function logReassign(clientId: number, fromId: number, toId: number, byUserId: number, now: string): void {
  sqlite
    .prepare(
      "INSERT INTO timeline_events (client_id, event_date, event_type, title, description, created_by_user_id, created_at) VALUES (?, ?, 'NOTA', ?, ?, ?, ?)"
    )
    .run(clientId, localDayOf(now), 'Cambio assegnatario', `Da ${userName(fromId)} a ${userName(toId)}`, byUserId, now);
}

/**
 * Le pratiche di un agente collegate al mandato di un altro passano al suo mandato attivo equivalente (stessa agenzia,
 * o stesso fornitore per un mandato diretto); se non ne ha uno restano senza mandato, da collegare a mano.
 */
function followMandates(agentId: number, clientId: number | null = null): void {
  sqlite
    .prepare(
      `UPDATE contracts SET mandate_id = (
         SELECT n.id FROM agent_mandates o JOIN agent_mandates n ON n.kind = o.kind AND n.status = 'ATTIVO'
           AND (CASE o.kind WHEN 'DIRETTO' THEN n.supplier_id = o.supplier_id ELSE n.agency_id = o.agency_id END)
         WHERE o.id = contracts.mandate_id AND n.user_id = ? ORDER BY n.id LIMIT 1)
       WHERE assigned_agent_id = ? AND (? IS NULL OR client_id = ?)
         AND mandate_id IN (SELECT id FROM agent_mandates WHERE user_id <> ?)`
    )
    .run(agentId, agentId, clientId, clientId, agentId);
}

/** Come `reassignClient`, per chi ha già aperto una transazione. */
export function moveClient(clientId: number, toUserId: number, byUserId: number): { changed: boolean; contracts: number } {
  const cur = sqlite.prepare('SELECT assigned_agent_id as a FROM clients WHERE id = ?').get(clientId) as { a: number } | undefined;
  if (!cur) return { changed: false, contracts: 0 };
  const now = new Date().toISOString();
  if (cur.a !== toUserId) {
    sqlite.prepare('UPDATE clients SET assigned_agent_id = ?, updated_at = ? WHERE id = ?').run(toUserId, now, clientId);
    logReassign(clientId, cur.a, toUserId, byUserId, now);
  }
  // Riallinea sempre le pratiche (anche eventuali disallineamenti storici)
  const k = sqlite
    .prepare('UPDATE contracts SET assigned_agent_id = ?, updated_at = ? WHERE client_id = ? AND assigned_agent_id <> ?')
    .run(toUserId, now, clientId, toUserId);
  followMandates(toUserId, clientId);
  return { changed: cur.a !== toUserId, contracts: Number(k.changes) };
}

/** Riassegna un cliente (e le sue pratiche) a un altro utente. Ritorna il numero di pratiche spostate. */
export function reassignClient(clientId: number, toUserId: number, byUserId: number): { changed: boolean; contracts: number } {
  return inTransaction(() => moveClient(clientId, toUserId, byUserId));
}

/** Un aggiornamento in corso continua con l'utente e la password di quando è partito: riscriverebbe righe e piani come prima del passaggio. */
function refuseWhileUpdating(userId: number, portalId: number): void {
  const updating = isUpdating(userId, portalId);
  if (updating === false) return;
  if (updating === null) throw new HttpError(409, `Non si riesce a sapere se il portale «${getPortal(portalId)?.name}» si sta aggiornando: il suo modulo dà un errore. Spegnilo in Impostazioni → Moduli, riavvia Wattly e riprova. Non è stato spostato niente.`);
  throw new HttpError(409, `Il portale «${getPortal(portalId)?.name}» si sta aggiornando per ${userName(userId)}: riprova quando l'aggiornamento è finito. Non è stato spostato niente.`);
}

/**
 * Trasferisce l'intero portafoglio di un utente a un altro.
 * Con `includeMandates` passano anche mandati (con codici e piani), collegamenti ai portali e dati scaricati dai
 * portali, e gli estratti conto trimestrali dei mandati: serve quando lo stesso lavoro cambia intestatario (es. i dati caricati da un utente tecnico). Un
 * collegamento allo stesso portale, o un mandato con lo stesso fornitore o la stessa agenzia, che il destinatario ha già
 * resta all'origine: le pratiche passano al suo. Nome utente e password del portale sono di chi li ha scritti e non passano:
 * il destinatario accede con i suoi, fino ad allora niente aggiornamento automatico. Non passa nemmeno il nome letto dal portale. Con un aggiornamento in corso si rifiuta.
 */
export function transferPortfolio(
  fromUserId: number,
  toUserId: number,
  byUserId: number,
  opts: { includeMandates?: boolean } = {}
): { clients: number; contracts: number; mandates: number; portalAccounts: number } {
  return inTransaction(() => {
    let mandates = 0;
    let portalAccounts = 0;
    if (opts.includeMandates) {
      for (const p of listPortals()) refuseWhileUpdating(fromUserId, p.id);
      mandates = Number(sqlite.prepare(
        `UPDATE agent_mandates SET user_id = ? WHERE user_id = ? AND (status = 'CESSATO' OR NOT EXISTS (
           SELECT 1 FROM agent_mandates n WHERE n.user_id = ? AND n.kind = agent_mandates.kind AND n.status <> 'CESSATO'
             AND n.supplier_id IS agent_mandates.supplier_id AND n.agency_id IS agent_mandates.agency_id))`
      ).run(toUserId, fromUserId, toUserId).changes);
      realignStatementOwners();
      const accounts = sqlite.prepare('SELECT id, portal_id FROM portal_accounts WHERE user_id = ?').all(fromUserId) as Array<{ id: number; portal_id: number }>;
      for (const a of accounts) {
        if (sqlite.prepare('SELECT 1 FROM portal_accounts WHERE user_id = ? AND portal_id = ?').get(toUserId, a.portal_id)) continue;
        // Chi riceve può aver scollegato l'accesso mentre si aggiornava
        refuseWhileUpdating(toUserId, a.portal_id);
        sqlite.prepare('UPDATE portal_accounts SET user_id = ?, username = \'\', portal_display_name = NULL, secret_enc = NULL, auto_sync = 0, last_error = ?, updated_at = ? WHERE id = ?')
          .run(toUserId, 'Il collegamento arriva da un altro utente, senza password: accedi con le tue credenziali da Cambia credenziali e spunta le due caselle per riavere l\'aggiornamento automatico', new Date().toISOString(), a.id);
        // Righe scaricate e piani provvigionali seguono il collegamento al portale
        sqlite.prepare('UPDATE OR IGNORE portal_contracts SET user_id = ? WHERE user_id = ? AND portal_id = ?').run(toUserId, fromUserId, a.portal_id);
        sqlite.prepare('UPDATE commission_plans SET user_id = ? WHERE user_id = ? AND portal_id = ?').run(toUserId, fromUserId, a.portal_id);
        sqlite.prepare('UPDATE portal_sync_runs SET user_id = ? WHERE user_id = ? AND portal_id = ?').run(toUserId, fromUserId, a.portal_id);
        portalAccounts++;
      }
    }
    const moved = movePortfolio(fromUserId, toUserId, byUserId);
    return { ...moved, mandates, portalAccounts };
  });
}

function movePortfolio(fromUserId: number, toUserId: number, byUserId: number): { clients: number; contracts: number } {
  {
    const now = new Date().toISOString();
    const ids = (sqlite.prepare('SELECT id FROM clients WHERE assigned_agent_id = ?').all(fromUserId) as Array<{ id: number }>).map((r) => Number(r.id));
    for (const id of ids) logReassign(id, fromUserId, toUserId, byUserId, now);
    const c = sqlite.prepare('UPDATE clients SET assigned_agent_id = ?, updated_at = ? WHERE assigned_agent_id = ?').run(toUserId, now, fromUserId);
    // Pratiche: seguono sempre il cliente
    const k = sqlite
      .prepare(
        `UPDATE contracts SET assigned_agent_id = ?, updated_at = ?
         WHERE client_id IN (SELECT id FROM clients WHERE assigned_agent_id = ?) AND assigned_agent_id <> ?`
      )
      .run(toUserId, now, toUserId, toUserId);
    followMandates(toUserId);
    return { clients: Number(c.changes), contracts: Number(k.changes) };
  }
}

/** Gli estratti conto trimestrali sono di chi ha il mandato (idempotente, a ogni passaggio e all'avvio). I compensi registrati restano di chi li ha incassati. */
export function realignStatementOwners(): number {
  return Number(sqlite
    .prepare(
      `UPDATE OR IGNORE commission_statements SET user_id = (SELECT m.user_id FROM agent_mandates m WHERE m.id = commission_statements.mandate_id)
       WHERE user_id <> (SELECT m.user_id FROM agent_mandates m WHERE m.id = commission_statements.mandate_id)`
    )
    .run().changes);
}

/** Corregge pratiche intestate a un utente diverso da quello del cliente (idempotente, all'avvio). */
export function realignContractOwners(): number {
  const r = sqlite
    .prepare(
      `UPDATE contracts SET assigned_agent_id = (SELECT cl.assigned_agent_id FROM clients cl WHERE cl.id = contracts.client_id)
       WHERE assigned_agent_id <> (SELECT cl.assigned_agent_id FROM clients cl WHERE cl.id = contracts.client_id)`
    )
    .run();
  return Number(r.changes);
}
