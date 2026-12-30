import { sqlite } from '../../db/connection.js';
import type { PortalConnector } from '../../plugins/types.js';
import { getMandate } from '../suppliers/mandates.js';
import { documentOrigin, portalAgencyName, portalMandate } from '../clients/data-scope.js';

interface PortalPlanRow {
  id: number;
  gestore: string;
  profilo: string | null;
  tipologia: string | null;
  offerta: string | null;
  livello: string | null;
  importo: number | null;
  importoText: string | null;
  hasPdf: number;
  syncedAt: string;
  /** Affiliazione del portale (o `p:<id>` senza agenzia) */
  origin: string;
  /** Nome dell'agenzia del portale (o del portale, senza agenzia) */
  agency: string;
  /** Mandato dell'agente verso quell'agenzia, con il suo codice */
  mandateId: number | null;
  mandateCode: string | null;
}

/**
 * Piani scaricati dal portale, senza le voci che il connettore dice di non mostrare: restano nel database con il loro PDF.
 * Il connettore del portale valuta insieme tutte le voci di un gestore; se dà un errore si mostrano tutte. Senza connettore il portale è nascosto, e con lui i piani.
 */
export function portalPlansOf(userId: number, connectorOf: (adapter: string) => Pick<PortalConnector, 'hiddenPlans'> | undefined): PortalPlanRow[] {
  const rows = sqlite
    .prepare(
      `SELECT id, portal_id as portalId, (SELECT adapter FROM portals p WHERE p.id = portal_id) as adapter, gestore, profilo, tipologia, offerta, livello, importo, importo_text as importoText, pdf_path IS NOT NULL as hasPdf, synced_at as syncedAt, ${documentOrigin('commission_plans')} as origin, ${portalMandate('commission_plans')} as mandateId, ${portalAgencyName('commission_plans')} as agency
       FROM commission_plans WHERE user_id = ? ORDER BY gestore, profilo, tipologia, offerta`
    )
    .all(userId) as unknown as Array<Omit<PortalPlanRow, 'mandateCode'> & { portalId: number; adapter: string }>;
  const groups = new Map<string, typeof rows>();
  for (const r of rows) {
    const key = `${r.portalId}:${r.gestore}`;
    const group = groups.get(key);
    if (group) group.push(r);
    else groups.set(key, [r]);
  }
  const hidden = new Set<number>();
  for (const group of groups.values()) {
    const connector = connectorOf(group[0].adapter);
    if (!connector) { for (const r of group) hidden.add(r.id); continue; }
    if (!connector.hiddenPlans) continue;
    try {
      const flags = connector.hiddenPlans(group.map(({ tipologia, offerta }) => ({ tipologia, offerta })));
      group.forEach((r, i) => { if (flags[i] === true) hidden.add(r.id); });
    } catch (e) {
      console.error('[Portali] Voci da nascondere non valutate:', (e as Error).message);
    }
  }
  const codes = new Map([...new Set(rows.map((r) => r.mandateId))].map((id) => [id, id === null ? null : getMandate(id)?.agentCode ?? null]));
  return rows.filter((r) => !hidden.has(r.id)).map(({ portalId: _portalId, adapter: _adapter, ...r }) => ({ ...r, mandateCode: codes.get(r.mandateId) ?? null }));
}
