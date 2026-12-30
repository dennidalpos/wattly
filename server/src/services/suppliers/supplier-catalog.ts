/**
 * Elenco ufficiale dei venditori di luce e gas, dalla «Ricerca operatori» di ARERA. Serve solo a scegliere i propri fornitori senza riscriverne nome e
 * partita IVA: sta in una tabella a parte e non cambia da solo nulla di ciò che c'è. Si scarica quando lo chiede l'utente, oppure si carica il file a mano.
 */
import zlib from 'node:zlib';
import ExcelJS from 'exceljs';
import { sqlite, inTransaction } from '../../db/connection.js';
import { HttpError } from '../../middleware/auth.js';
import { validatePIVA } from '../../../../shared/src/validators.js';
import { visibleSupplier } from '../modules/module-scope.js';

export const CATALOG_PAGE = 'https://www.arera.it/area-operatori/ricerca-operatori';
const HOST = 'https://www.arera.it';
const PAGE_MAX = 4 * 1024 * 1024;
export const CATALOG_FILE_MAX = 10 * 1024 * 1024;
const SHEET_MAX = 20 * 1024 * 1024;
const MAX_ROWS = 20_000;

export type CatalogCommodity = 'POWER' | 'GAS';
export interface CatalogRow { vat: string; name: string; address: string | null; site: string | null; contacts: string | null }
interface CatalogFile { commodity: CatalogCommodity; file: string; date: string | null; rows: CatalogRow[] }

const FILE_NAME = /export-(mercato|gas)-vend(\d{2})_(\d{2})_(\d{4})(?:_\d{2}){3}/;

/** Indirizzi dei due file nella pagina: si accetta solo il percorso noto, e l'indirizzo si compone sempre su quello di ARERA. */
export function catalogLinks(html: string): string[] {
  const found = html.matchAll(/href="(?:https:\/\/www\.arera\.it)?(\/fileadmin\/ricercaoperatori\/(export-(?:mercato|gas)-vend)\d{2}_\d{2}_\d{4}(?:_\d{2}){3}\.zip)"/g);
  return [...new Map([...found].map((m) => [m[2], HOST + m[1]] as const)).values()];
}

type Fetch = (url: string, init: RequestInit) => Promise<Response>;

/** Scarica da ARERA senza seguire rimandi altrove e fermandosi al limite. */
async function download(url: string, max: number, get: Fetch): Promise<Buffer> {
  if (new URL(url).origin !== HOST) throw new Error('indirizzo non ammesso');
  const res = await get(url, { redirect: 'error', signal: AbortSignal.timeout(30_000), headers: { 'User-Agent': 'Mozilla/5.0 (compatible; Wattly)', 'Accept-Language': 'it' } });
  if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);
  const parts: Uint8Array[] = [];
  let size = 0;
  for await (const p of res.body as unknown as AsyncIterable<Uint8Array>) {
    size += p.length;
    if (size > max) throw new Error('file troppo grande');
    parts.push(p);
  }
  return Buffer.concat(parts);
}

const unreadable = () => new HttpError(400, 'File non riconosciuto: serve quello dei venditori di luce o di gas scaricato da ARERA, senza cambiargli nome');

/** Il foglio dentro lo zip di ARERA, l'unico file .xlsx che contiene. */
function sheetInZip(zip: Buffer): { name: string; data: Buffer } {
  const end = zip.lastIndexOf(Buffer.from([0x50, 0x4b, 5, 6]));
  if (end < 0 || end + 22 > zip.length) throw unreadable();
  let at = zip.readUInt32LE(end + 16);
  for (let i = zip.readUInt16LE(end + 10); i > 0; i--) {
    if (zip.readUInt32LE(at) !== 0x02014b50) throw unreadable();
    const [method, packed, bytes, nameLength, head] = [zip.readUInt16LE(at + 10), zip.readUInt32LE(at + 20), zip.readUInt32LE(at + 24), zip.readUInt16LE(at + 28), zip.readUInt32LE(at + 42)];
    const name = zip.toString('utf8', at + 46, at + 46 + nameLength);
    if (/\.xlsx$/i.test(name)) {
      if (bytes > SHEET_MAX) throw new HttpError(413, 'File o dati troppo grandi');
      const start = head + 30 + zip.readUInt16LE(head + 26) + zip.readUInt16LE(head + 28);
      const raw = zip.subarray(start, start + packed);
      return { name, data: method === 0 ? raw : zlib.inflateRawSync(raw, { maxOutputLength: SHEET_MAX }) };
    }
    at += 46 + nameLength + zip.readUInt16LE(at + 30) + zip.readUInt16LE(at + 32);
  }
  throw unreadable();
}

