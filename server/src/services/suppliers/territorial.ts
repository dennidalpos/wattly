// Vendibilità territoriale per fornitore: regole fornite dai moduli privati dell'installazione (nessuna senza moduli).
import { plugin, type TerritorialCheckParams, type TerritorialCheckResult } from '../../plugins/index.js';

export function checkTerritorialSellability(params: TerritorialCheckParams): TerritorialCheckResult {
  return plugin.territorial?.check(params) ?? { status: 'NOT_APPLICABLE', blockers: [], warnings: [], info: [], matches: [] };
}
