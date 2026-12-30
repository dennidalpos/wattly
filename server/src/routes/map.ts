import { Router } from 'express';
import { sqlite } from '../db/connection.js';
import { canAccessAll, HttpError, requireAuth, type AuthUser } from '../middleware/auth.js';
import { viewerOf } from '../services/clients/data-scope.js';
import { formatAddress, inheritedAddressFrom, SUPPLY_ADDRESS_COLUMNS, supplyPartsFromRow, type AddressParts } from '../services/clients/address.js';
import { runningJob, work } from '../services/system/jobs.js';
import { assertMapsOn, knownPosition, locate, needsQuickUpdate, placeByHand, placeKey, placeOf, suggest } from '../services/clients/geocoding.js';

export const mapRouter = Router();
mapRouter.use(requireAuth);

type Row = Record<string, unknown>;
const text = (v: unknown, max = 300) => String(v ?? '').trim().slice(0, max);

/** Forniture dei clienti visibili all'utente, con il loro indirizzo effettivo. */
function supplies(user: AuthUser): Array<{ row: Row; parts: AddressParts; address: string }> {
  const rows = sqlite.prepare(`SELECT sp.commodity, sp.code, cl.id AS clientId, cl.display_name AS clientName, cl.client_type AS clientType, ${SUPPLY_ADDRESS_COLUMNS}
    FROM supply_points sp JOIN clients cl ON cl.id = sp.client_id ${canAccessAll(user) ? '' : 'WHERE cl.assigned_agent_id = ?'} ORDER BY cl.display_name, sp.id`)
    .all(...(canAccessAll(user) ? [] : [user.id])) as Row[];
  return rows.map((row) => { const parts = supplyPartsFromRow(row); return { row, parts, address: formatAddress(parts) }; });
}

type Kind = 'privati' | 'aziende' | 'misti';
const kindOf = (clientTypes: unknown[]): Kind | null => {
  const priv = clientTypes.includes('PRIVATE'), other = clientTypes.some((t) => t !== 'PRIVATE');
  return priv && other ? 'misti' : priv ? 'privati' : other ? 'aziende' : null;
};

/** Il punto si può spostare solo se lì c'è una fornitura che l'utente può vedere. */
function kindAt(user: AuthUser, address: string): Kind | null {
  const place = placeOf(address);
  if (!place) return null;
  const key = placeKey(place);
  return kindOf(supplies(user).filter((s) => { const p = placeOf(s.address); return p && placeKey(p) === key; }).map((s) => s.row.clientType));
}

mapRouter.post('/locate', async (req, res) => {
  const address = text(req.body?.address);
  const position = await locate(address, { refresh: req.body?.refresh === true });
  // Nell'aggiornamento di tutti gli indirizzi il tipo è già noto alla pagina
  const kind = req.body?.refresh === true ? null : kindAt(req.user!, address);
  res.json({ position, kind });
});

/** Punto messo a mano dall'utente, oppure (senza coordinate) di nuovo quello del servizio. */
mapRouter.put('/position', async (req, res) => {
  const address = text(req.body?.address);
  if (!kindAt(req.user!, address)) throw new HttpError(404, 'Nessuna fornitura a questo indirizzo');
  const { lat, lon } = req.body ?? {};
  if (lat == null && lon == null) { res.json({ position: await locate(address, { dropManual: true }) }); return; }
  if (typeof lat !== 'number' || typeof lon !== 'number') throw new HttpError(400, 'Punto non valido');
  res.json({ position: placeByHand(address, lat, lon) });
});

/** Proposte da OpenStreetMap: solo quando l'utente preme Cerca. */
mapRouter.post('/suggest', async (req, res) => {
  const b = req.body ?? {};
  res.json({ suggestions: await suggest({ via: text(b.via, 120), civico: text(b.civico, 20), cap: text(b.cap, 5), comune: text(b.comune, 80), provincia: text(b.provincia, 2) }) });
});

