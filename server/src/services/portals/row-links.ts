/**
 * Collega una riga letta da un portale alla sua pratica, solo se il codice è lo stesso: la regola dell'aggiornamento dal portale, senza la parte che
 * cerca per fornitura e data né quella che crea clienti e pratiche. Serve alle righe importate con un modulo.
 */
import { sqlite } from '../../db/connection.js';
import { isPayRow } from '../../../../shared/src/portal-rows.js';
import { permissionsOfRole } from '../system/permissions.js';

interface Row { contract_code: string | null; tipologia: string | null; pod_pdr: string | null }
type Commodity = 'LUCE' | 'GAS' | 'DUAL';

/** Null = domiciliazione, telefonia e altri servizi, o un tipo che non si capisce: restano senza pratica. */
function commodityOf(r: Pick<Row, 'tipologia' | 'pod_pdr'>): Commodity | null {
  const t = (r.tipologia ?? '').trim().toLowerCase();
  if (isPayRow(t)) return null;
  const power = /power|luce|elettric|\bee\b/.test(t);
  if (/\bdual\b/.test(t) || (power && t.includes('gas'))) return 'DUAL';
  if (power) return 'LUCE';
  if (t) return t.includes('gas') ? 'GAS' : null;
  return /^IT\d{3}E/.test(r.pod_pdr ?? '') ? 'LUCE' : /^\d{14}$/.test(r.pod_pdr ?? '') ? 'GAS' : null;
}

/**
 * Funzione che collega la riga `id`, se si può; vale per le righe di un'importazione. Una pratica di un cliente affidato a un altro resta fuori, a meno che
 * `userId` veda i clienti di tutti.
 */
export function linkerByCode(): (id: number, portalId: number, userId: number, row: Row) => boolean {
  // Quasi nessuna riga ha qui la sua pratica: cercarle tutte nella tabella, che non ha un indice sul codice, durerebbe minuti
  const codes = new Set((sqlite.prepare("SELECT DISTINCT crm_contract_code as code FROM contracts WHERE crm_contract_code <> ''").all() as Array<{ code: string }>).map((c) => c.code));
  const find = sqlite.prepare(`SELECT k.id, k.client_id as clientId, k.commodity FROM contracts k JOIN clients cl ON cl.id = k.client_id LEFT JOIN supply_points sp ON sp.id = k.supply_point_id
    WHERE k.crm_contract_code = ? AND k.commodity IN (?, 'DUAL') AND (? OR cl.assigned_agent_id = ?)
      AND NOT EXISTS (SELECT 1 FROM portal_contracts o WHERE o.contract_id = k.id AND o.portal_id <> ?)
      AND (k.mandate_id IS NULL OR EXISTS (SELECT 1 FROM agent_mandates m JOIN agencies a ON a.id = m.agency_id WHERE m.id = k.mandate_id AND a.portal_id = ?))
    ORDER BY CASE WHEN UPPER(sp.code) = ? THEN 0 ELSE 1 END, k.id`);
  const rowsOf = sqlite.prepare('SELECT tipologia, pod_pdr FROM portal_contracts WHERE portal_id = ? AND user_id = ? AND contract_id = ?');
  const save = sqlite.prepare('UPDATE portal_contracts SET contract_id = ?, client_id = ? WHERE id = ?');
  const roleOf = sqlite.prepare('SELECT role_id as roleId FROM users WHERE id = ?');

  return (id, portalId, userId, row) => {
    const commodity = commodityOf(row);
    if (!row.contract_code || !commodity || !codes.has(row.contract_code)) return false;
    const everyone = permissionsOfRole((roleOf.get(userId) as { roleId: number | null } | undefined)?.roleId).includes('clients.all') ? 1 : 0;
    const found = find.all(row.contract_code, commodity, everyone, userId, portalId, portalId, (row.pod_pdr ?? '').toUpperCase()) as unknown as Array<{ id: number; clientId: number; commodity: string }>;
    // Una pratica è di una riga sola; una luce e gas può averne una per la luce e una per il gas
    const free = found.find((k) => !(rowsOf.all(portalId, userId, k.id) as unknown as Row[])
      .some((o) => k.commodity !== 'DUAL' || commodity === 'DUAL' || ['DUAL', commodity].includes(commodityOf(o) ?? '')));
    if (!free) return false;
    save.run(free.id, free.clientId, id);
    return true;
  };
}
