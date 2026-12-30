/**
 * Che cosa va nel file di un modulo (il formato è in module-file.ts): il programma sempre, e i gruppi scelti. Un gruppo è un JSON con i campi chiamati
 * come le colonne. Mai i numeri interni: un portale è { n, adapter }, con n uguale in tutto il file; un agente è { name, email }; un'agenzia è il suo nome;
 * clienti e pratiche restano i codici scritti nella riga.
 *   regole        { suppliers: [{ slug, name, …, rules, module: { module_id, rules, hand } | null, agencies: [{ agency, direct, rules }], zones: [{ agency, direct, … }],
 *                   logos: [{ origin, source, data | null }] }] }: data = immagine in base64; nei primi file `logos` manca
 *   documenti     { documents: [{ portal | null, …, file | null }] }: file = voce dello zip, vuoto se il documento non è sul disco
 *   impostazioni  { portals: [{ portal, name, base_url, active, config, schedule, agencies }], plans: [{ portal, agent, …, file | null }] }
 *   pratiche      { rows: [{ portal, agent, …, linked }] }: linked = qui la riga ha la sua pratica
 *   accesso       { accounts: [{ portal, site, username, password | null, auto_sync }] }: solo di chi esporta, e solo in un file con la password
 * In `agencies` e `zones`, direct = valgono per i fornitori diretti; senza agency né direct sono le zone generali.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DATA_DIR, MODULES_DIR, MODULISTICA_DIR, PORTAL_FILES_DIR, sqlite } from '../../db/connection.js';
import { HttpError } from '../../middleware/auth.js';
import { programVersion, scanModules } from '../../plugins/loader.js';
import { realFileInside } from '../files/stored-files.js';
import { loginSite, type PortalRow } from '../portals/portal-accounts.js';
import { scheduleOf } from '../portals/portal-schedule.js';
import { packLogos } from '../suppliers/supplier-logos.js';
import { moduleTree } from '../system/backup.js';
import { decryptSecret } from '../system/secrets.js';
import { BAD_NAME, refuseTooLarge, writeModuleFile } from './module-file.js';

type Row = Record<string, unknown>;
interface StoredFile { from: string; label: string; bytes: number; /** Righe che lo usano */ rows: Row[] }
interface Group { counts: Record<string, number>; data: Row; files: StoredFile[]; /** File che non ci sono più */ missing: number; /** Password salvate che non si leggono */ unreadable: number }

const all = (query: string, ...values: Array<string | number>): Row[] => sqlite.prepare(query).all(...values) as Row[];
export const ZONE = ['rule_kind', 'comune_norm', 'comune_display', 'provincia', 'regione', 'cap', 'belfiore', 'remi_code', 'servizio_ee', 'societa_ee', 'servizio_gas', 'societa_gas', 'stato_zona', 'distributore', 'source_file'];
const DOCUMENT = ['supplier_label', 'supplier_slug', 'folder_path', 'file_name', 'category', 'file_type', 'size_kb', 'updated_date', 'created_date', 'expiry_date', 'offer_status', 'box_url', 'remote_file_id', 'synced_at', 'removed_at'];
export const PLAN = ['gestore', 'profilo', 'tipologia', 'offerta', 'livello', 'importo', 'importo_text', 'synced_at'];
export const LINE = ['line_key', 'source_page', 'contract_code', 'data_contratto', 'data_inserimento', 'ragione_sociale', 'cf_piva', 'gestore', 'profilo', 'tipologia', 'offerta', 'pod_pdr', 'potenza', 'stato', 'note',
  'esito_partner', 'provvigione', 'data_pagamento', 'first_seen_at', 'last_seen_at', 'status_changed_at', 'previous_stato', 'paid_before_reversal', 'checked_at'];
/** Le pagine che si impostano a mano: altro, scritto lì da un modulo, non si sa che cosa sia. */
export const CONFIG = ['loginPath', 'contractPages', 'plansPage', 'documentsPage', 'documentSections'];
const columns = (names: string[], t: string) => names.map((n) => `${t}.${n}`).join(', ');