/** Legge lo zip di ARERA o il foglio che contiene: luce o gas e giorno li dice il nome del file. */
export async function readCatalog(name: string, data: Buffer): Promise<CatalogFile> {
  try {
    const inner = /\.xlsx$/i.test(name) ? { name, data } : sheetInZip(data);
    const info = FILE_NAME.exec(inner.name) ?? FILE_NAME.exec(name);
    if (!info) throw unreadable();
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(inner.data as unknown as ArrayBuffer);
    const ws = wb.worksheets[0];
    const heads = new Map<string, number>();
    ws?.getRow(1).eachCell((c, n) => heads.set(c.text.trim().toUpperCase(), n));
    const [nameAt, vatAt] = [heads.get('RAGIONE SOCIALE'), heads.get('PARTITA IVA')];
    if (!ws || !nameAt || !vatAt || ws.rowCount > MAX_ROWS) throw unreadable();
    const rows = new Map<string, CatalogRow>();
    ws.eachRow((r, n) => {
      const text = (at?: number) => (at ? r.getCell(at).text.replace(/\s+/g, ' ').trim() : '');
      const digits = text(vatAt).replace(/\D/g, '');
      const vat = digits && digits.padStart(11, '0');
      if (n === 1 || !text(nameAt) || !validatePIVA(vat).ok || !vat) return;
      const site = text(heads.get('SITO WEB'));
      rows.set(vat, {
        vat, name: text(nameAt), address: text(heads.get('INDIRIZZO')) || null, site: /^https?:\/\/[^\s"<>]+$/i.test(site) ? site : null,
        contacts: [text(heads.get('CONTATTI CLIENTE')), text(heads.get('CONTATTI CLIENTE 2'))].filter(Boolean).join(' · ') || null
      });
    });
    if (!rows.size) throw unreadable();
    return { commodity: info[1] === 'gas' ? 'GAS' : 'POWER', file: inner.name.split('/').pop()!, date: `${info[4]}-${info[3]}-${info[2]}`, rows: [...rows.values()] };
  } catch (e) {
    throw e instanceof HttpError ? e : unreadable();
  }
}

/** Il file nuovo sostituisce solo il precedente dello stesso tipo. */
export function saveCatalog(files: CatalogFile[]): void {
  inTransaction(() => {
    const now = new Date().toISOString();
    const add = sqlite.prepare('INSERT INTO supplier_catalog (commodity, vat_number, name, address, site, contacts, source_file, source_date, loaded_at) VALUES (?,?,?,?,?,?,?,?,?)');
    for (const f of files) {
      sqlite.prepare('DELETE FROM supplier_catalog WHERE commodity = ?').run(f.commodity);
      for (const r of f.rows) add.run(f.commodity, r.vat, r.name, r.address, r.site, r.contacts, f.file, f.date, now);
    }
  });
}

export async function downloadCatalog(get: Fetch = fetch): Promise<void> {
  let files: Array<{ name: string; data: Buffer }>;
  try {
    const links = catalogLinks((await download(CATALOG_PAGE, PAGE_MAX, get)).toString('utf8'));
    if (links.length !== 2) throw new Error('file non trovati nella pagina');
    files = await Promise.all(links.map(async (url) => ({ name: url.split('/').pop()!, data: await download(url, CATALOG_FILE_MAX, get) })));
  } catch (e) {
    console.error(`[Elenco ARERA] ${(e as Error).message}`);
    throw new HttpError(502, 'Il sito di ARERA non risponde o è cambiato: scarica tu i due file e caricali qui');
  }
  saveCatalog(await Promise.all(files.map((f) => readCatalog(f.name, f.data))));
}

/** Nome senza forma societaria, punteggiatura e accenti: serve solo a proporre, conferma sempre l'utente. */
const LEGAL = /\b(?:s ?p ?a|s ?r ?l ?s?|s ?a ?s|s ?n ?c|soc(?:ieta)?|coop(?:erativa)?|a socio unico|unipersonale|in breve)\b/g;
export const plainName = (v: string): string => v.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').replace(LEGAL, ' ').replace(/\s+/g, ' ').trim();

export interface CatalogResult extends CatalogRow { power: boolean; gas: boolean; /** Fornitore già in elenco; `sure` = stessa partita IVA, altrimenti solo il nome. */ supplier: { id: number; slug: string; name: string; sure: boolean } | null }
const LIMIT = 50;

export function searchCatalog(q: string): { files: Array<{ commodity: CatalogCommodity; file: string; date: string | null; loadedAt: string; rows: number }>; results: CatalogResult[]; total: number } {
  const files = sqlite.prepare('SELECT commodity, source_file as file, source_date as date, loaded_at as loadedAt, COUNT(*) as rows FROM supplier_catalog GROUP BY commodity ORDER BY commodity DESC').all() as any[];
  const mine = sqlite.prepare(`SELECT id, slug, name, partita_iva as vat FROM suppliers s WHERE ${visibleSupplier('s')}`).all() as Array<{ id: number; slug: string; name: string; vat: string | null }>;
  const [byVat, byName] = [new Map(mine.filter((s) => s.vat).map((s) => [s.vat, s])), new Map(mine.filter((s) => !s.vat).map((s) => [plainName(s.name), s]))];
  const text = q.trim().toLowerCase().replace(/\s+/g, ' ');
  const all = new Map<string, CatalogResult>();
  for (const r of sqlite.prepare('SELECT commodity, vat_number as vat, name, address, site, contacts FROM supplier_catalog ORDER BY name COLLATE NOCASE').all() as unknown as Array<CatalogRow & { commodity: CatalogCommodity }>) {
    if (text && !r.name.toLowerCase().includes(text) && !r.vat.includes(text) && !(plainName(text) && plainName(r.name).includes(plainName(text)))) continue;
    const { commodity, ...row } = r;
    const one = all.get(r.vat) ?? { ...row, power: false, gas: false, supplier: null };
    if (commodity === 'GAS') one.gas = true; else one.power = true;
    all.set(r.vat, one);
  }
  const results = [...all.values()].slice(0, LIMIT);
  for (const r of results) {
    const s = byVat.get(r.vat) ?? byName.get(plainName(r.name));
    if (s) r.supplier = { id: s.id, slug: s.slug, name: s.name, sure: s.vat === r.vat };
  }
  return { files, results, total: all.size };
}
