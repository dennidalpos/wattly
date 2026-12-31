/** Pratiche ferme prima dell'attivazione (regola in shared/src/waiting-contracts.ts): un solo elenco per Oggi e per gli avvisi in alto. */
import { localDay } from '../../../../shared/src/local-day.js';
import { stuckDays, WAITING_STATUSES } from '../../../../shared/src/waiting-contracts.js';
import { sqlite } from '../../db/connection.js';
import { canAccessAll, type AuthUser } from '../../middleware/auth.js';
import { contractFilter, contractOrigin, listedPortalRow, portalRowFilter, portalRowOrigin, type Scope } from '../clients/data-scope.js';
import { toStatus } from '../clients/table-import.js';
import { getSettings } from '../system/settings.js';

/** Il gruppo «lavorazione» del portale comprende anche le forniture già attive o finite: lì non si aspetta più niente. */
const SETTLED = new Set<string | null>(['ATTIVO', 'SCADUTO', 'SUPERATO', 'CHIUSO']);

export interface WaitingRow {
  id: number;
  source: 'gestionale' | 'portale';
  clientId: number | null;
  cliente: string | null;
  fornitore: string | null;
  /** Luce o gas; per una riga del portale il tipo scritto lì. */
  tipo: string | null;
  podPdr: string | null;
  /** Codice dello stato di Wattly, o lo stato scritto dal portale. */
  stato: string;
  giorni: number;
  origin: string;
}

/** Dalla più vecchia. */
export function waitingContracts(user: AuthUser, scope: Scope): WaitingRow[] {
  const all = canAccessAll(user);
  const args = all ? [] : [user.id];
  // Lo storico letto da una bolletta non è una pratica dell'agente
  const contracts = sqlite
    .prepare(
      `SELECT c.id, 'gestionale' as source, c.client_id as clientId, cl.display_name as cliente, c.supplier_name as fornitore, c.commodity as tipo, sp.code as podPdr,
              c.status as stato, c.status as regola, c.status_changed_at as dal, ${contractOrigin('c')} as origin
       FROM contracts c JOIN clients cl ON cl.id = c.client_id LEFT JOIN supply_points sp ON sp.id = c.supply_point_id
       WHERE c.status IN (${WAITING_STATUSES.map((s) => `'${s}'`).join(', ')}) AND c.operation_type <> 'STORICO_BOLLETTA'${all ? '' : ' AND c.assigned_agent_id = ?'}${contractFilter(scope)}`
    )
    .all(...args);
  // Righe aperte solo sul portale. Con una pratica collegata, di chiunque sia, vale quella; lo stesso con una da controllare, che quasi
  // certamente è la stessa, salvo un KO: lì la riga può essere il nuovo invio. Senza pratica nessuna riga è doppia: non serve `heldRows`
  const portalRows = sqlite
    .prepare(
      `SELECT pc.id, 'portale' as source, NULL as clientId, pc.ragione_sociale as cliente, pc.gestore as fornitore, pc.tipologia as tipo, pc.pod_pdr as podPdr,
              pc.stato, 'IN_LAVORAZIONE' as regola, COALESCE(pc.status_changed_at, pc.data_contratto, pc.first_seen_at) as dal, ${portalRowOrigin('pc')} as origin
       FROM portal_contracts pc
       WHERE portal_group(pc.stato) = 'lavorazione' AND NOT portal_is_pay(pc.tipologia) AND pc.contract_id IS NULL
         AND NOT EXISTS (SELECT 1 FROM contracts k WHERE k.id = pc.check_contract_id AND k.status <> 'KO')
         AND ${listedPortalRow('pc')}${all ? '' : ' AND pc.user_id = ?'}${portalRowFilter(scope)}`
    )
    .all(...args)
    .filter((r) => !SETTLED.has(toStatus(String(r.stato))));
  const settings = getSettings();
  const today = localDay();
  return ([...contracts, ...portalRows] as unknown as Array<Omit<WaitingRow, 'giorni'> & { regola: string; dal: string | null }>)
    .flatMap(({ regola, dal, ...row }) => {
      const giorni = stuckDays(regola, dal, settings, today);
      return giorni === null ? [] : [{ ...row, giorni }];
    })
    .sort((a, b) => b.giorni - a.giorni || (a.cliente ?? '').localeCompare(b.cliente ?? '', 'it') || a.id - b.id);
}
