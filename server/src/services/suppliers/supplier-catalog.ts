/**
 * Elenco ufficiale dei venditori di luce e gas (Livello 1: fonti autorevoli, a partire da ARERA).
 * Sta in tabelle separate (`supplier_catalog`, `supplier_catalog_runs`, `supplier_catalog_acks`) e non sovrascrive mai
 * da solo fornitori configurati, moduli integrati, agenzie o mandati. Dopo ogni aggiornamento calcola le divergenze
 * (fonti autorevoli vincenti) con applicazione manuale e acknowledge basato su impronta.
 */
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import ExcelJS from 'exceljs';
import { sqlite, inTransaction } from '../../db/connection.js';
import { styled } from '../../db/text-case.js';
import { HttpError } from '../../middleware/auth.js';
import { validatePIVA } from '../../../../shared/src/validators.js';
import { visibleSupplier } from '../modules/module-scope.js';
import { getSettings, saveSettings, type CatalogAutoUpdate } from '../system/settings.js';
import { defaultSupplierRules, uniqueSupplierSlug } from './mandates.js';
import { offersByVat, type OffersInfo, type SellerOffers } from './portal-offers.js';

export const CATALOG_PAGE = 'https://www.arera.it/area-operatori/ricerca-operatori';
const HOST = 'https://www.arera.it';
const PAGE_MAX = 4 * 1024 * 1024;
export const CATALOG_FILE_MAX = 10 * 1024 * 1024;
const SHEET_MAX = 20 * 1024 * 1024;
const MAX_ROWS = 20_000;

export const ALLOWED_PAGE_SIZES = [50, 100, 200] as const;
export type CatalogPageSize = (typeof ALLOWED_PAGE_SIZES)[number];
export type CatalogSource = 'ARERA' | (string & {});
export type CatalogTrigger = 'MANUAL' | 'AUTO' | 'UPLOAD';
export type CatalogCommodity = 'POWER' | 'GAS';
export type SupplierCommodities = 'POWER' | 'GAS' | 'DUAL';
export type DivergenceKind = 'MISSING_IN_CATALOG' | 'UNLINKED_VAT' | 'DATA_DIFF' | 'COMMODITY_MISMATCH';

export interface CatalogRow { vat: string; name: string; address: string | null; site: string | null; contacts: string | null }
export interface CatalogFile { commodity: CatalogCommodity; file: string; date: string | null; rows: CatalogRow[] }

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
        vat,
        name: text(nameAt),
        address: text(heads.get('INDIRIZZO')) || null,
        site: /^https?:\/\/[^\s"<>]+$/i.test(site) ? site : null,
        contacts: [text(heads.get('CONTATTI CLIENTE')), text(heads.get('CONTATTI CLIENTE 2'))].filter(Boolean).join(' · ') || null
      });
    });
    if (!rows.size) throw unreadable();
    return { commodity: info[1] === 'gas' ? 'GAS' : 'POWER', file: inner.name.split('/').pop()!, date: `${info[4]}-${info[3]}-${info[2]}`, rows: [...rows.values()] };
  } catch (e) {
    throw e instanceof HttpError ? e : unreadable();
  }
}

export interface CatalogRunInfo {
  id: number;
  source: string;
  trigger: string;
  runAt: string;
  powerRows: number;
  gasRows: number;
  addedVats: number;
  removedVats: number;
  changedVats: number;
  status: string;
  error: string | null;
}

const getLastRun = (source = 'ARERA'): CatalogRunInfo | null => {
  const row = sqlite.prepare(
    'SELECT id, source, trigger, run_at AS runAt, power_rows AS powerRows, gas_rows AS gasRows, added_vats AS addedVats, removed_vats AS removedVats, changed_vats AS changedVats, status, error FROM supplier_catalog_runs WHERE source = ? ORDER BY id DESC LIMIT 1'
  ).get(source) as CatalogRunInfo | undefined;
  return row ?? null;
};

