/**
 * Posizione degli indirizzi con OpenStreetMap (Nominatim). Parte solo quando l'utente apre la mappa di un indirizzo o
 * conferma la ricerca di tutti, o quando preme Cerca in una scheda. Escono soltanto via, civico, CAP, comune e provincia: mai nomi, codici o interni.
 * Regole del servizio: una richiesta al secondo, risposte conservate (tabella address_positions), nome del programma dichiarato.
 */
import { sqlite } from '../../db/connection.js';
import { HttpError } from '../../middleware/auth.js';
import { getComuniList, type ComuneIstat } from '../../../../shared/src/comuni-belfiore.js';
import { formatAddress } from './address.js';
import { getSettings } from '../system/settings.js';

const GEOCODER = process.env.WATTLY_GEOCODER_URL || 'https://nominatim.openstreetmap.org/search';
const PAUSE_MS = process.env.WATTLY_GEOCODER_URL ? 0 : 1100;
/** Un indirizzo non trovato si può cercare di nuovo dopo un mese. */
const RETRY_MS = 30 * 86400000;

/** Che cosa indica il punto; null = trovato prima che si distinguesse tra civico e via. */
export type Precision = 'civico' | 'via' | 'comune';
export type Source = 'servizio' | 'manuale';
export interface Position { lat: number; lon: number; precision: Precision | null; source: Source }
interface Place { street: string; postalcode: string; city: string; prov: string }

/** Se il comune manca, dopo l'ultima virgola c'è un civico, un interno o un nome: non è un comune e non deve uscire. */
const notTown = (city: string, prov?: string): boolean =>
  /\d|\bc\/o\b|^presso\b|\b(?:int|interno|citofono|snc)\b|^scala\s+\S{1,2}$/i.test(city) || (prov ? city.split(')').length > city.split('(').length : /[()]/.test(city));

