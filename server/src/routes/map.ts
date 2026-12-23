import { Router } from 'express';
import { sqlite } from '../db/connection.js';
import { canAccessAll, requireAuth } from '../middleware/auth.js';
import { SUPPLY_ADDRESS_COLUMNS, supplyAddressFromRow } from '../services/address.js';
import { knownPosition, locate, placeKey, placeOf } from '../services/geocoding.js';

export const mapRouter = Router();
mapRouter.use(requireAuth);

mapRouter.post('/locate', async (req, res) => {
  res.json({ position: await locate(String(req.body?.address || '').slice(0, 300)) });
});

/** Indirizzi delle forniture visibili all'utente, uno per posto. Legge solo le posizioni già conservate: non chiede nulla fuori. */
mapRouter.get('/supplies', (req, res) => {
  const user = req.user!;
  const rows = sqlite.prepare(`SELECT sp.commodity, sp.code, cl.id AS clientId, cl.display_name AS clientName, ${SUPPLY_ADDRESS_COLUMNS}
    FROM supply_points sp JOIN clients cl ON cl.id = sp.client_id ${canAccessAll(user) ? '' : 'WHERE cl.assigned_agent_id = ?'} ORDER BY cl.display_name, sp.id`)
    .all(...(canAccessAll(user) ? [] : [user.id])) as Array<Record<string, unknown>>;
  const places = new Map<string, Record<string, unknown> & { supplies: unknown[] }>();
  let withoutAddress = 0;
  for (const r of rows) {
    const address = supplyAddressFromRow(r);
    const place = placeOf(address);
    if (!place) { withoutAddress++; continue; }
    const key = placeKey(place);
    let p = places.get(key);
    if (!p) {
      const pos = knownPosition(place);
      p = { key, address, state: pos ? 'trovato' : pos === null ? 'assente' : 'da_cercare', ...pos, supplies: [] };
      places.set(key, p);
    }
    p.supplies.push({ clientId: r.clientId, clientName: r.clientName, commodity: r.commodity, code: r.code });
  }
  res.json({ places: [...places.values()], withoutAddress });
});
