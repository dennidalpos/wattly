/**
 * Venditori con offerte attive, dai dati aperti del Portale Offerte (Acquirente Unico). Si affianca all'elenco di ARERA per partita IVA: sta in
 * `supplier_offers` e non tocca elenco, fornitori configurati, moduli, agenzie, mandati o divergenze.
 * I tre file XML del mercato libero (luce, gas, dual) pesano decine di MB: si leggono a flusso, un'offerta alla volta, e si tengono solo i conteggi.
 */
import { localDay } from '../../../../shared/src/local-day.js';
import { validatePIVA } from '../../../../shared/src/validators.js';
import { inTransaction, sqlite } from '../../db/connection.js';
import { HttpError } from '../../middleware/auth.js';

export const OFFERS_PAGE = 'https://www.ilportaleofferte.it/portaleOfferte/it/open-data.page';
const HOST = 'https://www.ilportaleofferte.it';
const PAGE_MAX = 4 * 1024 * 1024;
const FILE_MAX = 150 * 1024 * 1024;
/** Un'offerta vera pesa pochi KB: oltre, il file non è quello che ci si aspetta. */
const OFFER_MAX = 2 * 1024 * 1024;
const OFFER_END = '</offerta>';
const FILE_END = '</ListaOfferteMercatoLibero>';

type Fetch = (url: string, init: RequestInit) => Promise<Response>;
export interface SellerOffers { power: number; gas: number; dual: number; site: string | null; phone: string | null }
export interface OffersInfo { date: string | null; loadedAt: string; sellers: number }