/** Il file nuovo sostituisce solo il precedente dello stesso tipo e fonte, preservando `first_seen_at` e registrando il run. */
export function saveCatalog(files: CatalogFile[], opts?: { trigger?: CatalogTrigger; source?: CatalogSource }): CatalogRunInfo {
  const source = (opts?.source || 'ARERA').toUpperCase();
  const trigger = opts?.trigger || 'MANUAL';
  return inTransaction(() => {
    const now = new Date().toISOString();
    const addedSet = new Set<string>();
    const removedSet = new Set<string>();
    const changedSet = new Set<string>();
    let powerRows = 0;
    let gasRows = 0;

    const add = sqlite.prepare(
      'INSERT INTO supplier_catalog (commodity, vat_number, name, address, site, contacts, source_file, source_date, loaded_at, source, first_seen_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)'
    );
    for (const f of files) {
      const prevRows = sqlite.prepare(
        'SELECT vat_number AS vat, name, address, site, contacts, first_seen_at AS firstSeenAt FROM supplier_catalog WHERE source = ? AND commodity = ?'
      ).all(source, f.commodity) as Array<{ vat: string; name: string; address: string | null; site: string | null; contacts: string | null; firstSeenAt: string | null }>;
      const prevByVat = new Map(prevRows.map((r) => [r.vat, r]));
      const nextVats = new Set(f.rows.map((r) => r.vat));
      const hadPrev = prevByVat.size > 0;

      if (f.commodity === 'POWER') powerRows = f.rows.length;
      else gasRows = f.rows.length;

      if (hadPrev) {
        for (const vat of prevByVat.keys()) {
          if (!nextVats.has(vat)) removedSet.add(vat);
        }
      }

      sqlite.prepare('DELETE FROM supplier_catalog WHERE source = ? AND commodity = ?').run(source, f.commodity);
      for (const r of f.rows) {
        const prev = prevByVat.get(r.vat);
        const firstSeenAt = prev?.firstSeenAt || now;
        if (hadPrev) {
          if (!prev) addedSet.add(r.vat);
          else if (prev.name !== r.name || (prev.address ?? null) !== (r.address ?? null) || (prev.site ?? null) !== (r.site ?? null) || (prev.contacts ?? null) !== (r.contacts ?? null)) {
            changedSet.add(r.vat);
          }
        }
        add.run(f.commodity, r.vat, r.name, r.address, r.site, r.contacts, f.file, f.date, now, source, firstSeenAt);
      }
    }

    const res = sqlite.prepare(
      'INSERT INTO supplier_catalog_runs (source, trigger, run_at, power_rows, gas_rows, added_vats, removed_vats, changed_vats, status, error) VALUES (?,?,?,?,?,?,?,?,?,NULL)'
    ).run(source, trigger, now, powerRows, gasRows, addedSet.size, removedSet.size, changedSet.size, 'OK');
    return {
      id: Number(res.lastInsertRowid),
      source,
      trigger,
      runAt: now,
      powerRows,
      gasRows,
      addedVats: addedSet.size,
      removedVats: removedSet.size,
      changedVats: changedSet.size,
      status: 'OK',
      error: null
    };
  });
}

function recordCatalogError(message: string, trigger: CatalogTrigger, source = 'ARERA'): void {
  try {
    sqlite.prepare(
      'INSERT INTO supplier_catalog_runs (source, trigger, run_at, power_rows, gas_rows, added_vats, removed_vats, changed_vats, status, error) VALUES (?,?,?,0,0,0,0,0,?,?)'
    ).run(source, trigger, new Date().toISOString(), 'ERROR', message.slice(0, 400));
  } catch { /* ignore */ }
}

export async function downloadCatalog(get: Fetch = fetch, trigger: CatalogTrigger = 'MANUAL'): Promise<CatalogRunInfo> {
  let files: Array<{ name: string; data: Buffer }>;
  try {
    const links = catalogLinks((await download(CATALOG_PAGE, PAGE_MAX, get)).toString('utf8'));
    if (links.length !== 2) throw new Error('file non trovati nella pagina');
    files = await Promise.all(links.map(async (url) => ({ name: url.split('/').pop()!, data: await download(url, CATALOG_FILE_MAX, get) })));
  } catch (e) {
    const msg = (e as Error).message;
    console.error(`[Elenco ARERA] ${msg}`);
    recordCatalogError(msg, trigger);
    throw new HttpError(502, 'Il sito di ARERA non risponde o è cambiato: scarica tu i due file e caricali qui');
  }
  const parsed = await Promise.all(files.map((f) => readCatalog(f.name, f.data)));
  return saveCatalog(parsed, { trigger, source: 'ARERA' });
}

// ---------------- Scheduler aggiornamento automatico opt-in ----------------

const DAYS_MS = 24 * 60 * 60 * 1000;
const AUTO_INTERVALS: Record<Exclude<CatalogAutoUpdate, 'OFF'>, number> = {
  WEEKLY: 7 * DAYS_MS,
  MONTHLY: 30 * DAYS_MS
};

export function getCatalogScheduleSettings(): { autoUpdate: CatalogAutoUpdate; lastAutoCheck: string | null; lastRun: CatalogRunInfo | null } {
  const s = getSettings();
  const autoUpdate: CatalogAutoUpdate = s.catalogAutoUpdate === 'WEEKLY' || s.catalogAutoUpdate === 'MONTHLY' ? s.catalogAutoUpdate : 'OFF';
  return { autoUpdate, lastAutoCheck: s.catalogLastAutoCheck || null, lastRun: getLastRun('ARERA') };
}

export function saveCatalogScheduleSettings(autoUpdate: CatalogAutoUpdate): { autoUpdate: CatalogAutoUpdate; lastAutoCheck: string | null; lastRun: CatalogRunInfo | null } {
  if (autoUpdate !== 'OFF' && autoUpdate !== 'WEEKLY' && autoUpdate !== 'MONTHLY') {
    throw new HttpError(400, 'Frequenza non valida: scegli Spento, Ogni 7 giorni o Ogni 30 giorni.');
  }
  saveSettings({ catalogAutoUpdate: autoUpdate });
  return getCatalogScheduleSettings();
}