/** Indirizzi già scritti nelle schede visibili all'utente (residenze, sedi, forniture): si propongono mentre si scrive. */
mapRouter.get('/saved', (req, res) => {
  const user = req.user!;
  const words = text(req.query.q, 120).toUpperCase().split(/\s+/).filter(Boolean);
  if (words.join('').length < 3) { res.json({ suggestions: [] }); return; }
  const homes = (sqlite.prepare(`SELECT residenza_via AS via, residenza_civ AS civico, residenza_cap AS cap, residenza_comune AS comune, residenza_prov AS provincia
    FROM clients ${canAccessAll(user) ? '' : 'WHERE assigned_agent_id = ?'}`).all(...(canAccessAll(user) ? [] : [user.id])) as unknown as AddressParts[]);
  const found = new Map<string, Record<string, unknown>>();
  for (const a of [...supplies(user).map((s) => s.parts), ...homes]) {
    if (!a.via?.trim() || !a.comune?.trim()) continue;
    const address = formatAddress({ ...a, scalaInterno: null }).toUpperCase();
    if (!words.every((w) => address.includes(w))) continue;
    const place = placeOf(address);
    if (!place || found.has(placeKey(place))) continue;
    found.set(placeKey(place), {
      via: a.via.trim().toUpperCase(), civico: a.civico?.trim() ?? '', cap: a.cap?.trim() ?? '', comune: a.comune.trim().toUpperCase(), provincia: a.provincia?.trim().toUpperCase() ?? '',
      precision: knownPosition(place)?.precision ?? null
    });
    if (found.size === 8) break;
  }
  res.json({ suggestions: [...found.values()] });
});

/** Indirizzi delle forniture visibili all'utente, uno per posto. Legge solo le posizioni già conservate: non chiede nulla fuori. */
function placesFor(user: AuthUser) {
  const places = new Map<string, Row & { supplies: unknown[] }>();
  let withoutAddress = 0;
  for (const { row: r, address } of supplies(user)) {
    const place = placeOf(address);
    if (!place) { withoutAddress++; continue; }
    const key = placeKey(place);
    let p = places.get(key);
    if (!p) {
      const pos = knownPosition(place);
      p = { key, address, state: pos ? 'trovato' : pos === null ? 'assente' : 'da_cercare', quick: needsQuickUpdate(place), ...pos, supplies: [] };
      places.set(key, p);
    }
    p.supplies.push({ clientId: r.clientId, clientName: r.clientName, clientType: r.clientType, commodity: r.commodity, code: r.code, inherited: inheritedAddressFrom(r, r.clientType) });
  }
  return { places: [...places.values()], withoutAddress };
}
mapRouter.get('/supplies', (req, res) => { res.json(placesFor(viewerOf(req))); });

/** Quanti indirizzi di fila senza risposta prima di fermarsi: uno solo può essere un momento di rete assente. */
const MAX_FAILURES = 3;

/** Cerca le posizioni che mancano (`quick`) o le ricontrolla tutte, una al secondo, anche dopo aver chiuso la pagina. Una ricerca per utente. */
mapRouter.post('/update', async (req, res) => {
  const mode = req.body?.mode;
  if (mode !== 'quick' && mode !== 'full') throw new HttpError(400, 'Dati inviati non validi');
  if (runningJob(req.user!.id, 'map-update')) throw new HttpError(409, 'La ricerca degli indirizzi è già in corso');
  assertMapsOn();
  // Il punto messo a mano non si ricontrolla
  const todo = placesFor(viewerOf(req)).places.filter((p) => (mode === 'quick' ? p.quick : p.source !== 'manuale')).map((p) => String(p.address));
  await work(req, res, { kind: 'map-update', stoppable: true, summary: (r: Record<string, number>) => r }, async (c) => {
    let found = 0, absent = 0, failed = 0, inARow = 0;
    for (const [i, address] of todo.entries()) {
      c.progress(i, todo.length);
      if (c.signal.aborted) throw new HttpError(409, 'Ricerca fermata');
      try {
        if (await locate(address, { refresh: true })) found++; else absent++;
        inARow = 0;
      } catch (e) {
        failed++;
        if (++inARow >= MAX_FAILURES || !(e instanceof HttpError) || e.status !== 502) throw e;
      }
    }
    c.progress(todo.length, todo.length);
    return { found, absent, failed };
  });
});
