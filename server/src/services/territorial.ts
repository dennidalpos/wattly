// Vendibilità territoriale per fornitore: regole fornite dai moduli privati dell'installazione (nessuna senza moduli).
import { plugin, type TerritorialCheckParams, type TerritorialCheckResult } from '../plugins/index.js';

export function checkTerritorialSellability(params: TerritorialCheckParams): TerritorialCheckResult {
  return plugin.territorial?.check(params) ?? { status: 'NOT_APPLICABLE', blockers: [], warnings: [], info: [], matches: [] };
}

export function getTerritorialStats(): { counts: Record<string, number>; total: number; lastUpdatedAt: string | null } {
  return plugin.territorial?.stats() ?? { counts: {}, total: 0, lastUpdatedAt: null };
}