export function isCatalogAutoUpdateDue(now: Date = new Date()): boolean {
  const s = getSettings();
  const mode = s.catalogAutoUpdate;
  if (mode !== 'WEEKLY' && mode !== 'MONTHLY') return false;
  const interval = AUTO_INTERVALS[mode];
  const lastRunOk = sqlite.prepare(
    "SELECT run_at AS at FROM supplier_catalog_runs WHERE source = 'ARERA' AND status = 'OK' ORDER BY id DESC LIMIT 1"
  ).get() as { at?: string } | undefined;
  const lastLoaded = sqlite.prepare(
    "SELECT MAX(loaded_at) AS at FROM supplier_catalog WHERE source = 'ARERA'"
  ).get() as { at?: string | null } | undefined;
  const candidates = [s.catalogLastAutoCheck, lastRunOk?.at, lastLoaded?.at]
    .filter((v): v is string => typeof v === 'string' && v.length > 0)
    .map((v) => Date.parse(v))
    .filter((t) => Number.isFinite(t));
  if (!candidates.length) return true;
  return now.getTime() - Math.max(...candidates) >= interval;
}

let schedulerStarted = false;
let autoRunning = false;
export function startCatalogScheduler(): void {
  if (schedulerStarted) return;
  schedulerStarted = true;
  const tick = async () => {
    if (autoRunning || !isCatalogAutoUpdateDue()) return;
    autoRunning = true;
    saveSettings({ catalogLastAutoCheck: new Date().toISOString() });
    try {
      await downloadCatalog(fetch, 'AUTO');
      console.log('[Elenco ARERA] Aggiornamento automatico completato.');
    } catch (e) {
      console.error(`[Elenco ARERA] Aggiornamento automatico non riuscito: ${(e as Error).message}`);
    } finally {
      autoRunning = false;
    }
  };
  setTimeout(() => void tick(), 2 * 60_000).unref();
  setInterval(() => void tick(), 60 * 60_000).unref();
}

// ---------------- Ricerca paginata & importazione in blocco ----------------

/** Nome senza forma societaria, punteggiatura e accenti: serve solo a proporre, conferma sempre l'utente. */
const LEGAL = /\b(?:s ?p ?a|s ?r ?l ?s?|s ?a ?s|s ?n ?c|soc(?:ieta)?|coop(?:erativa)?|a socio unico|unipersonale|in breve)\b/g;
export const plainName = (v: string): string => v.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').replace(LEGAL, ' ').replace(/\s+/g, ' ').trim();

export const commoditiesOf = (power: boolean, gas: boolean): SupplierCommodities | null =>
  power && gas ? 'DUAL' : power ? 'POWER' : gas ? 'GAS' : null;

export interface CatalogResult extends CatalogRow {
  power: boolean;
  gas: boolean;
  isNew: boolean;
  firstSeenAt: string | null;
  /** Fornitore già in elenco; `sure` = stessa partita IVA, altrimenti solo il nome. */
  supplier: { id: number; slug: string; name: string; isActive: boolean; sure: boolean } | null;
  /** Offerte attive sul Portale Offerte; null se non ne ha o se non si sono ancora scaricate. */
  offers: SellerOffers | null;
}

export interface SearchCatalogOptions {
  q?: string;
  page?: number;
  pageSize?: number;
  commodity?: 'ALL' | 'POWER' | 'GAS' | 'DUAL';
  status?: 'ALL' | 'ADDED' | 'NOT_ADDED' | 'NEW';
  /** Solo i venditori con almeno un'offerta attiva sul Portale Offerte */
  withOffers?: boolean;
  source?: string;
}

export interface SearchCatalogResponse {
  files: Array<{ commodity: CatalogCommodity; file: string; date: string | null; loadedAt: string; rows: number }>;
  results: CatalogResult[];
  total: number;
  page: number;
  pageSize: CatalogPageSize;
  totalPages: number;
  counts: { all: number; power: number; gas: number; dual: number; added: number; notAdded: number; newCount: number; withOffers: number };
  /** Dati del Portale Offerte; `unmatched` = venditori con offerte che l'elenco di ARERA non ha. */
  offers: (OffersInfo & { unmatched: number }) | null;
  autoUpdate: CatalogAutoUpdate;
  lastRun: CatalogRunInfo | null;
}