type Portal = PortalRow & { ref: { n: number; adapter: string } };
function portalsOf(moduleId: string): Portal[] {
  const rows = sqlite.prepare('SELECT * FROM portals WHERE module_id = ? ORDER BY id').all(moduleId) as unknown as PortalRow[];
  return rows.map((p, i) => ({ ...p, ref: { n: i + 1, adapter: p.adapter } }));
}

/** Aggiunge a ogni riga il campo `file`, riempito quando si scrive. Più righe possono avere lo stesso file, che si mette una volta sola. */
function withFiles(base: string, rows: Row[], stored: string, label: (r: Row) => string): Pick<Group, 'files' | 'missing'> {
  const found = new Map<string, StoredFile | null>();
  for (const r of rows) {
    const at = r[stored] as string | null;
    delete r[stored];
    r.file = null;
    if (!at) continue;
    if (!found.has(at)) found.set(at, storedFile(base, at, label(r)));
    found.get(at)?.rows.push(r);
  }
  const list = [...found.values()];
  return { files: list.filter((f) => f !== null), missing: list.filter((f) => !f).length };
}
function storedFile(base: string, stored: string, label: string): StoredFile | null {
  const f = realFileInside(base, stored);
  return f && { from: f.real, label, bytes: f.bytes, rows: [] };
}

function rules(moduleId: string): Group {
  const suppliers = all('SELECT id, slug, name, category, priority_rank, is_active_mandate, notes, rules_json as rules FROM suppliers WHERE module_id = ? ORDER BY slug', moduleId);
  const counts = { suppliers: suppliers.length, agencyRules: 0, zones: 0, logos: 0 };
  const parsed = ({ rules: json, ...r }: Row): Row => ({ ...r, rules: JSON.parse(String(json)) });
  const list = suppliers.map(({ id, ...s }) => {
    const own = all('SELECT module_id, rules_json as rules FROM supplier_module_rules WHERE supplier_id = ? AND module_id = ?', Number(id), moduleId)[0];
    const agencies = all(`SELECT a.name as agency, r.agency_id IS NULL as direct, r.rules_json as rules FROM affiliation_supplier_rules r LEFT JOIN agencies a ON a.id = r.agency_id
      WHERE r.supplier_id = ? ORDER BY r.id`, Number(id)).map(parsed);
    const zones = all(`SELECT a.name as agency, t.direct, ${columns(ZONE, 't')} FROM territorial_rules t LEFT JOIN agencies a ON a.id = t.agency_id
      WHERE t.supplier_slug = ? AND (t.module_id IS NULL OR t.module_id = ?) ORDER BY t.id`, String(s.slug), moduleId);
    counts.agencyRules += agencies.length;
    counts.zones += zones.length;
    const logos = packLogos(String(s.slug));
    counts.logos += logos.filter((l) => l.data !== null).length;
    return { ...parsed(s), module: own ? parsed(own) : null, agencies, zones, logos };
  });
  return { counts, data: { suppliers: list }, files: [], missing: 0, unreadable: 0 };
}

function documents(moduleId: string): Group {
  const refs = new Map(portalsOf(moduleId).map((p) => [p.id, p.ref]));
  const rows = all(`SELECT d.portal_id, d.local_path, ${columns(DOCUMENT, 'd')} FROM modulistica_items d
    WHERE d.portal_id IN (SELECT id FROM portals WHERE module_id = ?)
      OR (d.portal_id IS NULL AND LOWER(d.supplier_slug) IN (SELECT LOWER(slug) FROM suppliers WHERE module_id = ?)) ORDER BY d.id`, moduleId, moduleId)
    .map(({ portal_id: id, ...d }): Row => ({ portal: refs.get(Number(id)) ?? null, ...d }));
  return { counts: { documents: rows.length }, data: { documents: rows }, unreadable: 0, ...withFiles(MODULISTICA_DIR, rows, 'local_path', (d) => String(d.file_name)) };
}

