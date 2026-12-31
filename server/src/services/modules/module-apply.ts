/**
 * Scrive nel database i gruppi scelti di un file (module-content.ts). Si chiama dentro una transazione, che chi chiama conferma o annulla: annullata, le
 * stesse righe dicono prima della conferma che cosa cambierebbe. I file dei documenti li sistema `place`.
 *
 * Una voce del file è nuova, uguale o diversa da quella di qui. Le nuove entrano, le uguali non si toccano, delle diverse decide una scelta sola.
 * Ciò che qui c'è e nel file no resta. Agenzie, utenti, clienti e pratiche non si creano mai: ciò che ne ha bisogno resta fuori, e `left` lo dice.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { SQLInputValue } from 'node:sqlite';
import { styled } from '../../db/text-case.js';
import { MODULISTICA_DIR, PORTAL_FILES_DIR, sqlite } from '../../db/connection.js';
import { isWebAddress } from '../../../../shared/src/validators.js';
import { computeOfferStatus } from '../documents/offer-status.js';
import { fileInside, PORTAL_DOCUMENT_EXTS } from '../files/stored-files.js';
import { type Archive, cleanFileName, docSubdirs, planFileName, planSubdirs, usesOf } from '../files/folder-cleanup.js';
import { freeSlug, TO_COMPLETE } from '../portals/module-portals.js';
import { getAccount, LINK_ONLY, loginSite, type PortalRow } from '../portals/portal-accounts.js';
import { scheduleOf } from '../portals/portal-schedule.js';
import { linkBySupplyAndDay, linkerByCode, type WaitingRow } from '../portals/row-links.js';
import { adoptZones, placeHandChanges } from '../../db/rule-levels.js';
import { canonical, saveModuleRules } from '../suppliers/module-rules.js';
import { MANDATE_TO_CONFIGURE } from '../suppliers/supplier-info.js';
import { packLogos, replaceLogos } from '../suppliers/supplier-logos.js';
import { decryptSecret, encryptSecret } from '../system/secrets.js';
import { agentKey, type FileAgent, type FileDocument, type FileLine, type FilePortal, type FileSupplier, type ModuleContent, portalRefs } from './module-content.js';
import { CONFIG, type GroupId, LINE, PLAN, ZONE } from './module-export.js';
import type { ModuleFile } from './module-reader.js';

interface Tally { fresh: number; same: number; different: number }
export interface Choices {
  groups: GroupId[];
  /** Per le voci diverse: le proprie o quelle del file */
  keep: 'mine' | 'file';
  /** Utente di qui per ogni agente del file (agentKey); chi manca non si importa */
  agents: Map<string, number>;
}
/** Motivi per cui una parte del file resta fuori, o va riguardata dopo: i testi li scrive la pagina. */
type Reason = 'agencies' | 'agencyTaken' | 'ownSuppliers' | 'removedSuppliers' | 'fileType' | 'otherPortal' | 'otherModule' | 'agents' | 'site' | 'passwords' | 'unlinked';
export interface Outcome {
  groups: Partial<Record<GroupId, Record<string, Tally>>>;
  left: Array<{ why: Reason; n: number; names: string[] }>;
  /** Portali del file e a quale di qui corrispondono; null = si crea */
  portals: Array<{ name: string; here: string | null }>;
}
export interface Placer {
  /** Mette un file del pacchetto nell'alberatura canonica di `base`: restituisce il percorso da scrivere nel database */
  place(entry: string, base: 'modulistica' | 'portale', name: string, subdirs?: string[]): string;
  /** Un file di prima che nessuna riga usa più */
  drop(file: string): void;
}

const clean = (s: string) => s.trim().toLowerCase();
const all = <T>(query: string, ...values: SQLInputValue[]): T[] => sqlite.prepare(query).all(...values) as T[];
const pick = (row: object, keys: string[]) => keys.map((k) => (row as Record<string, SQLInputValue>)[k] ?? null);
const sorted = (rows: unknown[][]) => JSON.stringify(rows.map((r) => JSON.stringify(r)).sort());
const byKey = (o: object) => JSON.stringify(Object.entries(o).sort(([a], [b]) => (a < b ? -1 : 1)));
const insertInto = (table: string, columns: string[]) => sqlite.prepare(`INSERT INTO ${table} (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`);