function loadGroupedCatalog(source = 'ARERA'): Map<string, CatalogRow & { power: boolean; gas: boolean; firstSeenAt: string | null }> {
  const grouped = new Map<string, CatalogRow & { power: boolean; gas: boolean; firstSeenAt: string | null; _latest: string }>();
  const rows = sqlite.prepare(
    'SELECT commodity, vat_number as vat, name, address, site, contacts, first_seen_at as firstSeenAt, source_date as sourceDate, loaded_at as loadedAt FROM supplier_catalog WHERE source = ? ORDER BY name COLLATE NOCASE'
  ).all(source) as unknown as Array<CatalogRow & { commodity: CatalogCommodity; firstSeenAt: string | null; sourceDate: string | null; loadedAt: string }>;
  for (const r of rows) {
    const freshness = `${r.sourceDate ?? ''}|${r.loadedAt ?? ''}`;
    const cur = grouped.get(r.vat) ?? { vat: r.vat, name: r.name, address: r.address, site: r.site, contacts: r.contacts, power: false, gas: false, firstSeenAt: r.firstSeenAt, _latest: freshness };
    const isNewer = freshness > cur._latest;
    if (isNewer) {
      cur.name = r.name;
      if (r.address) cur.address = r.address;
      if (r.site) cur.site = r.site;
      if (r.contacts) cur.contacts = r.contacts;
      cur._latest = freshness;
    } else {
      if (!cur.address && r.address) cur.address = r.address;
      if (!cur.site && r.site) cur.site = r.site;
      if (!cur.contacts && r.contacts) cur.contacts = r.contacts;
    }
    if (r.firstSeenAt && (!cur.firstSeenAt || r.firstSeenAt < cur.firstSeenAt)) cur.firstSeenAt = r.firstSeenAt;
    if (r.commodity === 'GAS') cur.gas = true;
    else cur.power = true;
    grouped.set(r.vat, cur);
  }
  return new Map([...grouped.entries()].map(([k, { _latest: _ignore, ...rest }]) => [k, rest]));
}

export function searchCatalog(input: string | SearchCatalogOptions): SearchCatalogResponse {
  const opts: SearchCatalogOptions = typeof input === 'string' ? { q: input } : input;
  const source = (opts.source || 'ARERA').toUpperCase();
  const pageSize: CatalogPageSize = (ALLOWED_PAGE_SIZES as readonly number[]).includes(Number(opts.pageSize))
    ? (Number(opts.pageSize) as CatalogPageSize)
    : 50;
  const commodityFilter = opts.commodity || 'ALL';
  const statusFilter = opts.status || 'ALL';

  const files = sqlite.prepare(
    'SELECT commodity, source_file as file, source_date as date, loaded_at as loadedAt, COUNT(*) as rows FROM supplier_catalog WHERE source = ? GROUP BY commodity ORDER BY commodity DESC'
  ).all(source) as unknown as Array<{ commodity: CatalogCommodity; file: string; date: string | null; loadedAt: string; rows: number }>;
  const lastRun = getLastRun(source);
  const autoUpdate = getCatalogScheduleSettings().autoUpdate;

  const mine = sqlite.prepare(
    `SELECT id, slug, name, partita_iva as vat, is_active as isActive FROM suppliers s WHERE ${visibleSupplier('s')}`
  ).all() as Array<{ id: number; slug: string; name: string; vat: string | null; isActive: number }>;
  const byVat = new Map(mine.filter((s) => s.vat).map((s) => [s.vat!, s]));
  const byName = new Map(mine.filter((s) => !s.vat).map((s) => [plainName(s.name), s]));

  const text = (opts.q || '').trim().toLowerCase().replace(/\s+/g, ' ');
  const plainQ = plainName(text);
  const grouped = loadGroupedCatalog(source);
  const portal = offersByVat();
  const counts = { all: 0, power: 0, gas: 0, dual: 0, added: 0, notAdded: 0, newCount: 0, withOffers: 0 };
  const filtered: CatalogResult[] = [];

  for (const row of grouped.values()) {
    const s = byVat.get(row.vat) ?? byName.get(plainName(row.name));
    const isAdded = Boolean(s && s.vat === row.vat);
    const isNew = Boolean(lastRun && lastRun.status === 'OK' && lastRun.addedVats > 0 && row.firstSeenAt && row.firstSeenAt >= lastRun.runAt);

    counts.all++;
    if (row.power && row.gas) counts.dual++;
    if (row.power) counts.power++;
    if (row.gas) counts.gas++;
    if (isAdded) counts.added++;
    else counts.notAdded++;
    if (isNew) counts.newCount++;
    const offers = portal.sellers.get(row.vat) ?? null;
    if (offers) counts.withOffers++;

    if (text && !row.name.toLowerCase().includes(text) && !row.vat.includes(text) && !(plainQ && plainName(row.name).includes(plainQ))) continue;
    if (commodityFilter === 'POWER' && !row.power) continue;
    if (commodityFilter === 'GAS' && !row.gas) continue;
    if (commodityFilter === 'DUAL' && !(row.power && row.gas)) continue;
    if (statusFilter === 'ADDED' && !isAdded) continue;
    if (statusFilter === 'NOT_ADDED' && isAdded) continue;
    if (statusFilter === 'NEW' && !isNew) continue;
    if (opts.withOffers && !offers) continue;

    filtered.push({
      ...row,
      isNew,
      supplier: s ? { id: s.id, slug: s.slug, name: s.name, isActive: Boolean(s.isActive), sure: s.vat === row.vat } : null,
      offers
    });
  }

  const total = filtered.length;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const page = Math.min(Math.max(1, Math.floor(Number(opts.page) || 1)), totalPages);
  const start = (page - 1) * pageSize;

  return {
    files,
    results: filtered.slice(start, start + pageSize),
    total,
    page,
    pageSize,
    totalPages,
    counts,
    offers: portal.info && { ...portal.info, unmatched: portal.info.sellers - counts.withOffers },
    autoUpdate,
    lastRun
  };
}

