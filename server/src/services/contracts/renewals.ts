/** Pratiche già rinnovate (regola in shared/src/renewals.ts): un solo elenco per Oggi, menu, Scadenze, Da completare e avvisi email. */
import { renewedContracts } from '../../../../shared/src/renewals.js';
import { sqlite } from '../../db/connection.js';

type Row = Record<string, any>;

/** Condizione SQL sulla pratica `c`; il parametro è `JSON.stringify(renewedIds())`. */
export const NOT_RENEWED = 'c.id NOT IN (SELECT value FROM json_each(?))';

/**
 * Senza filtri di agente, portale o mandato: il rinnovo conta anche se la pratica nuova è di un altro.
 * Con una sola pratica non c'è niente da sostituire.
 */
export function renewedIds(): number[] {
  const many = 'client_id IN (SELECT client_id FROM contracts GROUP BY client_id HAVING COUNT(*) > 1)';
  const byClient = (sql: string) => {
    const map = new Map<number, Row[]>();
    for (const r of sqlite.prepare(sql).all() as Row[]) {
      const list = map.get(r.clientId);
      if (list) list.push(r); else map.set(r.clientId, [r]);
    }
    return map;
  };
  const contracts = byClient(`SELECT id, client_id as clientId, supply_point_id as supplyPointId, commodity, status, sign_date as signDate,
    source_section as sourceSection, operation_type as operationType, created_at as createdAt FROM contracts WHERE ${many}`);
  const points = byClient(`SELECT client_id as clientId, commodity FROM supply_points WHERE ${many}`);
  return [...contracts].flatMap(([clientId, list]) => renewedContracts(list, points.get(clientId) ?? []));
}