function settings(moduleId: string): Group {
  const portals = portalsOf(moduleId);
  const list = portals.map((p) => {
    const config = Object.entries(JSON.parse(p.config_json || '{}') as Row).filter(([k]) => CONFIG.includes(k));
    return {
      portal: p.ref, name: p.name, base_url: p.base_url, active: p.active, config: Object.fromEntries(config), schedule: scheduleOf(p),
      agencies: all('SELECT name FROM agencies WHERE portal_id = ? ORDER BY id', p.id).map((a) => a.name)
    };
  });
  const plans = ofAgents('commission_plans', [...PLAN, 'pdf_path'], portals);
  return { counts: { portals: list.length, plans: plans.length }, data: { portals: list, plans }, unreadable: 0, ...withFiles(PORTAL_FILES_DIR, plans, 'pdf_path', (p) => `PDF ${String(p.gestore)}`) };
}

/** Righe di un utente e di un portale, con il nome e l'email del loro agente. `extra` = altri valori da leggere. */
function ofAgents(table: 'commission_plans' | 'portal_contracts', names: string[], portals: Portal[], extra = ''): Row[] {
  return portals.flatMap((p) => all(`SELECT u.full_name as agent_name, u.email as agent_email, ${columns(names, 't')}${extra} FROM ${table} t JOIN users u ON u.id = t.user_id WHERE t.portal_id = ? ORDER BY t.id`, p.id)
    .map(({ agent_name: name, agent_email: email, ...r }) => ({ portal: p.ref, agent: { name, email }, ...r })));
}

function lines(moduleId: string): Group {
  const rows = ofAgents('portal_contracts', LINE, portalsOf(moduleId), ', t.contract_id IS NOT NULL as linked');
  return { counts: { rows: rows.length }, data: { rows }, files: [], missing: 0, unreadable: 0 };
}

function account(moduleId: string, userId: number): Group {
  let unreadable = 0;
  const userRow = sqlite.prepare('SELECT full_name as name, email FROM users WHERE id = ?').get(userId) as { name: string; email: string | null } | undefined;
  const agentInfo = userRow ? { name: userRow.name, email: userRow.email } : null;
  const accounts = portalsOf(moduleId).flatMap((p) => {
    // Senza nome utente è un collegamento passato da un collega, ancora da completare
    return all("SELECT username, secret_enc, auto_sync FROM portal_accounts WHERE portal_id = ? AND user_id = ? AND username <> ''", p.id, userId).map(({ secret_enc: secret, ...a }) => {
      const password = decryptSecret(secret as string | null);
      if (secret && password === null) unreadable++;
      return { portal: p.ref, agent: agentInfo, site: loginSite(p), ...a, password };
    });
  });
  return { counts: { accounts: accounts.length }, data: { accounts }, files: [], missing: 0, unreadable };
}

const GROUPS = { regole: rules, documenti: documents, impostazioni: settings, pratiche: lines, accesso: account } satisfies Record<string, (moduleId: string, userId: number) => Group>;
export type GroupId = keyof typeof GROUPS;
export const GROUP_IDS = Object.keys(GROUPS) as GroupId[];

const isEmpty = (g: Group) => Object.values(g.counts).every((n) => n === 0);
const sum = (list: Array<{ bytes: number }>) => list.reduce((n, f) => n + f.bytes, 0);

/** Il modulo nella sua cartella, acceso o spento, con i suoi file. */
function programOf(id: string): { module: { id: string; name: string; version: string }; files: StoredFile[] } {
  const found = scanModules().find((m) => m.folder === id);
  if (!found) throw new HttpError(404, 'Modulo non trovato');
  if (found.problem) throw new HttpError(409, `Questo modulo non si può esportare. ${found.problem}`);
  const { name, version } = found.manifest!;
  const dir = path.join(MODULES_DIR, id);
  const seen = new Set<string>();
  const files = [...moduleTree(dir)].filter(([, folder]) => !folder).map(([rel]): StoredFile => {
    const label = rel.split(path.sep).join('/');
    const s = fs.lstatSync(path.join(dir, rel));
    if (!s.isFile() || label.split('/').some((part) => BAD_NAME.test(part)) || seen.has(label.toLowerCase())) throw new HttpError(409, `Questo modulo non si può esportare: su un altro PC il file «${label}» non si potrebbe scrivere`);
    seen.add(label.toLowerCase());
    return { from: path.join(dir, rel), label, bytes: s.size, rows: [] };
  });
  return { module: { id, name, version }, files };
}