/** Importa in blocco fornitori dall'elenco ufficiale con tutti i dati autorevoli (Livello 1 -> Livello 2). */
export function importFromCatalog(
  vats: string[],
  user: { id: number; fullName: string },
  opts?: { isActive?: boolean; source?: string }
): { created: Array<{ id: number; slug: string; name: string; partitaIva: string }>; skipped: string[] } {
  const source = (opts?.source || 'ARERA').toUpperCase();
  const isActive = opts?.isActive === false ? 0 : 1;
  const uniqueVats = [...new Set(vats.map((v) => String(v).replace(/\D/g, '').padStart(11, '0')).filter((v) => validatePIVA(v).ok))];
  if (!uniqueVats.length) throw new HttpError(400, 'Nessuna partita IVA valida selezionata.');
  if (uniqueVats.length > 200) throw new HttpError(400, 'Puoi importare al massimo 200 fornitori per volta.');

  const catalog = loadGroupedCatalog(source);
  const created: Array<{ id: number; slug: string; name: string; partitaIva: string }> = [];
  const skipped: string[] = [];

  inTransaction(() => {
    const now = new Date().toISOString();
    const byVat = sqlite.prepare('SELECT id FROM suppliers WHERE partita_iva = ?');
    const byName = sqlite.prepare('SELECT id FROM suppliers WHERE LOWER(TRIM(name)) = LOWER(?)');
    const ins = sqlite.prepare(
      `INSERT INTO suppliers (slug, name, category, priority_rank, is_active_mandate, rules_json, notes, partita_iva, legal_name, website, address, customer_contacts, commodities, is_active, module_id, updated_at)
       VALUES (?, ?, 'MANDATE_AVAILABLE', 99, 1, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?)`
    );

    for (const vat of uniqueVats) {
      const row = catalog.get(vat);
      if (!row) { skipped.push(vat); continue; }
      const displayName = styled('NOME', row.name.trim().replace(/\s+/g, ' '));
      if (byVat.get(vat) || byName.get(displayName)) { skipped.push(vat); continue; }
      const slug = uniqueSupplierSlug(displayName);
      const info = ins.run(
        slug,
        displayName,
        JSON.stringify(defaultSupplierRules(slug, displayName)),
        `Importato da elenco ufficiale ${source} da ${user.fullName}`,
        vat,
        row.name,
        row.site,
        row.address,
        row.contacts,
        commoditiesOf(row.power, row.gas),
        isActive,
        now
      );
      created.push({ id: Number(info.lastInsertRowid), slug, name: displayName, partitaIva: vat });
    }
  });

  return { created, skipped };
}

// ---------------- Motore divergenze e acknowledge ----------------

export interface DivergenceFieldDiff {
  field: 'legalName' | 'website' | 'address' | 'customerContacts' | 'commodities';
  label: string;
  current: string | null;
  authoritative: string | null;
}

export interface CatalogDivergence {
  supplierId: number;
  supplierSlug: string;
  supplierName: string;
  partitaIva: string | null;
  kind: DivergenceKind;
  severity: 'HIGH' | 'MEDIUM' | 'LOW';
  title: string;
  detail: string;
  fingerprint: string;
  affectedLayers: string[];
  diffs: DivergenceFieldDiff[];
  suggestedVat: string | null;
  authoritative: { name: string; site: string | null; address: string | null; contacts: string | null; commodities: SupplierCommodities | null } | null;
  acknowledged: boolean;
  acknowledgedAt: string | null;
  acknowledgedByName: string | null;
  acknowledgedNote: string | null;
}

export interface DivergencesResult {
  catalogLoaded: boolean;
  catalogDate: string | null;
  divergences: CatalogDivergence[];
  openCount: number;
  acknowledgedCount: number;
}

const fp = (raw: string): string => crypto.createHash('sha256').update(raw).digest('hex').slice(0, 24);
const cleanOpt = (v: string | null | undefined): string | null => (v && v.trim() ? v.trim() : null);

function declaredCommoditiesFromJson(json: string | null | undefined): Set<CatalogCommodity> {
  const out = new Set<CatalogCommodity>();
  if (!json) return out;
  try {
    const parsed = JSON.parse(json) as Record<string, unknown>;
    for (const key of ['allowedCommodities', 'commodities']) {
      const list = parsed[key];
      if (!Array.isArray(list)) continue;
      for (const item of list) {
        const up = String(item || '').toUpperCase();
        if (up === 'LUCE' || up === 'POWER' || up === 'EE') out.add('POWER');
        else if (up === 'GAS') out.add('GAS');
        else if (up === 'DUAL') { out.add('POWER'); out.add('GAS'); }
      }
    }
  } catch { /* ignore */ }
  return out;
}