/** Indirizzi dei tre file nella pagina, che cambiano ogni giorno: si accetta solo il percorso noto, sempre sul sito del Portale Offerte. */
export function offerLinks(html: string): Array<{ url: string; date: string }> {
  const found = html.matchAll(/["'](?:https:\/\/www\.ilportaleofferte\.it)?(\/portaleOfferte\/resources\/opendata\/csv\/offerteML\/\d{4}_\d{2}\/PO_Offerte_([EGD])_MLIBERO_(\d{4})(\d{2})(\d{2})\.xml)["']/g);
  const byKind = new Map<string, { url: string; date: string }>();
  for (const [, path, kind, y, m, d] of found) if (!byKind.has(kind)) byKind.set(kind, { url: HOST + path, date: `${y}-${m}-${d}` });
  return [...byKind.values()];
}

/** Corpo della risposta a pezzi, senza seguire rimandi altrove e fermandosi al limite. */
async function* bodyOf(url: string, max: number, get: Fetch, timeout: number): AsyncGenerator<Uint8Array> {
  if (new URL(url).origin !== HOST) throw new Error('indirizzo non ammesso');
  const res = await get(url, { redirect: 'error', signal: AbortSignal.timeout(timeout), headers: { 'User-Agent': 'Mozilla/5.0 (compatible; Wattly)', 'Accept-Language': 'it' } });
  if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);
  let size = 0;
  for await (const part of res.body as unknown as AsyncIterable<Uint8Array>) {
    size += part.length;
    if (size > max) throw new Error('file troppo grande');
    yield part;
  }
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const valueOf = (xml: string, tag: string): string =>
  (new RegExp(`<${tag}>([^<]*)</${tag}>`).exec(xml)?.[1] ?? '').replace(/&(amp|lt|gt|quot|apos);/g, (_, e: string) => ENTITIES[e]).trim();
/** GG/MM/AAAA_HH:MM:SS → AAAA-MM-GG */
const dayOf = (v: string): string | null => { const m = /^(\d{2})\/(\d{2})\/(\d{4})/.exec(v); return m && `${m[3]}-${m[2]}-${m[1]}`; };

/** Il sito si scrive spesso senza https: se dopo averlo aggiunto non è un indirizzo, non si tiene. */
function siteOf(v: string): string | null {
  const url = v && (/^https?:\/\//i.test(v) ? v : `https://${v}`);
  return url && url.length <= 200 && /^https?:\/\/[^\s"<>/]+\.[^\s"<>]+$/i.test(url) ? url : null;
}

const KINDS: Record<string, 'power' | 'gas' | 'dual'> = { '01': 'power', '02': 'gas', '03': 'dual' };

/** Conta in `into` le offerte di un file valide nel giorno `today`. Un file interrotto a metà è un errore, non un conteggio più basso. */
export async function countOffers(parts: AsyncIterable<Uint8Array>, today: string, into: Map<string, SellerOffers>): Promise<void> {
  const decoder = new TextDecoder('utf-8');
  const seen = new Set<string>();
  let rest = '';
  for await (const part of parts) {
    rest += decoder.decode(part, { stream: true });
    for (let end = rest.indexOf(OFFER_END); end >= 0; end = rest.indexOf(OFFER_END)) {
      const offer = rest.slice(0, end);
      rest = rest.slice(end + OFFER_END.length);
      const vat = valueOf(offer, 'PIVA_UTENTE');
      const code = valueOf(offer, 'COD_OFFERTA');
      const kind = KINDS[valueOf(offer, 'TIPO_MERCATO')];
      const [from, to] = [dayOf(valueOf(offer, 'DATA_INIZIO')), dayOf(valueOf(offer, 'DATA_FINE'))];
      if (!vat || !validatePIVA(vat).ok || !kind || !from || from > today || (to && to < today) || seen.has(`${vat}|${code}`)) continue;
      seen.add(`${vat}|${code}`);
      const s = into.get(vat) ?? { power: 0, gas: 0, dual: 0, site: null, phone: null };
      s[kind]++;
      s.site ??= siteOf(valueOf(offer, 'URL_SITO_VENDITORE'));
      s.phone ??= valueOf(offer, 'TELEFONO').slice(0, 40) || null;
      into.set(vat, s);
    }
    if (rest.length > OFFER_MAX) throw new Error('file non riconosciuto');
  }
  if (!(rest + decoder.decode()).includes(FILE_END)) throw new Error('file incompleto o non riconosciuto');
}

/** Scarica i tre file e sostituisce i conteggi tutti insieme: se qualcosa non va restano quelli di prima. */
export async function downloadOffers(get: Fetch = fetch, today = localDay()): Promise<OffersInfo> {
  const sellers = new Map<string, SellerOffers>();
  let date: string;
  try {
    const page: Uint8Array[] = [];
    for await (const p of bodyOf(OFFERS_PAGE, PAGE_MAX, get, 30_000)) page.push(p);
    const links = offerLinks(Buffer.concat(page).toString('utf8'));
    if (links.length !== 3) throw new Error('file non trovati nella pagina');
    date = links.map((l) => l.date).sort()[0];
    for (const l of links) await countOffers(bodyOf(l.url, FILE_MAX, get, 5 * 60_000), today, sellers);
    if (!sellers.size) throw new Error('nessuna offerta attiva');
  } catch (e) {
    console.error(`[Portale Offerte] ${(e as Error).message}`);
    throw new HttpError(502, 'Il Portale Offerte non risponde o è cambiato: restano i dati di prima. Riprova più tardi');
  }
  const loadedAt = new Date().toISOString();
  inTransaction(() => {
    sqlite.exec('DELETE FROM supplier_offers');
    const add = sqlite.prepare('INSERT INTO supplier_offers (vat_number, power_offers, gas_offers, dual_offers, site, phone, source_date, loaded_at) VALUES (?,?,?,?,?,?,?,?)');
    for (const [vat, s] of sellers) add.run(vat, s.power, s.gas, s.dual, s.site, s.phone, date, loadedAt);
  });
  return { date, loadedAt, sellers: sellers.size };
}

export function offersByVat(): { info: OffersInfo | null; sellers: Map<string, SellerOffers> } {
  const rows = sqlite.prepare('SELECT vat_number AS vat, power_offers AS power, gas_offers AS gas, dual_offers AS dual, site, phone, source_date AS date, loaded_at AS loadedAt FROM supplier_offers')
    .all() as unknown as Array<SellerOffers & { vat: string; date: string | null; loadedAt: string }>;
  return {
    info: rows.length ? { date: rows[0].date, loadedAt: rows[0].loadedAt, sellers: rows.length } : null,
    sellers: new Map(rows.map(({ vat, power, gas, dual, site, phone }) => [vat, { power, gas, dual, site, phone }]))
  };
}