/** Via senza parentesi, "presso" e interni. */
const withoutExtras = (street: string): string =>
  street.replace(/\s*\(.*$/, '').replace(/\s*,?\s*\b(?:c\/o|presso)\s.*$/i, '').replace(/(\d\S*)\s*,?\s*\b(?:int|interno|scala|citofono)\b.*$/i, '$1').trim();

const PLACE_WORD = /^(?:via|viale|v\.?le|vicolo|piazza|piazzale|p\.?zz?a|p\.?le|corso|c\.so|largo|strada|str|stradello|contrada|c\.da|localit[aà]'?|loc|frazione|fraz|fr|borgo|borgata|cascina|corte|quartiere|rione|lungo\w*|galleria|salita|discesa|traversa|vocabolo|zona|area|circonvallazione|s\.?[sp]\.?)(?![a-zà-ú])/i;
const HOUSE_NUMBER = /(?:^|\s)(\d+(?:\s*[/-]\s*\w{1,4}|\s*(?:bis|ter|quater|[a-z]))?)$/i;
/**
 * La via da mandare fuori: dopo una virgola o un trattino resta solo ciò che è un luogo ("LOC. MONTE") o un civico, mai un nome
 * ("VIA ROMA 5, ROSSI"). Solo per la richiesta: la chiave delle posizioni conservate continua a usare la via com'è scritta.
 */
export function publicStreet(street: string): string {
  const parts = withoutExtras(street).split(/\s*[,;]\s*|\s+[-–]\s+/).filter(Boolean);
  const places = parts.some((p) => PLACE_WORD.test(p));
  return parts.map((p, i) => (PLACE_WORD.test(p) || (!places && i === 0) ? p : HOUSE_NUMBER.exec(p)?.[1] ?? '')).filter(Boolean).join(' ');
}

/** Da "Via Roma 1 (scala B), 46100 Mantova (MN)" alle sole parti da cercare; null se manca il comune. */
export function placeOf(address: string): Place | null {
  const s = String(address || '').trim().replace(/\s+/g, ' ');
  const cut = s.lastIndexOf(', ');
  let last = cut < 0 ? s : s.slice(cut + 2);
  const parse = () => /^(\d{5})?\s*(.*?)\s*(?:\(([A-Za-z]{2})\))?$/.exec(last)!;
  let m = parse();
  // CAP scritto male ("4610", "461000", "46 100") davanti al comune: si cerca senza. Da 3 a 7 cifre, per non scambiarlo con un civico
  const cap = /^(?:[^\s()]*\d[^\s()]*\s+)+/.exec(last)?.[0] ?? '';
  if (/\d/.test(m[2]) && /^(?:\D*\d){3,7}\D*$/.test(cap)) { last = last.slice(cap.length); m = parse(); }
  // Senza virgola è un comune solo se ha il CAP o la provincia: altrimenti è una via
  if (!m[2] || (cut < 0 && !m[1] && !m[3]) || notTown(m[2], m[3])) return null;
  const street = withoutExtras(cut < 0 ? '' : s.slice(0, cut));
  return { street, postalcode: m[1] || '', city: m[2], prov: (m[3] || '').toUpperCase() };
}

export const placeKey = (p: Place): string => [p.street, p.city, p.prov].join('|').toUpperCase().replace(/[^A-Z0-9À-Ú|]+/g, ' ').trim();

/** Riga conservata così com'è: undefined = mai cercata, null = cercata e non trovata. */
export function storedPosition(p: Place): (Position & { checkedAt: string }) | { lat: null; checkedAt: string } | undefined {
  const r = sqlite.prepare('SELECT lat, lon, precision, source, updated_at AS checkedAt FROM address_positions WHERE address_key = ?').get(placeKey(p)) as { lat: number | null; lon: number | null; precision: Precision | null; source: Source; checkedAt: string } | undefined;
  if (!r) return undefined;
  return r.lat == null || r.lon == null ? { lat: null, checkedAt: r.checkedAt } : { lat: r.lat, lon: r.lon, precision: r.precision, source: r.source, checkedAt: r.checkedAt };
}
const old = (checkedAt: string) => Date.now() - Date.parse(checkedAt) > RETRY_MS;

/** Posizione già cercata: undefined = mai cercata (o da riprovare), null = non trovata. */
export function knownPosition(p: Place): Position | null | undefined {
  const r = storedPosition(p);
  if (!r) return undefined;
  if (r.lat == null) return old(r.checkedAt) ? undefined : null;
  const { checkedAt: _checkedAt, ...pos } = r;
  return pos;
}

/** Aggiornamento veloce: mai cercati, senza precisione, o non esatti e fermi da un mese. Civici validati e punti a mano si saltano. */
export function needsQuickUpdate(p: Place): boolean {
  const r = storedPosition(p);
  if (!r) return true;
  if (r.lat == null) return old(r.checkedAt);
  if (r.source === 'manuale' || r.precision === 'civico') return false;
  return !r.precision || old(r.checkedAt);
}

const RANK: Record<Precision, number> = { comune: 1, via: 2, civico: 3 };
function savePosition(p: Place, pos: Position | null): void {
  sqlite.prepare(`INSERT INTO address_positions (address_key, lat, lon, precision, source, updated_at) VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(address_key) DO UPDATE SET lat = excluded.lat, lon = excluded.lon, precision = excluded.precision, source = excluded.source, updated_at = excluded.updated_at`)
    .run(placeKey(p), pos?.lat ?? null, pos?.lon ?? null, pos?.precision ?? null, pos?.source ?? 'servizio', new Date().toISOString());
}

/** Il punto è sul civico solo se il servizio ha trovato proprio quel numero; altrimenti è un punto qualunque della via. */
const sameNumber = (street: string, found?: string): boolean => {
  const n = /\d+/.exec(found || '')?.[0], wanted = mainNumber(street).match(/\d+/g)?.at(-1);
  return Boolean(n && wanted) && Number(n) === Number(wanted);
};

/** "Via Roma 345/7", "345 7", "24/C", "24 bis" → "Via Roma 345", "Via Roma 24": del civico doppio il servizio conosce spesso solo il primo numero. */
export const mainNumber = (street: string): string =>
  /^(.*\D\d+)(?:\s*[/-]\s*\w{1,4}|\s+\d{1,3}|\s*(?:[a-z]|bis|ter|quater))$/i.exec(street)?.[1] ?? street;

interface Hit { lat: number; lon: number; address: Record<string, string> }
const waiting: { urgent: Array<() => Promise<void>>; bulk: Array<() => Promise<void>> } = { urgent: [], bulk: [] };
let running = false;
/** Una richiesta alla volta per tutto il server, distanziate come chiede il servizio. Chi sta compilando una scheda passa davanti. */
async function pump(): Promise<void> {
  if (running) return;
  running = true;
  for (let job = waiting.urgent.shift() ?? waiting.bulk.shift(); job; job = waiting.urgent.shift() ?? waiting.bulk.shift()) {
    await job();
    await new Promise((r) => setTimeout(r, PAUSE_MS));
  }
  running = false;
}

async function request(params: Record<string, string>): Promise<Hit[]> {
  const url = `${GEOCODER}?${new URLSearchParams({ format: 'jsonv2', limit: '5', addressdetails: '1', countrycodes: 'it', ...params })}`;
  try {
    const res = await fetch(url, { headers: { 'User-Agent': 'Wattly', 'Accept-Language': 'it' }, signal: AbortSignal.timeout(15_000), redirect: 'error' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return ((await res.json()) as Array<{ lat: string; lon: string; address?: Record<string, string> }>)
      .map((h) => ({ lat: Number(h.lat), lon: Number(h.lon), address: h.address ?? {} }))
      .filter((h) => Number.isFinite(h.lat) && Number.isFinite(h.lon));
  } catch (e) {
    console.error('[Mappa] ricerca non riuscita:', (e as Error).message);
    throw new HttpError(502, 'OpenStreetMap non risponde: controlla la connessione e riprova tra poco');
  }
}

const provOf = (h: Hit): string => /^IT-([A-Z]{2})$/.exec(h.address['ISO3166-2-lvl6'] || '')?.[1] ?? '';
/** Comuni con lo stesso nome: valgono solo quelli della provincia scritta nell'indirizzo. */
function ask(params: Record<string, string>, prov: string, line: keyof typeof waiting): Promise<Hit[]> {
  return new Promise((resolve, reject) => {
    waiting[line].push(() => request(params).then((hits) => resolve(hits.filter((h) => !prov || !provOf(h) || provOf(h) === prov)), reject));
    void pump();
  });
}

function assertMapsOn(): void {
  if (!getSettings().mapsEnabled) throw new HttpError(403, 'La mappa è spenta in Impostazioni → Organizzazione');
}
function placeOrFail(address: string): Place {
  const p = placeOf(address);
  if (!p) throw new HttpError(400, 'Indirizzo senza comune: completalo per vederlo sulla mappa');
  return p;
}

/** Punto a mano conservato adesso, con il momento in cui è stato messo; null se non c'è. */
function manualPoint(p: Place): string | null {
  const r = storedPosition(p);
  return r && r.lat != null && r.source === 'manuale' ? [r.lat, r.lon, r.checkedAt].join('|') : null;
}

/**
 * Posizione di un indirizzo: prima quella conservata, poi la via, infine il solo comune. `refresh` la chiede di nuovo.
 * Un punto messo a mano non cambia mai da solo: `dropManual` torna a quello del servizio. Un risultato peggiore non sostituisce il precedente.
 */
export async function locate(address: string, { refresh = false, dropManual = false } = {}): Promise<Position | null> {
  assertMapsOn();
  const p = placeOrFail(address);
  const stored = knownPosition(p), dropped = dropManual ? manualPoint(p) : null;
  if (stored?.source === 'manuale' && !dropManual) return stored;
  if (!refresh && !dropManual && (stored === null || stored?.precision)) return stored;
  const known = stored?.source === 'manuale' ? undefined : stored;
  const line = refresh ? 'bulk' : 'urgent';
  const find = async (street: string) => (await ask({ street, city: p.city, ...(p.postalcode ? { postalcode: p.postalcode } : {}) }, p.prov, line))[0];
  const wanted = publicStreet(p.street);
  let hit = wanted ? await find(wanted) : undefined;
  if (wanted && !sameNumber(wanted, hit?.address.house_number) && mainNumber(wanted) !== wanted) {
    const main = await find(mainNumber(wanted));
    if (!hit || sameNumber(wanted, main?.address.house_number)) hit = main;
  }
  let pos: Position | null = null;
  if (hit) pos = { lat: hit.lat, lon: hit.lon, precision: sameNumber(wanted, hit.address.house_number) ? 'civico' : 'via', source: 'servizio' };
  // Non più trovato: il punto di prima resta buono
  else if (known) pos = { ...known, precision: known.precision ?? 'via' };
  else {
    const town = (await ask({ city: p.city }, p.prov, line))[0];
    if (town) pos = { lat: town.lat, lon: town.lon, precision: 'comune', source: 'servizio' };
  }
  if (known?.precision && pos?.precision && RANK[known.precision] > RANK[pos.precision]) pos = known;
  // Nell'attesa qualcuno può aver messo il punto a mano: si toglie solo quello che c'era alla richiesta
  if (manualPoint(p) !== dropped) {
    const now = knownPosition(p);
    if (now?.source === 'manuale') return now;
  }
  savePosition(p, pos);
  return pos;
}

/** Punto confermato dall'utente: vale come civico e le ricerche non lo cambiano. */
export function placeByHand(address: string, lat: number, lon: number): Position {
  assertMapsOn();
  const p = placeOrFail(address);
  if (!(lat > 35 && lat < 47.5 && lon > 6 && lon < 19)) throw new HttpError(400, 'Il punto deve essere in Italia');
  const pos: Position = { lat, lon, precision: 'civico', source: 'manuale' };
  savePosition(p, pos);
  return pos;
}

export interface AddressQuery { via: string; civico: string; cap: string; comune: string; provincia: string }
export interface Suggestion extends AddressQuery { precision: Precision }

const plain = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().replace(/[^A-Z0-9]+/g, '');
let towns: Map<string, ComuneIstat[]> | null = null;
/** Comune ufficiale del risultato: il servizio può scrivere la frazione, o il nome in due lingue. */
function townOf(h: Hit): ComuneIstat | null {
  if (!towns) {
    towns = new Map();
    for (const c of getComuniList()) towns.set(plain(c.nome), [...(towns.get(plain(c.nome)) ?? []), c]);
  }
  const prov = provOf(h);
  for (const k of ['city', 'town', 'municipality', 'village', 'hamlet']) {
    const name = h.address[k];
    if (!name) continue;
    for (const part of [name, ...name.split(/\s*[/]\s*|\s+-\s+/)]) {
      const found = (towns.get(plain(part)) ?? []).filter((c) => !prov || c.prov === prov);
      if (found.length === 1) return found[0];
    }
  }
  return null;
}

/** Fino a cinque indirizzi simili a quello scritto: una sola richiesta, mai a ogni lettera (lo vietano le regole del servizio). */
export async function suggest(q: AddressQuery): Promise<Suggestion[]> {
  assertMapsOn();
  const street = publicStreet([withoutExtras(q.via), /^\d+(?:\s*[/-]\s*\w{1,4}|\s*(?:bis|ter|quater|[a-z])(?![a-z]))?/i.exec(q.civico)?.[0]].filter(Boolean).join(' '));
  const city = notTown(q.comune) ? '' : q.comune;
  if (q.via.length < 3 || !street) throw new HttpError(400, 'Scrivi almeno il nome della via', { field: 'via' });
  const prov = q.provincia.toUpperCase();
  const hits = await ask(city ? { street, city, layer: 'address' } : { q: street, layer: 'address' }, prov, 'urgent');
  const out = new Map<string, Suggestion>();
  for (const h of hits) {
    const road = h.address.road || h.address.pedestrian || h.address.square || h.address.footway || h.address.path;
    const town = townOf(h);
    if (!road || !town) continue;
    const found = h.address.house_number || '';
    const exact = Boolean(found) && (!q.civico || sameNumber(`${road} ${q.civico}`, found));
    const s: Suggestion = {
      via: road.toUpperCase(), civico: q.civico || found.toUpperCase(), cap: /^\d{5}$/.test(h.address.postcode || '') ? h.address.postcode : '',
      comune: town.nome.toUpperCase(), provincia: town.prov, precision: exact ? 'civico' : 'via'
    };
    const p = placeOf(formatAddress(s));
    if (!p) continue;
    const key = placeKey(p), before = out.get(key);
    if (before && RANK[before.precision] >= RANK[s.precision]) continue;
    out.set(key, s);
    const known = knownPosition(p);
    if (known?.source !== 'manuale' && !(known?.precision && RANK[known.precision] >= RANK[s.precision])) savePosition(p, { lat: h.lat, lon: h.lon, precision: s.precision, source: 'servizio' });
  }
  return [...out.values()];
}