export function computeCatalogDivergences(opts?: { includeAcknowledged?: boolean; supplierId?: number; source?: string }): DivergencesResult {
  const source = (opts?.source || 'ARERA').toUpperCase();
  const catalog = loadGroupedCatalog(source);
  if (!catalog.size) {
    return { catalogLoaded: false, catalogDate: null, divergences: [], openCount: 0, acknowledgedCount: 0 };
  }
  const latestDateRow = sqlite.prepare('SELECT MAX(source_date) AS d FROM supplier_catalog WHERE source = ?').get(source) as { d?: string | null } | undefined;
  const catalogDate = latestDateRow?.d ?? null;

  // Indice per plainName: segnaliamo UNLINKED_VAT solo se la corrispondenza è univoca
  const byPlain = new Map<string, Array<CatalogRow & { power: boolean; gas: boolean }>>();
  for (const row of catalog.values()) {
    const key = plainName(row.name);
    if (!key) continue;
    const arr = byPlain.get(key) ?? [];
    arr.push(row);
    byPlain.set(key, arr);
  }

  const ackRows = sqlite.prepare(
    `SELECT a.supplier_id AS supplierId, a.kind, a.fingerprint, a.acknowledged_at AS acknowledgedAt, a.note, u.full_name AS byName
     FROM supplier_catalog_acks a LEFT JOIN users u ON u.id = a.acknowledged_by`
  ).all() as Array<{ supplierId: number; kind: string; fingerprint: string; acknowledgedAt: string; note: string | null; byName: string | null }>;
  const acks = new Map(ackRows.map((a) => [`${a.supplierId}:${a.kind}`, a]));

  // Livello 3: moduli integrati, agenzie e mandati diretti associati a ogni fornitore
  const modRulesRows = sqlite.prepare(
    `SELECT r.supplier_id AS supplierId, r.module_id AS moduleId, COALESCE(m.name, r.module_id) AS moduleName, r.rules_json AS rulesJson
     FROM supplier_module_rules r LEFT JOIN modules m ON m.id = r.module_id`
  ).all() as Array<{ supplierId: number; moduleId: string; moduleName: string; rulesJson: string }>;
  const modRulesBySup = new Map<number, typeof modRulesRows>();
  for (const mr of modRulesRows) {
    const list = modRulesBySup.get(mr.supplierId) ?? [];
    list.push(mr);
    modRulesBySup.set(mr.supplierId, list);
  }

  const agencyRows = sqlite.prepare(
    'SELECT s.supplier_id AS supplierId, a.name FROM agency_suppliers s JOIN agencies a ON a.id = s.agency_id'
  ).all() as Array<{ supplierId: number; name: string }>;
  const agenciesBySup = new Map<number, string[]>();
  for (const ar of agencyRows) {
    const list = agenciesBySup.get(ar.supplierId) ?? [];
    list.push(ar.name);
    agenciesBySup.set(ar.supplierId, list);
  }

  const directSet = new Set(
    (sqlite.prepare("SELECT DISTINCT supplier_id AS id FROM agent_mandates WHERE kind = 'DIRETTO' AND supplier_id IS NOT NULL").all() as Array<{ id: number }>).map((r) => r.id)
  );

  const supSql = `SELECT id, slug, name, partita_iva AS vat, legal_name AS legalName, website, address, customer_contacts AS customerContacts, commodities, rules_json AS rulesJson
    FROM suppliers s WHERE ${visibleSupplier('s')}${opts?.supplierId ? ' AND s.id = ?' : ''} ORDER BY s.name COLLATE NOCASE`;
  const supRows = (opts?.supplierId ? sqlite.prepare(supSql).all(opts.supplierId) : sqlite.prepare(supSql).all()) as Array<{
    id: number; slug: string; name: string; vat: string | null; legalName: string | null; website: string | null; address: string | null; customerContacts: string | null; commodities: string | null; rulesJson: string;
  }>;

  const all: CatalogDivergence[] = [];
  const push = (base: Omit<CatalogDivergence, 'acknowledged' | 'acknowledgedAt' | 'acknowledgedByName' | 'acknowledgedNote'>) => {
    const ack = acks.get(`${base.supplierId}:${base.kind}`);
    const acknowledged = Boolean(ack && ack.fingerprint === base.fingerprint);
    all.push({
      ...base,
      acknowledged,
      acknowledgedAt: acknowledged ? ack!.acknowledgedAt : null,
      acknowledgedByName: acknowledged ? (ack!.byName ?? null) : null,
      acknowledgedNote: acknowledged ? (ack!.note ?? null) : null
    });
  };

  for (const s of supRows) {
    const modRows = modRulesBySup.get(s.id) ?? [];
    const affectedLayers = [
      ...modRows.map((m) => `Modulo: ${m.moduleName}`),
      ...(agenciesBySup.get(s.id) ?? []).map((n) => `Agenzia: ${n}`),
      ...(directSet.has(s.id) ? ['Mandato diretto'] : [])
    ];
    const vat = cleanOpt(s.vat);

    if (!vat) {
      const matches = byPlain.get(plainName(s.name)) ?? [];
      if (matches.length === 1) {
        const m = matches[0];
        const comm = commoditiesOf(m.power, m.gas);
        push({
          supplierId: s.id,
          supplierSlug: s.slug,
          supplierName: s.name,
          partitaIva: null,
          kind: 'UNLINKED_VAT',
          severity: 'MEDIUM',
          title: `Possibile abbinamento con ${source}`,
          detail: `Nessuna P.IVA salvata: il nome corrisponde a "${m.name}" (${m.vat}). Conferma per collegarlo alla fonte autorevole.`,
          fingerprint: fp(`UNLINKED|${m.vat}|${m.name}`),
          affectedLayers,
          diffs: [],
          suggestedVat: m.vat,
          authoritative: { name: m.name, site: m.site, address: m.address, contacts: m.contacts, commodities: comm }
        });
      }
      continue;
    }

    const row = catalog.get(vat);
    if (!row) {
      push({
        supplierId: s.id,
        supplierSlug: s.slug,
        supplierName: s.name,
        partitaIva: vat,
        kind: 'MISSING_IN_CATALOG',
        severity: 'HIGH',
        title: `Non presente nell'elenco ${source}`,
        detail: `La P.IVA ${vat} non compare nell'ultimo elenco ${source}${catalogDate ? ` del ${catalogDate}` : ''}: potrebbe essere cessato, fuso o avere un'altra P.IVA.`,
        fingerprint: fp(`MISSING|${vat}|${catalogDate ?? ''}`),
        affectedLayers,
        diffs: [],
        suggestedVat: null,
        authoritative: null
      });
      continue;
    }

    const authComm = commoditiesOf(row.power, row.gas);
    const sameText = (a: string | null | undefined, b: string | null | undefined): boolean =>
      (a ?? '').trim().replace(/\s+/g, ' ').toLowerCase() === (b ?? '').trim().replace(/\s+/g, ' ').toLowerCase();
    const diffs: DivergenceFieldDiff[] = [];
    const curLegal = cleanOpt(s.legalName);
    if (!sameText(curLegal, row.name)) diffs.push({ field: 'legalName', label: 'Ragione sociale', current: curLegal, authoritative: row.name });
    if (row.site && cleanOpt(s.website) !== row.site) diffs.push({ field: 'website', label: 'Sito web', current: cleanOpt(s.website), authoritative: row.site });
    if (row.address && !sameText(s.address, row.address)) diffs.push({ field: 'address', label: 'Sede legale', current: cleanOpt(s.address), authoritative: row.address });
    if (row.contacts && !sameText(s.customerContacts, row.contacts)) diffs.push({ field: 'customerContacts', label: 'Contatti clienti', current: cleanOpt(s.customerContacts), authoritative: row.contacts });
    if (authComm && cleanOpt(s.commodities) !== authComm) diffs.push({ field: 'commodities', label: 'Abilitazione Luce/Gas', current: cleanOpt(s.commodities), authoritative: authComm });

    if (diffs.length > 0) {
      push({
        supplierId: s.id,
        supplierSlug: s.slug,
        supplierName: s.name,
        partitaIva: vat,
        kind: 'DATA_DIFF',
        severity: 'LOW',
        title: `Dati diversi rispetto a ${source}`,
        detail: `${diffs.length === 1 ? '1 campo diverge' : `${diffs.length} campi divergono`} rispetto alla scheda ufficiale ${source}.`,
        fingerprint: fp(`DIFF|${vat}|${JSON.stringify(diffs.map((d) => [d.field, d.current, d.authoritative]))}`),
        affectedLayers,
        diffs,
        suggestedVat: null,
        authoritative: { name: row.name, site: row.site, address: row.address, contacts: row.contacts, commodities: authComm }
      });
    }

    // Controllo abilitazione Luce/Gas contro quanto dichiarato nei moduli integrati / regole del fornitore
    if (authComm !== 'DUAL' && authComm !== null) {
      const declared = declaredCommoditiesFromJson(s.rulesJson);
      for (const mr of modRows) {
        for (const c of declaredCommoditiesFromJson(mr.rulesJson)) declared.add(c);
      }
      const missingFromAuth = [...declared].filter((c) => (c === 'POWER' ? !row.power : !row.gas));
      if (missingFromAuth.length > 0) {
        const authLabel = row.power ? 'solo Luce' : 'solo Gas';
        const missLabel = missingFromAuth.map((c) => (c === 'POWER' ? 'Luce' : 'Gas')).join(', ');
        push({
          supplierId: s.id,
          supplierSlug: s.slug,
          supplierName: s.name,
          partitaIva: vat,
          kind: 'COMMODITY_MISMATCH',
          severity: 'HIGH',
          title: `Abilitazione Luce/Gas discordante`,
          detail: `${source} riporta ${authLabel}, ma le regole collegate dichiarano anche ${missLabel}. I dati del modulo non vengono modificati in automatico.`,
          fingerprint: fp(`COMMODITY|${vat}|${authComm}|${[...declared].sort().join(',')}`),
          affectedLayers,
          diffs: [{ field: 'commodities', label: 'Abilitazione Luce/Gas', current: [...declared].sort().join('+'), authoritative: authComm }],
          suggestedVat: null,
          authoritative: { name: row.name, site: row.site, address: row.address, contacts: row.contacts, commodities: authComm }
        });
      }
    }
  }

  const openCount = all.filter((d) => !d.acknowledged).length;
  const acknowledgedCount = all.length - openCount;
  const filtered = opts?.includeAcknowledged ? all : all.filter((d) => !d.acknowledged);
  const rank = { HIGH: 0, MEDIUM: 1, LOW: 2 };
  filtered.sort((a, b) => Number(a.acknowledged) - Number(b.acknowledged) || rank[a.severity] - rank[b.severity] || a.supplierName.localeCompare(b.supplierName, 'it'));

  return { catalogLoaded: true, catalogDate, divergences: filtered, openCount, acknowledgedCount };
}

