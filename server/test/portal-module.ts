import { activeModules } from '../src/plugins/index.js';
import type { PortalConnector } from '../src/plugins/types.js';

/** Accende per la prova un modulo che legge i portali di questo tipo: senza, un portale è nascosto con tutto ciò che è suo. */
export function readPortals(adapter: string, connector: Partial<PortalConnector> = {}): void {
  const portal: PortalConnector = { adapter, testLogin: async () => ({ ok: true, code: 'OK' }), startSync: () => { throw new Error('non usato'); }, getJob: () => undefined, ...connector };
  activeModules.push({ id: `prova-${adapter}`, name: `Modulo ${adapter}`, version: '1.0.0', plugin: { portal } });
}