/** Che cosa si può esportare: quantità, e peso prima della compressione. */
export function exportChoices(id: string, userId: number): object {
  const { module, files } = programOf(id);
  const groups = GROUP_IDS.map((key) => {
    const g = GROUPS[key](id, userId);
    return { id: key, counts: g.counts, bytes: isEmpty(g) ? 0 : Buffer.byteLength(JSON.stringify(g.data)) + sum(g.files), missing: g.missing, unreadable: g.unreadable };
  });
  return { module, program: { files: files.length, bytes: sum(files) }, groups };
}

/** Il file si prepara qui, tutto, prima di mandarlo: così un errore a metà si dice, invece di lasciare un file che sembra buono. */
const TEMP_DIR = path.join(DATA_DIR, 'provvisori');
const remove = (p: string) => fs.promises.rm(p, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }).catch((e: Error) => { console.error('[Moduli] File provvisorio non eliminato:', e.message); });
/** All'avvio: ciò che ha lasciato un'esportazione interrotta. */
export const clearTempFiles = (): Promise<void> => remove(TEMP_DIR);

export interface ExportedFile { path: string; name: string; groups: GroupId[]; missing: number; unreadable: number; remove(): Promise<void> }

/** Una alla volta: ognuna occupa memoria per la password e spazio sul disco. */
let running = false;
export async function exportModule(id: string, userId: number, choice: { groups: GroupId[]; password: string }, signal: AbortSignal): Promise<ExportedFile> {
  if (choice.groups.includes('accesso') && !choice.password) throw new Error('accesso senza password sul file');
  if (running) throw new HttpError(409, 'È già in corso un\'esportazione: riprova quando è finita');
  running = true;
  const target = path.join(TEMP_DIR, `${crypto.randomBytes(12).toString('hex')}.tmp`);
  try {
    const { module, files } = programOf(id);
    // Letti tutti insieme: tra un gruppo e l'altro i dati non cambiano
    const groups = GROUP_IDS.filter((key) => choice.groups.includes(key)).map((key) => ({ key, ...GROUPS[key](id, userId) })).filter((g) => !isEmpty(g));
    const stored = groups.flatMap((g) => g.files);
    refuseTooLarge(sum(files) + sum(stored), files.length + stored.length + groups.length + 1);
    let missing = groups.reduce((n, g) => n + g.missing, 0);
    fs.mkdirSync(TEMP_DIR, { recursive: true, mode: 0o700 });
    await writeModuleFile(target, choice.password, { wattly: programVersion(), module }, signal, async (w) => {
      for (const f of files) if (!(await w.file(`programma/${f.label}`, f.from, f.label))) throw new HttpError(409, 'I file del modulo sono cambiati durante l\'esportazione: riprova');
      let n = 0;
      for (const f of stored) {
        const name = `file/${String(n + 1).padStart(6, '0')}`;
        if (!(await w.file(name, f.from, f.label))) { missing++; continue; }
        n++;
        for (const r of f.rows) r.file = name;
      }
      for (const g of groups) await w.text(`${g.key}.json`, JSON.stringify(g.data));
      return Object.fromEntries(groups.map((g) => [g.key, g.counts]));
    });
    return { path: target, name: `${id}-${module.version}.wattly-modulo`, groups: groups.map((g) => g.key), missing, unreadable: groups.reduce((n, g) => n + g.unreadable, 0), remove: () => remove(target) };
  } catch (e) {
    await remove(target);
    throw e;
  } finally { running = false; }
}