export function acknowledgeDivergence(supplierId: number, kind: DivergenceKind, fingerprint: string, userId: number, note?: string | null): void {
  if (!['MISSING_IN_CATALOG', 'UNLINKED_VAT', 'DATA_DIFF', 'COMMODITY_MISMATCH'].includes(kind)) {
    throw new HttpError(400, 'Tipo di avviso non valido.');
  }
  if (!fingerprint || fingerprint.length < 8 || fingerprint.length > 64) {
    throw new HttpError(400, 'Impronta non valida.');
  }
  const now = new Date().toISOString();
  sqlite.prepare(
    `INSERT INTO supplier_catalog_acks (supplier_id, kind, fingerprint, acknowledged_by, acknowledged_at, note)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(supplier_id, kind) DO UPDATE SET fingerprint = excluded.fingerprint, acknowledged_by = excluded.acknowledged_by, acknowledged_at = excluded.acknowledged_at, note = excluded.note`
  ).run(supplierId, kind, fingerprint, userId, now, cleanOpt(note));
}

export function unacknowledgeDivergence(supplierId: number, kind: DivergenceKind): void {
  sqlite.prepare('DELETE FROM supplier_catalog_acks WHERE supplier_id = ? AND kind = ?').run(supplierId, kind);
}

/**
 * Applica i dati autorevoli SOLO sul fornitore di Livello 2 (`suppliers`).
 * Non modifica mai `supplier_module_rules`, `agencies` o `agent_mandates`.
 */
