// Connettore di un portale: quello del modulo acceso che legge portali del suo tipo (`portals.adapter`).
import { activeModules, connectorOf } from '../../plugins/index.js';
import type { PortalConnector, PortalSyncJob } from '../../plugins/types.js';
import { sqlite } from '../../db/connection.js';
import { getPortal, LINK_ONLY } from './portal-accounts.js';

export const connectorFor = (portalId: number): PortalConnector | undefined => connectorOf(getPortal(portalId)?.adapter ?? LINK_ONLY);

export function jobOf(userId: number, portalId: number): PortalSyncJob | undefined {
  try { return connectorFor(portalId)?.getJob(userId, portalId); } catch (e) {
    console.error('[Portali] Stato dell\'aggiornamento non leggibile:', (e as Error).message);
    return undefined;
  }
}

/** Se un aggiornamento è in corso; null quando il modulo non sa dirlo: in quel caso non si tocca ciò che l'aggiornamento scrive. */
export function isUpdating(userId: number, portalId: number): boolean | null {
  try { return connectorFor(portalId)?.getJob(userId, portalId)?.status === 'running'; } catch (e) {
    console.error('[Portali] Stato dell\'aggiornamento non leggibile:', (e as Error).message);
    return null;
  }
}

/** Il tipo di portale non è letto da nessun modulo acceso: i dati restano, non si aggiorna. */
export const MODULE_OFF = 'Il modulo che legge questo portale è spento o non funziona: i dati già letti restano, ma non si possono aggiornare. Chiedi all\'amministratore (Impostazioni → Moduli).';

/** Tipi di portale che si possono scegliere: di un modulo acceso, oppure solo collegamento. */
export const isKnownAdapter = (adapter: string): boolean => adapter === LINK_ONLY || Boolean(connectorOf(adapter));

/** Modulo che leggeva questo tipo di portale l'ultima volta che è stato acceso. */
export function moduleOfAdapter(adapter: string): string | null {
  const active = activeModules.find((m) => m.plugin.portal?.adapter === adapter);
  if (active) return active.name;
  const r = sqlite.prepare("SELECT name FROM modules WHERE json_extract(contents_json, '$.portal') = ? ORDER BY enabled DESC, enabled_at LIMIT 1").get(adapter) as { name: string } | undefined;
  return r?.name ?? null;
}
