/**
 * Collega le righe importate con un modulo alle loro pratiche: prima con il codice, come l'aggiornamento dal portale; poi, per quelle che erano già
 * collegate dove il file è stato esportato, con la stessa fornitura e lo stesso giorno. Non crea mai clienti né pratiche.
 */
import { sqlite } from '../../db/connection.js';
import { isPayRow } from '../../../../shared/src/portal-rows.js';
import { parseDateFlexible } from '../../../../shared/src/validators.js';
import { permissionsOfRole } from '../system/permissions.js';

interface Row { contract_code: string | null; tipologia: string | null; pod_pdr: string | null; data_contratto: string | null }
export interface WaitingRow { id: number; portalId: number; userId: number; row: Row }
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

/** Pratiche che un utente può collegare a una riga di quel portale: una di un cliente affidato a un altro resta fuori, a meno che veda i clienti di tutti. */
const ALLOWED = `k.commodity IN (?, 'DUAL') AND (? OR cl.assigned_agent_id = ?)
      AND NOT EXISTS (SELECT 1 FROM portal_contracts o WHERE o.contract_id = k.id AND o.portal_id <> ?)
      AND (k.mandate_id IS NULL OR EXISTS (SELECT 1 FROM agent_mandates m JOIN agencies a ON a.id = m.agency_id WHERE m.id = k.mandate_id AND a.portal_id = ?))`;
const allowed = (commodity: Commodity, userId: number, portalId: number) => {
  const user = sqlite.prepare('SELECT role_id as roleId FROM users WHERE id = ?').get(userId) as { roleId: number | null } | undefined;
  return [commodity, permissionsOfRole(user?.roleId).includes('clients.all') ? 1 : 0, userId, portalId, portalId];
};
const SAVE = 'UPDATE portal_contracts SET contract_id = ?, client_id = ? WHERE id = ?';

/** Funzione che collega la riga `id` alla pratica con lo stesso codice, se si può; vale per le righe di un'importazione. */
export function linkerByCode(): (id: number, portalId: number, userId: number, row: Row) => boolean {
  // Quasi nessuna riga ha qui la sua pratica: cercarle tutte nella tabella, che non ha un indice sul codice, durerebbe minuti
  const codes = new Set((sqlite.prepare("SELECT DISTINCT crm_contract_code as code FROM contracts WHERE crm_contract_code <> ''").all() as Array<{ code: string }>).map((c) => c.code));
  const find = sqlite.prepare(`SELECT k.id, k.client_id as clientId, k.commodity FROM contracts k JOIN clients cl ON cl.id = k.client_id LEFT JOIN supply_points sp ON sp.id = k.supply_point_id
    WHERE k.crm_contract_code = ? AND ${ALLOWED}
    ORDER BY CASE WHEN UPPER(sp.code) = ? THEN 0 ELSE 1 END, k.id`);
  const rowsOf = sqlite.prepare('SELECT tipologia, pod_pdr FROM portal_contracts WHERE portal_id = ? AND user_id = ? AND contract_id = ?');
  const save = sqlite.prepare(SAVE);

  return (id, portalId, userId, row) => {
    const commodity = commodityOf(row);
    if (!row.contract_code || !commodity || !codes.has(row.contract_code)) return false;
    const found = find.all(row.contract_code, ...allowed(commodity, userId, portalId), (row.pod_pdr ?? '').toUpperCase()) as unknown as Array<{ id: number; clientId: number; commodity: string }>;
    // Una pratica è di una riga sola; una luce e gas può averne una per la luce e una per il gas
    const free = found.find((k) => !(rowsOf.all(portalId, userId, k.id) as unknown as Row[])
      .some((o) => k.commodity !== 'DUAL' || commodity === 'DUAL' || ['DUAL', commodity].includes(commodityOf(o) ?? '')));
    if (!free) return false;
    save.run(free.id, free.clientId, id);
    return true;
  };
}

const compact = (s: string | null) => (s ?? '').replace(/\s+/g, '').toUpperCase();
const dayOf = (s: string | null) => parseDateFlexible(s?.trim().slice(0, 10))?.iso;

/**
 * Collega le righe che il codice non basta a riconoscere: stesso POD o PDR, e data del contratto uguale al giorno di caricamento della pratica o, se nessuna
 * ha quello, al giorno della firma. Solo quando la pratica possibile è una, è libera e nessun'altra riga la chiede: con quella sbagliata cambierebbero
 * le provvigioni. Restituisce quante ne ha collegate.
 */
export function linkBySupplyAndDay(rows: WaitingRow[]): number {
  interface Found { id: number; clientId: number; code: string | null; uploaded: string | null; signed: string | null; taken: number }
  const supplies = new Map<string, number[]>();
  if (rows.length) {
    for (const { id, supply } of sqlite.prepare('SELECT k.id, sp.code AS supply FROM contracts k JOIN supply_points sp ON sp.id = k.supply_point_id').all() as Array<{ id: number; supply: string | null }>) {
      const code = compact(supply);
      if (code) supplies.set(code, [...(supplies.get(code) ?? []), id]);
    }
  }
  const find = sqlite.prepare(`SELECT k.id, k.client_id AS clientId, k.crm_contract_code AS code, k.portal_upload_date AS uploaded, k.sign_date AS signed,
      EXISTS (SELECT 1 FROM portal_contracts o WHERE o.contract_id = k.id) AS taken
    FROM contracts k JOIN clients cl ON cl.id = k.client_id WHERE k.id IN (SELECT value FROM json_each(?)) AND ${ALLOWED}`);
  const wanted = new Map<number, Array<{ row: number; clientId: number }>>();
  for (const { id, portalId, userId, row } of rows) {
    const [commodity, day, ids] = [commodityOf(row), dayOf(row.data_contratto), supplies.get(compact(row.pod_pdr))];
    if (!commodity || !day || !ids) continue;
    // Due codici diversi sono due pratiche diverse
    const found = (find.all(JSON.stringify(ids), ...allowed(commodity, userId, portalId)) as unknown as Found[]).filter((k) => !row.contract_code || !k.code || k.code === row.contract_code);
    const uploaded = found.filter((k) => dayOf(k.uploaded) === day);
    const free = (uploaded.length ? uploaded : found.filter((k) => dayOf(k.signed) === day)).filter((k) => !k.taken);
    if (free.length === 1) wanted.set(free[0].id, [...(wanted.get(free[0].id) ?? []), { row: id, clientId: free[0].clientId }]);
  }
  const save = sqlite.prepare(SAVE);
  let linked = 0;
  for (const [contract, list] of wanted) {
    if (list.length > 1) continue;
    save.run(contract, list[0].clientId, list[0].row);
    linked++;
  }
  return linked;
}