export function applyAuthoritativeData(
  supplierId: number,
  kind: DivergenceKind,
  opts?: { fields?: string[]; source?: string }
): { updated: boolean } {
  const source = (opts?.source || 'ARERA').toUpperCase();
  const s = sqlite.prepare(
    `SELECT id, name, partita_iva AS vat, legal_name AS legalName, website, address, customer_contacts AS customerContacts, commodities FROM suppliers WHERE id = ?`
  ).get(supplierId) as { id: number; name: string; vat: string | null; legalName: string | null; website: string | null; address: string | null; customerContacts: string | null; commodities: string | null } | undefined;
  if (!s) throw new HttpError(404, 'Fornitore non trovato.');

  const catalog = loadGroupedCatalog(source);
  let row: (CatalogRow & { power: boolean; gas: boolean }) | undefined;
  if (kind === 'UNLINKED_VAT') {
    const matches = [...catalog.values()].filter((r) => plainName(r.name) === plainName(s.name));
    if (matches.length !== 1) throw new HttpError(409, 'Nessun abbinamento univoco nell\'elenco ufficiale.');
    row = matches[0];
    const taken = sqlite.prepare('SELECT name FROM suppliers WHERE partita_iva = ? AND id <> ?').get(row.vat, supplierId) as { name: string } | undefined;
    if (taken) throw new HttpError(409, `La P.IVA ${row.vat} è già del fornitore «${taken.name}»: se sono la stessa azienda uniscili, invece di averne due`);
  } else if (s.vat) {
    row = catalog.get(s.vat);
  }
  if (!row) throw new HttpError(404, `Fornitore non trovato nell'elenco ufficiale ${source}.`);

  const allow = opts?.fields?.length ? new Set(opts.fields) : null;
  const authComm = commoditiesOf(row.power, row.gas);
  const nextVat = kind === 'UNLINKED_VAT' ? row.vat : s.vat;
  const nextLegal = !allow || allow.has('legalName') ? row.name : s.legalName;
  const nextSite = (!allow || allow.has('website')) && row.site ? row.site : s.website;
  const nextAddr = (!allow || allow.has('address')) && row.address ? row.address : s.address;
  const nextContacts = (!allow || allow.has('customerContacts')) && row.contacts ? row.contacts : s.customerContacts;
  const nextComm = (!allow || allow.has('commodities')) && authComm ? authComm : s.commodities;

  inTransaction(() => {
    sqlite.prepare(
      'UPDATE suppliers SET partita_iva = ?, legal_name = ?, website = ?, address = ?, customer_contacts = ?, commodities = ?, updated_at = ? WHERE id = ?'
    ).run(nextVat, nextLegal, nextSite, nextAddr, nextContacts, nextComm, new Date().toISOString(), supplierId);
    sqlite.prepare('DELETE FROM supplier_catalog_acks WHERE supplier_id = ? AND kind = ?').run(supplierId, kind);
  });

  return { updated: true };
}
