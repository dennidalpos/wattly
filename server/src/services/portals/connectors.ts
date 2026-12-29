// Connettore di un portale: quello del modulo acceso che legge portali del suo tipo (`portals.adapter`).
import { connectorOf } from '../../plugins/index.js';
import type { PortalConnector, PortalSyncJob } from '../../plugins/types.js';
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

/** Portale di un modulo che non dice il suo indirizzo: finché non si scrive non c'è un sito a cui mandare la password. */
export const ADDRESS_MISSING = 'L\'indirizzo di questo portale è ancora da inserire: lo scrive l\'amministratore in Impostazioni → Moduli, nella scheda del modulo.';