/** Impronte dei file di qui, tenute tra una prova e l'altra: cambiano nome alla voce se cambiano peso o data. */
export type HashCache = Map<string, string>;
function hashOf(file: string, cache: HashCache): string {
  const s = fs.statSync(file);
  const key = `${file}|${s.size}|${s.mtimeMs}`;
  let hash = cache.get(key);
  if (hash === undefined) {
    const h = crypto.createHash('sha256');
    const f = fs.openSync(file, 'r');
    try {
      const b = Buffer.alloc(1024 ** 2);
      for (let n = fs.readSync(f, b); n > 0; n = fs.readSync(f, b)) h.update(b.subarray(0, n));
    } finally { fs.closeSync(f); }
    hash = h.digest('hex');
    cache.set(key, hash);
  }
  return hash;
}

export function applyContent(moduleName: string, file: ModuleFile, content: ModuleContent, choices: Choices, userId: number, placer: Placer, cache: HashCache): Outcome {
  const moduleId = file.manifest.id;
  const now = new Date().toISOString();
  const useFile = choices.keep === 'file';
  const outcome: Outcome = { groups: {}, left: [], portals: [] };
  const wanted = <K extends GroupId>(g: K): ModuleContent[K] => (choices.groups.includes(g) ? content[g] : undefined);
  const count = (g: GroupId, part: string, kind: keyof Tally, n = 1) => {
    const parts = (outcome.groups[g] ??= {});
    (parts[part] ??= { fresh: 0, same: 0, different: 0 })[kind] += n;
  };
  const why = new Map<Reason, { n: number; names: Set<string> }>();
  const leave = (reason: Reason, name: string | null = null, n = 1) => {
    const x = why.get(reason) ?? { n: 0, names: new Set() };
    x.n += n;
    if (name !== null && x.names.size < 50) x.names.add(name);
    why.set(reason, x);
  };
  const sameFile = (here: string | null, entry: string): boolean => here !== null && fs.statSync(here).size === file.bytes.get(entry) && hashOf(here, cache) === file.hashes.get(entry);

  // Un nome che qui hanno due agenzie non dice quale
  const agencies = new Map<string, Array<{ id: number; name: string; portalId: number | null }>>();
  for (const a of all<{ id: number; name: string; portalId: number | null }>('SELECT id, name, portal_id as portalId FROM agencies ORDER BY id')) {
    const k = clean(a.name);
    let list = agencies.get(k);
    if (!list) { list = []; agencies.set(k, list); }
    list.push(a);
  }
  const agencyOf = (name: string) => { const found = agencies.get(clean(name)); return found?.length === 1 ? found[0] : null; };

  const regole = wanted('regole');
  /** Voci cambiate a mano di un file di prima: di quali agenzie sono si sa solo con i portali a posto */
  const hands: Array<{ id: number; hand: FileSupplier['rules'] }> = [];
  type HereSupplier = { id: number; slug: string; name: string; moduleId: string | null; rules: string; rank: number; active: number; notes: string | null };
  const hereSuppliers = regole
    ? all<HereSupplier>('SELECT id, slug, name, module_id as moduleId, rules_json as rules, priority_rank as rank, is_active_mandate as active, notes FROM suppliers')
    : [];
  const suppliersBySlug = new Map(hereSuppliers.map((x) => [x.slug, x]));
  const removedSupplierStmt = sqlite.prepare('SELECT 1 FROM removed_suppliers WHERE slug = ?');
  const insertSupplierStmt = insertInto('suppliers', ['slug', 'name', 'category', 'priority_rank', 'is_active_mandate', 'rules_json', 'notes', 'module_id', 'updated_at']);
  const updateSupplierStmt = sqlite.prepare('UPDATE suppliers SET rules_json = ?, notes = ?, priority_rank = ?, is_active_mandate = ?, updated_at = ? WHERE id = ?');
  const deleteModuleRulesStmt = sqlite.prepare('DELETE FROM supplier_module_rules WHERE supplier_id = ? AND module_id = ?');
  const selectAgencyRuleStmt = sqlite.prepare('SELECT rules_json as rules FROM affiliation_supplier_rules WHERE supplier_id = ? AND agency_id IS ?');
  const deleteAgencyRuleStmt = sqlite.prepare('DELETE FROM affiliation_supplier_rules WHERE supplier_id = ? AND agency_id IS ?');
  const insertAgencyRuleStmt = insertInto('affiliation_supplier_rules', ['agency_id', 'supplier_id', 'rules_json', 'updated_at']);
  const deleteZonesStmt = sqlite.prepare('DELETE FROM territorial_rules WHERE supplier_slug = ? AND agency_id IS ? AND direct = ? AND (module_id IS NULL OR module_id = ?)');
  const insertZoneStmt = insertInto('territorial_rules', ['supplier_slug', 'agency_id', 'direct', 'updated_at', ...ZONE]);
  const selectZonesStmt = sqlite.prepare(`SELECT ${ZONE.join(', ')} FROM territorial_rules WHERE supplier_slug = ? AND agency_id IS ? AND direct = ? AND (module_id IS NULL OR module_id = ?)`);
  if (regole) for (const s of regole.suppliers) applySupplier(s);

  function applySupplier(s: FileSupplier): void {
    const found = suppliersBySlug.get(s.slug);
    // Con lo stesso codice o lo stesso nome, ma inserito a mano o di un altro modulo: resta com'è, e non se ne aggiunge un altro
    if (found ? found.moduleId !== moduleId : hereSuppliers.some((x) => clean(x.slug) === s.slug || clean(x.name) === clean(s.name))) { leave('ownSuppliers', s.name); return; }
    if (!found && removedSupplierStmt.get(s.slug)) { leave('removedSuppliers', s.name); return; }
    const rules = JSON.stringify({ ...s.rules, slug: s.slug, name: found?.name ?? styled('NOME', s.name), priorityRank: s.priority_rank, isActiveMandate: Boolean(s.is_active_mandate) });
    const origin = s.module?.module_id === moduleId ? s.module : null;
    let id: number;
    if (!found) {
      count('regole', 'suppliers', 'fresh');
      id = Number(insertSupplierStmt.run(s.slug, s.name.trim(), s.category === 'MANDATE_AVAILABLE' ? s.category : MANDATE_TO_CONFIGURE, s.priority_rank, s.is_active_mandate, rules, s.notes, moduleId, now).lastInsertRowid);
      const createdRow: HereSupplier = { id, slug: s.slug, name: s.name.trim(), moduleId, rules, rank: s.priority_rank, active: s.is_active_mandate, notes: s.notes };
      hereSuppliers.push(createdRow);
      suppliersBySlug.set(s.slug, createdRow);
      if (origin) { saveModuleRules(id, moduleId, origin.rules); hands.push({ id, hand: origin.hand }); }
    } else {
      id = found.id;
      const same = canonical(found.rules) === canonical(rules) && (found.notes ?? '') === styled('TESTO', s.notes ?? '') && found.rank === s.priority_rank && found.active === s.is_active_mandate
        && (!origin || handHere(id, origin.hand));
      count('regole', 'suppliers', same ? 'same' : 'different');
      if (!same && useFile) {
        updateSupplierStmt.run(rules, s.notes, s.priority_rank, s.is_active_mandate, now, id);
        found.rules = rules; found.notes = s.notes; found.rank = s.priority_rank; found.active = s.is_active_mandate;
        if (origin) { saveModuleRules(id, moduleId, origin.rules); hands.push({ id, hand: origin.hand }); }
        else deleteModuleRulesStmt.run(id, moduleId);
      }
    }
    applyAgencyRules(id, s);
    applyZones(s);
    applyLogos(s);
  }

  /** Le voci cambiate a mano di un file di prima sono già in tutte le agenzie del modulo, o sul fornitore se non ne ha. */
  function handHere(id: number, hand: FileSupplier['rules']): boolean {
    if (!Object.keys(hand).length) return true;
    const agencies = all<{ rules: string | null }>(`SELECT r.rules_json as rules FROM agencies a JOIN portals p ON p.id = a.portal_id
      LEFT JOIN affiliation_supplier_rules r ON r.agency_id = a.id AND r.supplier_id = ? WHERE p.module_id = ?`, id, moduleId);
    const saved = agencies.length ? agencies.map((a) => a.rules) : all<{ rules: string }>('SELECT rules_json as rules FROM suppliers WHERE id = ?', id).map((s) => s.rules);
    return saved.every((json) => { const here = JSON.parse(json ?? '{}') as Record<string, unknown>; return Object.entries(hand).every(([k, v]) => JSON.stringify(here[k] ?? null) === JSON.stringify(v)); });
  }

  /** Come le zone, quelli di un fornitore si tengono o si sostituiscono tutti insieme: aggiungerne uno del portale coprirebbe quello messo a mano. */
  function applyLogos({ slug, logos }: FileSupplier): void {
    if (!logos.length) return;
    const here = packLogos(slug);
    const same = here.length > 0 && sorted(here.map((l) => [l.origin, l.data])) === sorted(logos.map((l) => [l.origin, l.data]));
    count('regole', 'logos', !here.length ? 'fresh' : same ? 'same' : 'different', logos.length);
    if (!here.length || (!same && useFile)) replaceLogos(slug, logos);
  }

  function applyAgencyRules(supplierId: number, s: FileSupplier): void {
    for (const a of s.agencies) {
      const agency = a.agency === null ? null : agencyOf(a.agency);
      if (a.agency === null ? !a.direct : !agency) { leave('agencies', a.agency ?? ''); continue; }
      const here = selectAgencyRuleStmt.get(supplierId, agency?.id ?? null) as { rules: string } | undefined;
      const same = here && byKey(JSON.parse(here.rules) as object) === byKey(a.rules);
      count('regole', 'agencyRules', !here ? 'fresh' : same ? 'same' : 'different');
      if (same || (here && !useFile)) continue;
      deleteAgencyRuleStmt.run(supplierId, agency?.id ?? null);
      insertAgencyRuleStmt.run(agency?.id ?? null, supplierId, JSON.stringify(a.rules), now);
    }
  }

  /** Le zone generali, dei fornitori diretti o di un'agenzia si confrontano e si sostituiscono tutte insieme: una sola non dice niente. */
  function applyZones(s: FileSupplier): void {
    const sets = new Map<string, { agencyId: number | null; direct: number; rows: SQLInputValue[][] }>();
    for (const z of s.zones) {
      const agency = z.agency === null ? null : agencyOf(z.agency);
      if (z.agency !== null && !agency) { leave('agencies', z.agency); continue; }
      const direct = agency ? 0 : z.direct;
      const key = `${agency?.id ?? 0}|${direct}`;
      let set = sets.get(key);
      if (!set) { set = { agencyId: agency?.id ?? null, direct, rows: [] }; sets.set(key, set); }
      set.rows.push(pick(z, ZONE));
    }
    // Quelle portate da un altro modulo per lo stesso fornitore sono sue; tra le generali e quelle di questo decide `adoptZones`, con i portali a posto
    for (const { agencyId, direct, rows } of sets.values()) {
      const here = (selectZonesStmt.all(s.slug, agencyId, direct, moduleId) as object[]).map((r) => pick(r, ZONE));
      const same = here.length > 0 && sorted(here) === sorted(rows);
      count('regole', 'zones', !here.length ? 'fresh' : same ? 'same' : 'different', rows.length);
      if (same || (here.length && !useFile)) continue;
      deleteZonesStmt.run(s.slug, agencyId, direct, moduleId);
      for (const r of rows) insertZoneStmt.run(s.slug, agencyId, direct, now, ...r);
    }
  }

  // ---- Portali ----

  const settings = wanted('impostazioni');
  const created = new Set<number>();
  const portals = matchPortals();

  /** Il portale di qui per ognuno di quelli nominati nei gruppi scelti. Nessuno se è di un altro modulo. */
  function matchPortals(): Map<number, PortalRow | null> {
    const chosen = Object.fromEntries(choices.groups.map((g) => [g, content[g]])) as ModuleContent;
    const adapters = new Map(portalRefs(chosen).map((r) => [r.n, r.adapter]));
    const out = new Map<number, PortalRow | null>();
    // Nome e indirizzo servono a riconoscerlo anche quando le impostazioni non si importano
    const info = new Map(content.impostazioni?.portals.map((p) => [p.portal.n, p]));
    const here = (sqlite.prepare('SELECT * FROM portals WHERE adapter <> ? ORDER BY id').all(LINK_ONLY) as unknown as PortalRow[]).filter((p) => [...adapters.values()].includes(p.adapter));
    const taken = new Set<number>();
    const left = [...adapters.keys()].sort((a, b) => a - b);
    const address = (u: string) => u.trim().replace(/\/$/, '').toLowerCase();
    const rules: Array<(p: PortalRow, f: FilePortal | undefined) => boolean> = [
      (p, f) => Boolean(f) && address(p.base_url) === address(f!.base_url) && clean(p.name) === clean(f!.name),
      (p, f) => Boolean(f) && address(p.base_url) === address(f!.base_url), (p, f) => Boolean(f) && clean(p.name) === clean(f!.name), () => true
    ];
    for (const fits of rules) {
      for (const n of left) {
        const p = out.has(n) ? undefined : here.find((x) => !taken.has(x.id) && x.adapter === adapters.get(n) && fits(x, info.get(n)));
        if (!p) continue;
        taken.add(p.id);
        out.set(n, p);
      }
    }
    for (const n of left) {
      const f = info.get(n);
      const name = f?.name ?? moduleName;
      const p = out.get(n);
      if (p?.module_id && p.module_id !== moduleId) { out.set(n, null); leave('otherModule', p.name); continue; }
      outcome.portals.push({ name, here: p?.name ?? null });
      if (!p) out.set(n, createPortal(adapters.get(n)!, name, settings && f));
    }
    return out;
  }

  /** Senza le impostazioni nasce da completare: l'indirizzo lo mette il modulo quando si accende, o chi lo gestisce. */
  function createPortal(adapter: string, name: string, f: FilePortal | undefined): PortalRow {
    const id = Number(insertInto('portals', ['slug', 'name', 'base_url', 'adapter', 'config_json', 'active', 'module_id', 'created_at', 'updated_at'])
      .run(freeSlug(name, adapter), name.trim(), f && f.base_url !== TO_COMPLETE ? f.base_url.replace(/\/$/, '') : TO_COMPLETE, adapter, JSON.stringify(f ? { ...f.config, schedule: f.schedule } : {}), f?.active ?? 1, moduleId, now, now).lastInsertRowid);
    if (f) count('impostazioni', 'portals', 'fresh');
    created.add(id);
    return portalById(id);
  }
  function portalById(id: number): PortalRow { return sqlite.prepare('SELECT * FROM portals WHERE id = ?').get(id) as unknown as PortalRow; }

  for (const f of settings?.portals ?? []) {
    const p = portals.get(f.portal.n);
    if (!p) continue;
    if (!created.has(p.id)) portals.set(f.portal.n, updatePortal(p, f));
    for (const name of f.agencies) {
      const a = agencyOf(name);
      if (!a) leave('agencies', name);
      // Togliere un'agenzia a un altro portale sposterebbe i conti delle sue pratiche
      else if (a.portalId !== null && a.portalId !== p.id) leave('agencyTaken', a.name);
      else if (a.portalId === null) { sqlite.prepare('UPDATE agencies SET portal_id = ?, updated_at = ? WHERE id = ?').run(p.id, now, a.id); a.portalId = p.id; }
    }
  }

  for (const { id, hand } of hands) placeHandChanges(id, moduleId, hand, useFile);
  if (regole) adoptZones();

  function updatePortal(p: PortalRow, f: FilePortal): PortalRow {
    const stored = JSON.parse(p.config_json || '{}') as Record<string, unknown>;
    const known = (c: Record<string, unknown>) => Object.fromEntries(CONFIG.flatMap((k) => (c[k] === undefined ? [] : [[k, c[k]]])));
    // Un indirizzo da completare non sostituisce quello che c'è
    const url = isWebAddress(f.base_url) ? f.base_url.replace(/\/$/, '') : p.base_url;
    const same = p.name === f.name.trim() && p.base_url === url && p.active === f.active && byKey(known(stored)) === byKey(known(f.config)) && byKey(scheduleOf(p)) === byKey(f.schedule);
    // Senza indirizzo non è ancora un portale che qualcuno usa: lo completa il file, qualunque sia la scelta
    const unfinished = p.base_url === TO_COMPLETE && url !== p.base_url;
    count('impostazioni', 'portals', unfinished ? 'fresh' : same ? 'same' : 'different');
    if (!unfinished && (same || !useFile)) return p;
    const others = Object.fromEntries(Object.entries(stored).filter(([k]) => !CONFIG.includes(k)));
    const next = { base_url: url, config_json: JSON.stringify({ ...others, ...known(f.config), schedule: f.schedule }) };
    // Come nella pagina del portale: una password vale per il sito su cui è stata scritta, su un altro non si manda
    if (loginSite(next) !== loginSite(p)) {
      const { changes } = sqlite.prepare('UPDATE portal_accounts SET secret_enc = NULL, last_error = ?, updated_at = ? WHERE portal_id = ? AND secret_enc IS NOT NULL')
        .run('L\'indirizzo del portale è cambiato: controllalo e riscrivi la password', now, p.id);
      if (changes) leave('passwords', p.name, Number(changes));
    }
    sqlite.prepare('UPDATE portals SET name = ?, base_url = ?, config_json = ?, active = ?, updated_at = ? WHERE id = ?').run(f.name.trim(), next.base_url, next.config_json, f.active, now, p.id);
    return portalById(p.id);
  }

  // ---- Documenti ----

  interface Doc { id: number; portal_id: number | null; supplier_slug: string | null; folder_path: string; file_name: string; local_path: string | null; remote_file_id: string | null }
  const gone: Array<[Archive, string]> = [];
  const documenti = wanted('documenti');
  if (documenti) applyDocuments(documenti.documents);

  function applyDocuments(list: FileDocument[]): void {
    const byRemote = new Map<string, Doc>();
    const byPlace = new Map<string, Doc[]>();
    const placeOf = (portalId: number | null, d: Pick<Doc, 'supplier_slug' | 'folder_path' | 'file_name'>) => JSON.stringify([portalId, clean(d.supplier_slug ?? ''), d.folder_path, d.file_name]);
    for (const d of all<Doc>('SELECT * FROM modulistica_items ORDER BY id')) {
      if (d.remote_file_id) byRemote.set(d.remote_file_id, d);
      const at = placeOf(d.portal_id, d);
      let listAt = byPlace.get(at);
      if (!listAt) { listAt = []; byPlace.set(at, listAt); }
      listAt.push(d);
    }
    const used = new Set<number>();
    const names = new Map(all<{ slug: string; name: string }>('SELECT LOWER(slug) as slug, name FROM suppliers').map((s) => [s.slug, s.name]));
    const COMPARED = ['folder_path', 'file_name', 'category', 'file_type', 'updated_date', 'created_date', 'expiry_date', 'box_url', 'remote_file_id', 'removed_at'];
    const WRITTEN = ['supplier_label', 'supplier_slug', ...COMPARED, 'size_kb', 'synced_at', 'offer_status', 'is_local', 'local_path', 'portal_id'];
    const insert = insertInto('modulistica_items', WRITTEN);
    const update = sqlite.prepare(`UPDATE modulistica_items SET ${WRITTEN.map((c) => `${c} = ?`).join(', ')} WHERE id = ?`);
    for (const d of list) {
      const portalId = d.portal ? portals.get(d.portal.n)?.id : null;
      if (portalId === undefined) continue; // portale di un altro modulo: detto una volta sola
      if (d.file && !PORTAL_DOCUMENT_EXTS.has(path.extname(d.file_name).toLowerCase())) { leave('fileType', d.file_name); continue; }
      // Il portale riconosce i suoi documenti da questo codice: due righe con lo stesso si confonderebbero
      const remote = d.remote_file_id ? byRemote.get(d.remote_file_id) : undefined;
      if (remote && (used.has(remote.id) || (remote.portal_id !== null && remote.portal_id !== portalId))) { leave('otherPortal', d.file_name); continue; }
      const here = remote ?? byPlace.get(placeOf(portalId, d))?.find((x) => !used.has(x.id) && !(d.remote_file_id && x.remote_file_id));
      const localFile = here ? fileInside(MODULISTICA_DIR, here.local_path) : null;
      const sameContent = !d.file || sameFile(localFile, d.file);
      if (here) used.add(here.id);
      const same = here && sameContent && clean(here.supplier_slug ?? '') === clean(d.supplier_slug ?? '') && JSON.stringify(pick(here, COMPARED)) === JSON.stringify(pick(d, COMPARED));
      count('documenti', 'documents', !here ? 'fresh' : same ? 'same' : 'different');
      if (same || (here && !useFile)) continue;
      // Se il file è lo stesso, o nel pacchetto manca, resta quello di qui
      const stored = d.file && !sameContent
        ? placer.place(d.file, 'modulistica', cleanFileName(d.file_name), docSubdirs(d.supplier_slug, d.supplier_label, d.folder_path))
        : here?.local_path ?? null;
      if (here?.local_path && stored !== here.local_path) gone.push(['modulistica', here.local_path]);
      const slug = d.supplier_slug?.trim() || null;
      const values = [names.get(clean(slug ?? '')) ?? d.supplier_label, slug, ...pick(d, COMPARED), Math.round(d.size_kb), d.synced_at, computeOfferStatus(d.expiry_date, d.offer_status), d.file || localFile ? 1 : 0, stored, portalId];
      if (here) update.run(...values, here.id);
      else {
        const id = Number(insert.run(...values).lastInsertRowid);
        used.add(id);
        if (d.remote_file_id) byRemote.set(d.remote_file_id, { ...d, id, portal_id: portalId, local_path: stored });
      }
    }
  }

  // ---- Piani e righe lette, di un agente e di un portale ----

  const agentOf = (a: FileAgent): number | null => choices.agents.get(agentKey(a)) ?? null;
  const agentName = (a: FileAgent) => a.name || a.email || '';

  if (settings) {
    const sets = new Map<string, { portalId: number; agentId: number; rows: typeof settings.plans }>();
    for (const p of settings.plans) {
      const [portalId, agentId] = [portals.get(p.portal.n)?.id, agentOf(p.agent)];
      if (portalId === undefined) continue;
      if (agentId === null) { leave('agents', agentName(p.agent)); continue; }
      const key = `${portalId}|${agentId}`;
      let set = sets.get(key);
      if (!set) { set = { portalId, agentId, rows: [] }; sets.set(key, set); }
      set.rows.push(p);
    }
    const selectPlansStmt = sqlite.prepare('SELECT * FROM commission_plans WHERE portal_id = ? AND user_id = ?');
    const deletePlansStmt = sqlite.prepare('DELETE FROM commission_plans WHERE portal_id = ? AND user_id = ?');
    const insertPlanStmt = insertInto('commission_plans', ['portal_id', 'user_id', 'pdf_path', ...PLAN]);
    const portalSlugStmt = sqlite.prepare('SELECT slug FROM portals WHERE id = ?');
    for (const { portalId, agentId, rows } of sets.values()) applyPlans(portalId, agentId, rows, selectPlansStmt, deletePlansStmt, insertPlanStmt, portalSlugStmt);
  }

  /** Il portale li dà tutti insieme, e così si confrontano e si sostituiscono. */
  function applyPlans(
    portalId: number,
    agentId: number,
    rows: NonNullable<ModuleContent['impostazioni']>['plans'],
    selectPlansStmt: ReturnType<typeof sqlite.prepare>,
    deletePlansStmt: ReturnType<typeof sqlite.prepare>,
    insertPlanStmt: ReturnType<typeof sqlite.prepare>,
    portalSlugStmt: ReturnType<typeof sqlite.prepare>
  ): void {
    const compared = PLAN.filter((c) => c !== 'synced_at');
    const here = selectPlansStmt.all(portalId, agentId) as Array<{ pdf_path: string | null }>;
    const pdfHere = (p: { pdf_path: string | null }) => { const f = fileInside(PORTAL_FILES_DIR, p.pdf_path); return f ? hashOf(f, cache) : null; };
    const same = here.length === rows.length && sorted(here.map((p) => [...pick(p, compared), pdfHere(p)])) === sorted(rows.map((p) => [...pick(p, compared), p.file ? file.hashes.get(p.file) : null]));
    count('impostazioni', 'plans', !here.length ? 'fresh' : same ? 'same' : 'different', rows.length);
    if (same || (here.length && !useFile)) return;
    for (const p of here) if (p.pdf_path) gone.push(['portale', p.pdf_path]);
    deletePlansStmt.run(portalId, agentId);
    const portalSlug = (portalSlugStmt.get(portalId) as { slug: string } | undefined)?.slug;
    const subdirs = planSubdirs(portalSlug, agentId);
    for (const p of rows) insertPlanStmt.run(portalId, agentId, p.file ? placer.place(p.file, 'portale', planFileName(p.gestore), subdirs) : null, ...pick(p, PLAN));
  }

  const pratiche = wanted('pratiche');
  if (pratiche) applyLines(pratiche.rows);

  function applyLines(rows: FileLine[]): void {
    const link = linkerByCode();
    const waiting: Array<WaitingRow & { linked: number }> = [];
    const compared = LINE.filter((c) => !['first_seen_at', 'last_seen_at'].includes(c));
    const find = sqlite.prepare('SELECT * FROM portal_contracts WHERE portal_id = ? AND user_id = ? AND line_key = ?');
    const insert = insertInto('portal_contracts', ['portal_id', 'user_id', ...LINE]);
    const update = sqlite.prepare(`UPDATE portal_contracts SET ${LINE.map((c) => `${c} = ?`).join(', ')} WHERE id = ?`);
    // Quando cambia lo stato il database riscrive da sé quanto pagava la riga prima dello storno: poi si rimette quello del file
    const paidBefore = sqlite.prepare('UPDATE portal_contracts SET paid_before_reversal = ? WHERE id = ?');
    for (const r of rows) {
      const [portalId, agentId] = [portals.get(r.portal.n)?.id, agentOf(r.agent)];
      if (portalId === undefined) continue;
      if (agentId === null) { leave('agents', agentName(r.agent)); continue; }
      const here = find.get(portalId, agentId, r.line_key) as { id: number; contract_id: number | null; client_id: number | null } | undefined;
      const same = here && JSON.stringify(pick(here, compared)) === JSON.stringify(pick(r, compared));
      count('pratiche', 'rows', !here ? 'fresh' : same ? 'same' : 'different');
      if (same || (here && !useFile)) continue;
      let id = here?.id;
      if (id === undefined) id = Number(insert.run(portalId, agentId, ...pick(r, LINE)).lastInsertRowid);
      else {
        update.run(...pick(r, LINE), id);
        paidBefore.run(r.paid_before_reversal, id);
      }
      // Con il cliente e senza pratica: la sua è stata eliminata a mano, e non se ne cerca un'altra
      if (!here?.contract_id && !here?.client_id && !link(id, portalId, agentId, r)) waiting.push({ id, portalId, userId: agentId, row: r, linked: r.linked });
    }
    // Solo dopo tutti i codici: una pratica già presa da un codice non è più libera
    const missing = waiting.length - linkBySupplyAndDay(waiting.filter((w) => w.linked));
    if (missing) leave('unlinked', null, missing);
  }

  // ---- Il proprio accesso ----

  const accountsToApply = wanted('accesso')?.accounts ?? [];
  if (accountsToApply.length) {
    const updateAccountStmt = sqlite.prepare('UPDATE portal_accounts SET username = ?, secret_enc = ?, auto_sync = ?, updated_at = ?, last_error = NULL WHERE id = ?');
    const insertAccountStmt = insertInto('portal_accounts', ['username', 'secret_enc', 'auto_sync', 'updated_at', 'created_at', 'user_id', 'portal_id']);
    for (const a of accountsToApply) {
      const portal = portals.get(a.portal.n);
      if (!portal) continue;
      // Mai assegnare silenziosamente ad Admin l'accesso di un altro agente
      const ownerId = a.agent ? agentOf(a.agent) : userId;
      if (ownerId === null) { leave('agents', agentName(a.agent!)); continue; }
      const site = loginSite(portal);
      // La password si manda solo al sito per cui era stata scritta
      const trusted = site !== '' && a.site === site;
      const mine = getAccount(ownerId, portal.id);
      const saved = mine?.username ? mine : undefined;
      const password = trusted ? a.password : null;
      const same = saved && saved.username === a.username && Boolean(saved.auto_sync) === Boolean(a.auto_sync) && decryptSecret(saved.secret_enc) === a.password;
      count('accesso', 'accounts', !saved ? 'fresh' : same ? 'same' : 'different');
      if (!same && a.password !== null && !trusted) leave('site', portal.name);
      // Con un sito diverso si perderebbe la password che c'è, senza averne un'altra
      if (same || (saved && (!useFile || (saved.secret_enc && password === null)))) continue;
      const values = [a.username, password === null ? null : encryptSecret(password), password !== null && a.auto_sync ? 1 : 0, now];
      if (mine) updateAccountStmt.run(...values, mine.id);
      else insertAccountStmt.run(...values, now, ownerId, portal.id);
    }
  }

  // I file sostituiti si tolgono solo se nessuna riga li usa ancora
  for (const [base, stored] of gone) {
    const at = fileInside(base === 'modulistica' ? MODULISTICA_DIR : PORTAL_FILES_DIR, stored);
    if (at && !usesOf(base, stored)) placer.drop(at);
  }
  outcome.left = [...why].map(([reason, x]) => ({ why: reason, n: x.n, names: [...x.names].filter(Boolean) }));
  return outcome;
}
