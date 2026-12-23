/**
 * Posizione degli indirizzi con OpenStreetMap (Nominatim). Parte solo quando l'utente apre la mappa di un indirizzo o
 * conferma la ricerca di tutti. Escono soltanto via, civico, CAP, comune e provincia: mai nomi, codici o interni.
 * Regole del servizio: una richiesta al secondo, risposte conservate (tabella address_positions), nome del programma dichiarato.
 */
import { sqlite } from '../db/connection.js';
import { HttpError } from '../middleware/auth.js';
import { getSettings } from './settings.js';

const GEOCODER = process.env.WATTLY_GEOCODER_URL || 'https://nominatim.openstreetmap.org/search';
const PAUSE_MS = process.env.WATTLY_GEOCODER_URL ? 0 : 1100;
/** Un indirizzo non trovato si può cercare di nuovo dopo un mese. */
const RETRY_MS = 30 * 86400000;

export interface Position { lat: number; lon: number; approx: boolean }
interface Place { street: string; postalcode: string; city: string; prov: string }

/** Da "Via Roma 1 (scala B), 46100 Mantova (MN)" alle sole parti da cercare; null se manca il comune. */
export function placeOf(address: string): Place | null {
  const s = String(address || '').trim().replace(/\s+/g, ' ');
  const cut = s.lastIndexOf(', ');
  const last = cut < 0 ? s : s.slice(cut + 2);
  const m = /^(\d{5})?\s*(.*?)\s*(?:\(([A-Za-z]{2})\))?$/.exec(last)!;
  // Senza virgola è un comune solo se ha il CAP o la provincia: altrimenti è una via
  if (!m[2] || (cut < 0 && !m[1] && !m[3])) return null;
  const street = (cut < 0 ? '' : s.slice(0, cut)).replace(/\s*\(.*$/, '').replace(/\s*,?\s*\b(?:c\/o|presso)\s.*$/i, '').replace(/(\d\S*)\s*,?\s*\b(?:int|interno|scala|citofono)\b.*$/i, '$1').trim();
  return { street, postalcode: m[1] || '', city: m[2], prov: (m[3] || '').toUpperCase() };
}

export const placeKey = (p: Place): string => [p.street, p.city, p.prov].join('|').toUpperCase().replace(/[^A-Z0-9À-Ú|]+/g, ' ').trim();

/** Posizione già cercata: undefined = mai cercata (o da riprovare), null = non trovata. */
export function knownPosition(p: Place): Position | null | undefined {
  const r = sqlite.prepare('SELECT lat, lon, approx, updated_at FROM address_positions WHERE address_key = ?').get(placeKey(p)) as { lat: number | null; lon: number | null; approx: number; updated_at: string } | undefined;
  if (!r) return undefined;
  if (r.lat == null || r.lon == null) return Date.now() - Date.parse(r.updated_at) > RETRY_MS ? undefined : null;
  return { lat: r.lat, lon: r.lon, approx: Boolean(r.approx) };
}

let queue: Promise<unknown> = Promise.resolve();
/** Una richiesta alla volta per tutto il server, distanziate come chiede il servizio. */
function ask(params: Record<string, string>, prov: string): Promise<{ lat: number; lon: number } | null> {
  const run = queue.then(async () => {
    const url = `${GEOCODER}?${new URLSearchParams({ format: 'jsonv2', limit: '5', addressdetails: '1', countrycodes: 'it', ...params })}`;
    try {
      const res = await fetch(url, { headers: { 'User-Agent': 'Wattly', 'Accept-Language': 'it' }, signal: AbortSignal.timeout(15_000), redirect: 'error' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const hits = (await res.json()) as Array<{ lat: string; lon: string; address?: Record<string, string> }>;
      // Comuni con lo stesso nome: vale quello della provincia scritta nell'indirizzo
      const provOf = (h: (typeof hits)[number]) => h.address?.['ISO3166-2-lvl6'];
      const hit = hits.find((h) => !prov || !provOf(h) || provOf(h) === `IT-${prov}`);
      const lat = Number(hit?.lat), lon = Number(hit?.lon);
      return hit && Number.isFinite(lat) && Number.isFinite(lon) ? { lat, lon } : null;
    } catch (e) {
      console.error('[Mappa] ricerca non riuscita:', (e as Error).message);
      throw new HttpError(502, 'OpenStreetMap non risponde: controlla la connessione e riprova tra poco');
    }
  });
  queue = run.catch(() => null).then(() => new Promise((r) => setTimeout(r, PAUSE_MS)));
  return run;
}

/** Posizione di un indirizzo: prima quella conservata, poi la via, infine il solo comune (segnata come approssimata). */
export async function locate(address: string): Promise<Position | null> {
  if (!getSettings().mapsEnabled) throw new HttpError(403, 'La mappa è spenta in Impostazioni → Organizzazione');
  const p = placeOf(address);
  if (!p) throw new HttpError(400, 'Indirizzo senza comune: completalo per vederlo sulla mappa');
  const known = knownPosition(p);
  if (known !== undefined) return known;
  let hit = p.street ? await ask({ street: p.street, city: p.city, ...(p.postalcode ? { postalcode: p.postalcode } : {}) }, p.prov) : null;
  const approx = !hit;
  hit ||= await ask({ city: p.city }, p.prov);
  sqlite.prepare(`INSERT INTO address_positions (address_key, lat, lon, approx, updated_at) VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(address_key) DO UPDATE SET lat = excluded.lat, lon = excluded.lon, approx = excluded.approx, updated_at = excluded.updated_at`)
    .run(placeKey(p), hit?.lat ?? null, hit?.lon ?? null, approx ? 1 : 0, new Date().toISOString());
  return hit ? { ...hit, approx } : null;
}
