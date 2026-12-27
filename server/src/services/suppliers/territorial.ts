// Vendibilità territoriale per fornitore: regole fornite dai moduli accesi (nessuna senza moduli).
import { checkZones, type TerritorialCheckParams, type TerritorialCheckResult } from '../../plugins/index.js';

export const checkTerritorialSellability = (params: TerritorialCheckParams): TerritorialCheckResult => checkZones(params);
