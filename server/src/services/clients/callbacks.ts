/** Contatti con il loro esito e richiami. Un richiamo è del cliente: lo vede chi vede il cliente, e passa con lui a un altro agente. */
import { CONTACT_EVENT, isContactOutcome } from '../../../../shared/src/callbacks.js';
import { localDay, localDayOf } from '../../../../shared/src/local-day.js';
import { parseDateFlexible } from '../../../../shared/src/validators.js';
import { inTransaction, sqlite } from '../../db/connection.js';
import { styled } from '../../db/text-case.js';
import { assertContractOfClient, HttpError } from '../../middleware/auth.js';

type Row = Record<string, any>;

/** Pratica `c` rimandata da un richiamo (`isPutOff` in shared/src/callbacks.ts); i due parametri sono oggi. */
export const PUT_OFF = '(c.expiry_date > ? AND EXISTS (SELECT 1 FROM callbacks r WHERE r.client_id = c.client_id AND r.done_at IS NULL AND r.due_date > ?))';

/** Id dell'ultimo contatto del cliente `clientId` (un'espressione SQL): si usa in una JOIN, così l'elenco resta una sola lettura. */
export const lastContactId = (clientId: string) =>
  `(SELECT e.id FROM timeline_events e WHERE e.client_id = ${clientId} AND e.event_type = '${CONTACT_EVENT}' ORDER BY e.event_date DESC, e.id DESC LIMIT 1)`;

/** Richiami di un cliente, il più recente in alto. */
export const clientCallbacks = (clientId: number): Row[] =>
  sqlite.prepare('SELECT id, contract_id as contractId, event_id as eventId, due_date as dueDate, created_at as createdAt, done_at as doneAt FROM callbacks WHERE client_id = ? ORDER BY id DESC').all(clientId) as Row[];

/** Richiami di oggi e arretrati; `agentId` null = di tutti. */
export function dueCallbacks(agentId: number | null, contactColumns: string): Row[] {
  return sqlite
    .prepare(
      `SELECT r.id, r.client_id as clientId, cl.display_name as cliente, ${contactColumns}, r.due_date as dueDate, r.contract_id as contractId,
              k.commodity, k.supplier_name as fornitore, sp.code as podPdr, lc.outcome, lc.description as note
       FROM callbacks r JOIN clients cl ON cl.id = r.client_id
       LEFT JOIN contracts k ON k.id = r.contract_id LEFT JOIN supply_points sp ON sp.id = k.supply_point_id
       LEFT JOIN timeline_events lc ON lc.id = ${lastContactId('r.client_id')}
       WHERE r.done_at IS NULL AND r.due_date <= ? AND (? IS NULL OR cl.assigned_agent_id = ?)
       ORDER BY r.due_date, r.id`
    )
    .all(localDay(), agentId, agentId) as Row[];
}

function callbackDay(v: unknown): string | null {
  if (v === undefined || v === null || v === '') return null;
  const day = parseDateFlexible(String(v))?.iso;
  if (!day) throw new HttpError(400, `Data non valida: ${String(v)}`, { field: 'callbackDate' });
  if (day < localDay()) throw new HttpError(400, 'La data del richiamo non può essere nel passato', { field: 'callbackDate' });
  return day;
}

/** Segna come fatto un richiamo del cliente; se lo era già non cambia nulla. */
export function finishCallback(clientId: number, callbackId: number, userId: number): void {
  const done = sqlite.prepare('UPDATE callbacks SET done_at = ?, done_by = ? WHERE id = ? AND client_id = ? AND done_at IS NULL').run(new Date().toISOString(), userId, callbackId, clientId);
  if (!done.changes && !sqlite.prepare('SELECT 1 FROM callbacks WHERE id = ? AND client_id = ?').get(callbackId, clientId)) throw new HttpError(404, 'Richiamo non trovato');
}

/**
 * Registra un contatto. Il richiamo aperto si chiude se `finishCallbackId` è il suo, o se se ne pianifica uno nuovo:
 * un cliente ne ha al massimo uno (indice `idx_callbacks_open`). Altrimenti resta.
 */
export function recordContact(clientId: number, userId: number, b: Row): { eventId: number; callbackId: number | null } {
  const rawTitle = String(b.title ?? '').trim();
  if (!rawTitle) throw new HttpError(400, 'Titolo evento obbligatorio', { field: 'title' });
  const title = styled('TESTO', rawTitle);
  const rawDesc = String(b.description ?? '').trim();
  const description = rawDesc ? styled('TESTO', rawDesc) : null;
  const outcome = b.outcome || null;
  if (outcome && !isContactOutcome(outcome)) throw new HttpError(400, 'Esito del contatto non valido', { field: 'outcome' });
  const contractId = assertContractOfClient(b.contractId, clientId);
  const day = callbackDay(b.callbackDate);
  const now = new Date().toISOString();
  return inTransaction(() => {
    const eventId = Number(sqlite
      .prepare(`INSERT INTO timeline_events (client_id, contract_id, supply_point_id, event_date, event_type, title, description, outcome, created_by_user_id, created_at)
        VALUES (?, ?, (SELECT supply_point_id FROM contracts WHERE id = ?), ?, ?, ?, ?, ?, ?, ?)`)
      .run(clientId, contractId, contractId, localDayOf(now), CONTACT_EVENT, title, description, outcome, userId, now).lastInsertRowid);
    if (b.finishCallbackId) finishCallback(clientId, Number(b.finishCallbackId), userId);
    if (!day) return { eventId, callbackId: null };
    sqlite.prepare('UPDATE callbacks SET done_at = ?, done_by = ? WHERE client_id = ? AND done_at IS NULL').run(now, userId, clientId);
    const callbackId = Number(sqlite
      .prepare('INSERT INTO callbacks (client_id, contract_id, event_id, due_date, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run(clientId, contractId, eventId, day, userId, now).lastInsertRowid);
    return { eventId, callbackId };
  });
}
