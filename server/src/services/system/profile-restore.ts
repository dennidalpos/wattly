/**
 * Ripristino di un profilo (profile-file.ts): il file si carica, si apre, e solo dopo la conferma entra nel database, su un utente che c'è già o su uno
 * nuovo, mai su un Amministratore scelto da Wattly.
 *
 * Tutto in una transazione. «Unisci» aggiunge ciò che manca e non cambia ciò che c'è: ogni riga del file si abbina al massimo a una riga che c'era già prima
 * di cominciare, così ripetere il ripristino non fa doppioni e due righe simili del file non diventano una. I file prendono posto dentro la transazione e,
 * se non riesce, si tolgono; quelli dei dati sostituiti si tolgono solo dopo.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { Readable } from 'node:stream';
import { issueKeyParts } from '../../../../shared/src/issues.js';
import { inTransaction, PORTAL_FILES_DIR, sqlite, UPLOADS_DIR } from '../../db/connection.js';
import { hashPassword } from '../../db/init.js';
import { LATEST_VERSION } from '../../db/versions.js';
import { HttpError } from '../../middleware/auth.js';
import { safeFileType } from '../../middleware/security.js';
import { cleanFileName, freePath, planFileName, planSubdirs, usesOf } from '../files/folder-cleanup.js';
import { setAsideFiles } from '../files/removed-files.js';
import { realFileInside } from '../files/stored-files.js';
import { decryptFile, explained, needsPassword, saveUpload, unpackSingle } from '../modules/module-reader.js';
import { damaged } from '../modules/zip-reader.js';
import { loginSite } from '../portals/portal-accounts.js';
import { runBackup } from './backup.js';
import { loginTaken, usernameRule } from './logins.js';
import { baseProfileOfRole, roleIdBySlug } from './permissions.js';
import { all, countsOf, dataColumns, earningKeyParts, payloadSchema, PROFILE_KIND, PROFILE_USER_COLS, type ProfileCounts, type ProfilePayload, removeQuietly, type Row, TEMP_DIR } from './profile-file.js';
import { encryptSecret } from './secrets.js';

const EXPIRES_MS = 30 * 60_000;

// ---- Il file caricato ----

interface Session { code: string; userId: number; dir: string; busy: boolean; expires?: NodeJS.Timeout; payload?: ProfilePayload }
let current: Session | null = null;

async function discard(s: Session): Promise<void> {
  clearTimeout(s.expires);
  if (current === s) current = null;
  await removeQuietly(s.dir);
}

function sessionOf(code: string, userId: number): Session {
  const s = current;
  if (!s || s.code !== code || s.userId !== userId) throw new HttpError(410, 'Questa importazione del profilo è scaduta: scegli di nuovo il file');
  if (s.busy) throw new HttpError(409, 'È già in corso un\'operazione sul profilo: riprova tra poco');
  return s;
}

/** Tiene occupata l'importazione finché `run` non ha finito, poi ricomincia il tempo per decidere. */
async function working<T>(s: Session, run: () => Promise<T>): Promise<T> {
  s.busy = true;
  clearTimeout(s.expires);
  try { return await run(); } finally {
    s.busy = false;
    if (current === s) s.expires = setTimeout(() => { void discard(s); }, EXPIRES_MS).unref();
  }
}

export async function receiveProfile(userId: number, source: Readable, declared: number, signal: AbortSignal): Promise<{ code: string; locked: boolean }> {
  const before = current;
  if (before && (before.busy || before.userId !== userId)) throw new HttpError(409, 'È già in corso un\'importazione del profilo: riprova tra poco');
  const code = crypto.randomBytes(16).toString('hex');
  const s: Session = { code, userId, dir: path.join(TEMP_DIR, code), busy: false };
  current = s;
  return working(s, async () => {
    try {
      if (before) await discard(before);
      fs.mkdirSync(s.dir, { recursive: true, mode: 0o700 });
      const uploaded = path.join(s.dir, 'caricato');
      await saveUpload(source, uploaded, declared, signal);
      return { code, locked: await needsPassword(uploaded, PROFILE_KIND.magic) };
    } catch (e) {
      await discard(s);
      throw explained(e);
    }
  });
}

export async function cancelProfileImport(userId: number, code: string): Promise<void> {
  const s = current;
  if (s && s.code === code && s.userId === userId && !s.busy) await discard(s);
}

export interface ProfilePreview {
  code: string;
  originalUser: { username: string | null; email: string | null; fullName: string; roleName: string };
  /** Il ruolo che avrebbe un utente nuovo */
  newRole: string;
  createdAt: string;
  counts: ProfileCounts;
  matchedUserId: number | null;
  defaultMode: 'existing' | 'create';
  users: Array<{ id: number; fullName: string; username: string | null; email: string | null; role: string }>;
}

const roleName = (id: number) => String(all('SELECT name FROM roles WHERE id = ?', id)[0].name);

/** Il ruolo per un utente nuovo: quello del file se qui c'è. Amministratore mai: chi scrive un file si darebbe tutti i permessi. */
function newRole(slug: string): { id: number; asInFile: boolean } {
  const id = roleIdBySlug(slug);
  return id && baseProfileOfRole(id) !== 'admin' ? { id, asInFile: true } : { id: roleIdBySlug('agent')!, asInFile: false };
}

/** La stessa persona qui: stesso nome utente, poi stessa email, poi stesso nome se è di uno solo. Un Amministratore solo per il profilo di un Amministratore. */
function matchingUser(u: ProfilePayload['user'], users: ProfilePreview['users']): number | null {
  const same = (a: unknown, b: unknown) => typeof a === 'string' && a.trim() !== '' && a.trim().toLowerCase() === String(b ?? '').trim().toLowerCase();
  const possible = users.filter((x) => x.role !== 'admin' || u.roleSlug === 'admin');
  const named = users.filter((x) => same(u.full_name, x.fullName));
  return (possible.find((x) => same(u.username, x.username)) ?? possible.find((x) => same(u.email, x.email)) ?? (named.length === 1 ? possible.find((x) => x === named[0]) : undefined))?.id ?? null;
}

/** I dati nella forma attesa: un file scritto o cambiato da altri si rifiuta qui, prima di toccare il database. */
function checkedPayload(data: unknown, files: Set<string>): ProfilePayload {
  if (Number((data as { dbVersion?: unknown } | null)?.dbVersion) > LATEST_VERSION) throw new HttpError(400, 'Questo file è di una versione più nuova di Wattly: aggiorna Wattly, poi riprova');
  const parsed = payloadSchema.safeParse(data);
  if (!parsed.success) throw damaged('profilo');
  const p = parsed.data;
  const named = [...p.mandates.flatMap((m) => m.files), ...p.clients.flatMap((c) => c.media), ...p.commissionPlans, ...p.earningsEntries].map((x) => x.file);
  if (named.some((f) => f && !files.has(f))) throw damaged('file');
  try { for (const x of p.preferences) JSON.parse(x.valueJson); } catch { throw damaged('preferenze'); }
  return p;
}

export async function openProfile(userId: number, code: string, password: string, signal: AbortSignal): Promise<ProfilePreview> {
  const s = sessionOf(code, userId);
  if (s.payload) throw new HttpError(410, 'Questa importazione del profilo è scaduta: scegli di nuovo il file');
  return working(s, async () => {
    const [uploaded, clear] = [path.join(s.dir, 'caricato'), path.join(s.dir, 'aperto')];
    try {
      const locked = await needsPassword(uploaded, PROFILE_KIND.magic);
      if (locked && !password) throw new HttpError(400, 'Questo file ha una password: scrivila', { field: 'filePassword' });
      if (locked) await decryptFile(uploaded, clear, password, signal);
      const { data, files } = await unpackSingle(locked ? clear : uploaded, 'profile.json', s.dir, signal);
      const payload = checkedPayload(data, files);
      s.payload = payload;
      await Promise.all([removeQuietly(clear), removeQuietly(uploaded)]);
      const users = all('SELECT id, full_name AS fullName, username, email, role FROM users ORDER BY active DESC, full_name, id') as unknown as ProfilePreview['users'];
      const { username, email, full_name: fullName, roleName: originalRole } = payload.user;
      const matchedUserId = matchingUser(payload.user, users);
      return {
        code, createdAt: payload.createdAt, counts: countsOf(payload), matchedUserId, users,
        originalUser: { username: username ? String(username) : null, email: email ? String(email) : null, fullName: String(fullName || username || ''), roleName: originalRole },
        newRole: roleName(newRole(payload.user.roleSlug).id),
        defaultMode: matchedUserId === null ? 'create' : 'existing'
      };
    } catch (e) {
      if (e instanceof HttpError && e.details?.field === 'filePassword') await removeQuietly(clear);
      else await discard(s);
      throw explained(e);
    }
  });
}

// ---- Scrittura ----

const columns = new Map<string, Set<string>>();
/** `data` viene dal file: valgono solo le colonne che contengono dati. I riferimenti ad altre righe li decide chi chiama, in `links`. */
function insert(table: string, data: Row, links: Row): number {
  const known = columns.get(table) ?? dataColumns(table);
  columns.set(table, known);
  const values = { ...Object.fromEntries(Object.entries(data).filter(([k]) => known.has(k))), ...links };
  const keys = Object.keys(values);
  return Number(sqlite.prepare(`INSERT INTO ${table} (${keys.join(', ')}) VALUES (${keys.map(() => '?').join(', ')})`).run(...(Object.values(values).map((v) => v ?? null) as never[])).lastInsertRowid);
}

type Key = (r: Row) => string | null;
/** Righe uguali in queste colonne sono la stessa riga. Senza un valore nella prima non si può dire. */
const by = (...cols: string[]): Key => (r) => {
  const values = cols.map((c) => String(r[c] ?? '').replace(/\s+/g, '').toUpperCase());
  return values[0] ? JSON.stringify(values) : null;
};
/** Per ogni riga del file, quella che c'è già: al massimo una ciascuna, provando le chiavi in ordine su tutte le righe. */
function pair(rows: Row[], here: Row[], ...keys: Key[]): Array<number | null> {
  const out: Array<number | null> = rows.map(() => null);
  const taken = new Set<number>();
  for (const key of keys) {
    const free = new Map<string, number[]>();
    for (const h of here) {
      const k = taken.has(Number(h.id)) ? null : key(h);
      if (k) free.set(k, [...(free.get(k) ?? []), Number(h.id)]);
    }
    rows.forEach((r, i) => {
      const k = out[i] === null ? key(r) : null;
      const id = k ? free.get(k)?.shift() : undefined;
      if (id !== undefined) { out[i] = id; taken.add(id); }
    });
  }
  return out;
}

/** Trova fornitori, agenzie e portali con i nomi del file; ciò che qui non c'è si dice una volta. */
function finder(warnings: Set<string>) {
  const index = (sql: string) => new Map(all(sql).map((r) => [String(r.name).trim().toLowerCase(), Number(r.id)]));
  const named = (map: Map<string, number>, missing: (name: string) => string) => (name: string | null): number | null => {
    if (!name) return null;
    const id = map.get(name.trim().toLowerCase());
    if (id === undefined) warnings.add(missing(name));
    return id ?? null;
  };
  const portals = all('SELECT id, slug, adapter, base_url, config_json FROM portals');
  return {
    supplier: named(index('SELECT id, slug AS name FROM suppliers'), (n) => `Fornitore «${n}» non presente: mandati e pratiche restano senza fornitore, e i suoi piani non entrano`),
    agency: named(index('SELECT id, name FROM agencies'), (n) => `Agenzia «${n}» non presente: il mandato resta senza agenzia`),
    /** Stesso tipo e stesso nome breve; con un altro nome solo se di quel tipo ce n'è uno: tra due non si sceglie a caso */
    portal(p: { portalSlug: string; portalAdapter: string }): Row | null {
      const same = portals.filter((x) => x.adapter === p.portalAdapter);
      const found = same.find((x) => String(x.slug).toLowerCase() === p.portalSlug.toLowerCase()) ?? (same.length === 1 ? same[0] : undefined);
      if (!found) warnings.add(`Portale «${p.portalSlug}» non presente: accesso, pratiche e piani del portale non ripristinati`);
      return found ?? null;
    }
  };
}

export interface ProfileRestoreChoices {
  mode: 'existing' | 'create';
  targetUserId?: number | null;
  newUsername?: string;
  newPassword?: string;
  strategy: 'merge' | 'replace';
}
export interface ProfileRestoreResult { targetUserId: number; targetName: string; createdUser: boolean; restored: ProfileCounts; warnings: string[] }

/** Le scelte, prima di chiedere la password: un errore qui non deve costare un tentativo. */
function checkedTarget(payload: ProfilePayload, choices: ProfileRestoreChoices): { username: string; password: string } | { id: number; name: string } {
  if (choices.mode === 'existing') {
    const u = choices.targetUserId ? all('SELECT id, full_name AS name FROM users WHERE id = ?', choices.targetUserId)[0] : undefined;
    if (!u) throw new HttpError(400, 'Seleziona un utente esistente valido', { field: 'targetUserId' });
    return { id: Number(u.id), name: String(u.name) };
  }
  const username = usernameRule.safeParse(choices.newUsername || payload.user.username || '');
  if (!username.success) throw new HttpError(400, username.error.issues[0].message, { field: 'newUsername' });
  if (loginTaken(username.data)) throw new HttpError(409, 'Esiste già un utente con questo username: scegli «Utente esistente» o un altro username', { field: 'newUsername' });
  const password = String(choices.newPassword || '');
  if (password.length < 8) throw new HttpError(400, 'Password provvisoria di almeno 8 caratteri', { field: 'newPassword' });
  return { username: username.data, password };
}

function createUser(u: ProfilePayload['user'], username: string, password: string, warnings: Set<string>): { id: number; name: string } {
  const wanted = String(u.email ?? '').trim().toLowerCase();
  const email = wanted && !loginTaken(wanted) ? wanted : null;
  if (wanted && !email) warnings.add(`Email «${wanted}» già in uso da un altro utente: omessa sul nuovo profilo`);
  const role = newRole(u.roleSlug);
  if (!role.asInFile) warnings.add(`Il ruolo «${u.roleName}» non si può dare da un file: il nuovo utente è un Agente`);
  const data = Object.fromEntries(PROFILE_USER_COLS.filter((c) => c in u).map((c) => [c, u[c]]));
  const name = String(u.full_name || username);
  const id = insert('users', data, {
    username, email, full_name: name, password_hash: hashPassword(password), must_change_password: 1, role: baseProfileOfRole(role.id), role_id: role.id,
    own_clients: u.own_clients === 0 ? 0 : 1, active: 1, created_at: new Date().toISOString()
  });
  return { id, name };
}

/** Toglie i dati di una persona, dentro la transazione. Restituisce i loro file, da togliere solo quando è andata a buon fine. */
function clearUser(userId: number): { uploads: string[]; plans: string[] } {
  const paths = (sql: string) => all(sql, userId).map((r) => String(r.p));
  const out = {
    uploads: [
      ...paths('SELECT stored_path AS p FROM media_files WHERE client_id IN (SELECT id FROM clients WHERE assigned_agent_id = ?)'),
      ...paths('SELECT stored_path AS p FROM record_files WHERE mandate_id IN (SELECT id FROM agent_mandates WHERE user_id = ?)'),
      ...paths('SELECT attachment_path AS p FROM earnings_entries WHERE user_id = ? AND attachment_path IS NOT NULL')
    ],
    plans: paths('SELECT DISTINCT pdf_path AS p FROM commission_plans WHERE user_id = ? AND pdf_path IS NOT NULL')
  };
  for (const [table, column] of [['user_preferences', 'user_id'], ['commission_statements', 'user_id'], ['earnings_entries', 'user_id'], ['commission_plans', 'user_id'], ['portal_contracts', 'user_id'], ['portal_accounts', 'user_id'], ['clients', 'assigned_agent_id'], ['agent_mandates', 'user_id']]) {
    sqlite.prepare(`DELETE FROM ${table} WHERE ${column} = ?`).run(userId);
  }
  return out;
}

/** Aggiunge a `userId` ciò che nel file c'è e qui manca. `place` mette al suo posto un file dell'archivio e ne dà il percorso. */
function addProfile(payload: ProfilePayload, userId: number, warnings: Set<string>, place: (base: string, entry: string | null, subdirs: string[], name: string) => string | null): ProfileCounts {
  const now = new Date().toISOString();
  const find = finder(warnings);
  const added = countsOf({ ...payload, preferences: [], mandates: [], clients: [], portalAccounts: [], portalContracts: [], commissionPlans: [], earningsEntries: [], commissionStatements: [] });

  const preference = sqlite.prepare('INSERT INTO user_preferences (user_id, pref_key, value_json, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(user_id, pref_key) DO NOTHING');
  for (const p of payload.preferences) added.preferences += Number(preference.run(userId, p.key, p.valueJson, now).changes);

  /** Aggiunge le righe di `list` che mancano sotto un cliente o un mandato, abbinate con `key`. */
  const addMissing = <T extends { row: Row }>(table: string, parent: Row, list: T[], keys: Key[], links: (x: T) => Row | null = () => ({})): number => {
    const [column, id] = Object.entries(parent)[0];
    const known = pair(list.map((x) => x.row), all(`SELECT * FROM ${table} WHERE ${column} = ? ORDER BY id`, id), ...keys);
    let n = 0;
    list.forEach((x, i) => {
      const more = known[i] === null ? links(x) : null;
      if (more) { insert(table, x.row, { ...parent, ...more }); n++; }
    });
    return n;
  };
  const document = (f: ProfilePayload['mandates'][number]['files'][number]) => ({
    category: f.category, original_name: f.originalName, mime_type: safeFileType(f.originalName).type, size_bytes: f.sizeBytes, expiry_date: f.expiryDate, notes: f.notes, created_at: f.createdAt
  });
  const SAME_FILE = [by('original_name', 'size_bytes')];

  // Mandati
  const mandateRows = payload.mandates.map((m) => ({
    kind: m.kind, agent_code: m.agentCode, start_date: m.startDate, end_date: m.endDate, status: m.status, notes: m.notes, created_at: now, updated_at: now, supplier_id: find.supplier(m.supplierSlug), agency_id: find.agency(m.agencyName)
  }));
  const owner = ['kind', 'supplier_id', 'agency_id', 'start_date'];
  const knownMandates = pair(mandateRows, all('SELECT * FROM agent_mandates WHERE user_id = ? ORDER BY id', userId), by(...owner, 'agent_code'), by(...owner));
  const mandateIds = new Map<number, number>();
  payload.mandates.forEach((m, i) => {
    const r = mandateRows[i];
    const id = knownMandates[i] ?? insert('agent_mandates', r, { user_id: userId, supplier_id: r.supplier_id, agency_id: r.agency_id });
    if (knownMandates[i] === null) added.mandates++;
    mandateIds.set(m.ref, id);
    const parent = { mandate_id: id };
    const withSupplier = <T extends { supplierSlug: string | null }>(list: T[], line: (x: T) => Row) => list.map((x) => ({ row: { ...line(x), supplier_id: find.supplier(x.supplierSlug) } as Row }));
    const link = (x: { row: Row }) => ({ supplier_id: x.row.supplier_id });
    addMissing('mandate_codes', parent, withSupplier(m.codes, (c) => ({ code: c.code, notes: c.notes, created_at: c.createdAt })), [by('code', 'supplier_id')], link);
    // Livello e compenso di qui vincono: nel file potrebbero essere quelli di prima
    addMissing('mandate_levels', parent, withSupplier(m.levels, (l) => ({ level: l.level, valid_from: l.validFrom, created_at: l.createdAt })), [(x) => JSON.stringify([x.supplier_id, x.valid_from ?? null])], link);
    addMissing('mandate_plans', parent, withSupplier(m.plans, (p) => ({
      client_type: p.clientType, commodity: p.commodity, offer_name: p.offerName, level: p.level, amount: p.amount, valid_from: p.validFrom, valid_to: p.validTo, notes: p.notes, created_at: p.createdAt, updated_at: p.updatedAt
    })), [by('supplier_id', 'client_type', 'commodity', 'offer_name', 'level', 'valid_from')], (x) => (x.row.supplier_id ? link(x) : null));
    added.mandateFiles += addMissing('record_files', parent, m.files.filter((f) => f.file).map((f) => ({ row: document(f) as Row, f })), SAME_FILE,
      ({ f }) => ({ stored_path: place(UPLOADS_DIR, f.file, ['mandati', String(id)], cleanFileName(f.originalName)), uploaded_by_user_id: userId }));
  });

  // Clienti, con tutto ciò che contengono
  const knownClients = pair(payload.clients.map((c) => c.data), all('SELECT * FROM clients WHERE assigned_agent_id = ? ORDER BY id', userId),
    by('created_at', 'display_name', 'client_type'), by('codice_fiscale', 'client_type'), by('partita_iva', 'client_type'));
  const clientIds = new Map<number, number>();
  const contractIds = new Map<string, number>();
  const contractAt = (client: number | null, contract: number | null) => contractIds.get(`${client}|${contract}`) ?? null;
  const acceptIssue = sqlite.prepare('INSERT OR IGNORE INTO accepted_issues (client_id, issue_key, user_id, accepted_at) VALUES (?, ?, ?, ?)');
  payload.clients.forEach((c, i) => {
    const id = knownClients[i] ?? insert('clients', c.data, { assigned_agent_id: userId, consenso_marketing_fornitore_id: find.supplier(c.marketingSupplierSlug) });
    if (knownClients[i] === null) added.clients++;
    clientIds.set(c.ref, id);
    const parent = { client_id: id };
    const here = (table: string) => all(`SELECT * FROM ${table} WHERE client_id = ? ORDER BY id`, id);

    const knownSupplies = pair(c.supplyPoints.map((x) => x.data), here('supply_points'), by('code'), by('created_at', 'commodity'));
    const supplyIds = new Map(c.supplyPoints.map((x, j) => {
      if (knownSupplies[j] === null) added.supplyPoints++;
      return [x.ref, knownSupplies[j] ?? insert('supply_points', x.data, parent)];
    }));
    const knownContracts = pair(c.contracts.map((x) => x.data), here('contracts'), by('crm_contract_code'), by('created_at', 'commodity'));
    c.contracts.forEach((k, j) => {
      if (knownContracts[j] === null) added.contracts++;
      contractIds.set(`${c.ref}|${k.ref}`, knownContracts[j] ?? insert('contracts', k.data, {
        ...parent, assigned_agent_id: userId, supply_point_id: supplyIds.get(k.spRef!), supplier_id: find.supplier(k.supplierSlug), mandate_id: mandateIds.get(k.mandateRef!)
      }));
    });
    const about = (x: { spRef: number | null; contractRef: number | null }) => ({ supply_point_id: supplyIds.get(x.spRef!), contract_id: contractAt(c.ref, x.contractRef) });

    addMissing('timeline_events', parent, c.timelineEvents.map((e) => ({ e, row: {
      event_date: e.eventDate, event_type: e.eventType, supplier_name: e.supplierName, offer_cte: e.offerCte, title: e.title, description: e.description, document_ref: e.documentRef, outcome: e.outcome, created_at: e.createdAt
    } as Row })), [by('created_at', 'event_type', 'event_date', 'title')], ({ e }) => ({ ...about(e), created_by_user_id: userId }));
    // Al massimo un richiamo aperto per cliente: se qui ce n'è già uno resta quello, e quello del file entra come fatto
    const contactOf = (n: number | null) => {
      const e = n ? c.timelineEvents[n - 1] : undefined;
      return e ? all('SELECT id FROM timeline_events WHERE client_id = ? AND created_at = ? AND event_type = ? AND event_date = ? AND title = ? LIMIT 1', id, e.createdAt, e.eventType, e.eventDate, e.title)[0]?.id : null;
    };
    addMissing('callbacks', parent, c.callbacks.map((r) => ({ r, row: { due_date: r.dueDate, created_at: r.createdAt } as Row })), [by('created_at', 'due_date')], ({ r }) => {
      const open = !r.doneAt && !all('SELECT 1 FROM callbacks WHERE client_id = ? AND done_at IS NULL', id).length;
      return { contract_id: contractAt(c.ref, r.contractRef), event_id: contactOf(r.eventRef), created_by: userId, done_at: open ? null : r.doneAt ?? now, done_by: open ? null : userId };
    });
    added.mediaFiles += addMissing('media_files', parent, c.media.filter((m) => m.file).map((m) => ({ m, row: { ...document(m), issue_date: m.issueDate } as Row })), SAME_FILE,
      ({ m }) => ({ ...about(m), stored_path: place(UPLOADS_DIR, m.file, [String(id)], cleanFileName(m.originalName)), uploaded_by_user_id: userId }));

    // La chiave di un avviso accettato ha dentro un id: con quello di prima tacerebbe un avviso di altri
    for (const a of c.acceptedIssues) {
      const k = issueKeyParts(a.issueKey);
      if (!k || k.code === 'clienteDoppio') continue;
      const only = (ids: number[]) => (ids.length === 1 ? ids[0] : undefined);
      const target = k.area === 'cliente' ? id
        : k.area === 'utenza' ? (a.ref ? supplyIds.get(a.ref) : only([...supplyIds.values()]))
          : a.ref ? contractAt(c.ref, a.ref) : only(c.contracts.map((x) => contractAt(c.ref, x.ref)!));
      if (target) acceptIssue.run(id, `${k.code}:${target}:${k.detail}`, userId, a.acceptedAt);
    }
  });

  // Portali
  for (const a of payload.portalAccounts) {
    const portal = find.portal(a);
    if (!portal) continue;
    const site = loginSite(portal as { base_url: string; config_json: string });
    const trusted = site !== '' && site === a.site;
    if (a.password && !trusted) warnings.add(`Password del portale «${a.portalSlug}» non ripristinata: indirizzo diverso`);
    if (all('SELECT 1 FROM portal_accounts WHERE user_id = ? AND portal_id = ?', userId, portal.id).length) continue;
    const secret = trusted && a.password ? encryptSecret(a.password) : null;
    insert('portal_accounts', { username: a.username, secret_enc: secret, auto_sync: secret && a.autoSync ? 1 : 0, portal_display_name: a.portalDisplayName, created_at: now, updated_at: now }, { user_id: userId, portal_id: portal.id });
    added.portalAccounts++;
  }
  const lines = new Set(all('SELECT portal_id, line_key FROM portal_contracts WHERE user_id = ?', userId).map((r) => `${r.portal_id}|${r.line_key}`));
  for (const r of payload.portalContracts) {
    const portal = find.portal(r);
    const key = `${portal?.id}|${r.data.line_key}`;
    if (!portal || lines.has(key)) continue;
    lines.add(key);
    insert('portal_contracts', r.data, {
      user_id: userId, portal_id: portal.id, client_id: clientIds.get(r.clientRef!), contract_id: contractAt(r.clientRef, r.contractRef), check_contract_id: contractAt(r.checkClientRef, r.checkContractRef)
    });
    added.portalContracts++;
  }
  // Il piano di un gestore si scarica tutto insieme: se qui c'è, è quello buono, e le voci dei due non si mescolano
  const plans = new Set(all('SELECT DISTINCT portal_id, gestore FROM commission_plans WHERE user_id = ?', userId).map((r) => `${r.portal_id}|${r.gestore}`));
  const pdfs = new Map<string, string | null>();
  for (const p of payload.commissionPlans) {
    const portal = find.portal(p);
    if (!portal || plans.has(`${portal.id}|${p.data.gestore}`)) continue;
    const pdf = `${portal.id}|${p.file}`;
    if (!pdfs.has(pdf)) pdfs.set(pdf, place(PORTAL_FILES_DIR, p.file, planSubdirs(String(portal.slug), userId), planFileName(String(p.data.gestore))));
    insert('commission_plans', p.data, { user_id: userId, portal_id: portal.id, pdf_path: pdfs.get(pdf) });
    added.commissionPlans++;
  }

  // Registro compensi ed estratti conto trimestrali (#230)
  // Con l'id di prima la chiave parlerebbe di un altro mandato: un compenso diverso sembrerebbe già registrato, e la proposta giusta tornerebbe
  const earnings = payload.earningsEntries.map((e) => {
    const k = earningKeyParts(e.data.source_key);
    if (!k) return e;
    const s = e.source;
    const id = k.kind === 'm' ? mandateIds.get((s?.mandateRef ?? e.mandateRef)!)
      : k.kind === 'o:a' ? s?.agencyName && find.agency(s.agencyName)
        : s?.portalSlug && s.portalAdapter && find.portal({ portalSlug: s.portalSlug, portalAdapter: s.portalAdapter })?.id;
    return { ...e, data: { ...e.data, source_key: id ? `${k.kind}:${String(id)}:${k.period}` : null } };
  });
  const existingEarnings = all('SELECT * FROM earnings_entries WHERE user_id = ? ORDER BY id', userId);
  const knownEarnings = pair(
    earnings.map((e) => e.data),
    existingEarnings,
    by('source_key'),
    by('collection_date', 'doc_number', 'principal_name'),
    by('created_at', 'principal_name', 'net_amount')
  );
  earnings.forEach((e, i) => {
    if (knownEarnings[i] !== null) return;
    const storedPath = e.file
      ? place(UPLOADS_DIR, e.file, ['compensi', String(userId)], cleanFileName(String(e.data.attachment_name || 'allegato')))
      : null;
    insert(
      'earnings_entries',
      {
        ...e.data,
        attachment_name: storedPath ? e.data.attachment_name : null,
        attachment_mime: storedPath ? e.data.attachment_mime : null,
        attachment_size: storedPath ? e.data.attachment_size : null
      },
      {
        user_id: userId,
        mandate_id: e.mandateRef ? mandateIds.get(e.mandateRef) ?? null : null,
        attachment_path: storedPath
      }
    );
    added.earningsEntries++;
  });
  const insStmt = sqlite.prepare(
    `INSERT OR IGNORE INTO commission_statements (user_id, mandate_id, year, quarter, statement_amount, statement_date, payment_due_date, notes, created_at, updated_at)
     VALUES (?,?,?,?,?,?,?,?,?,?)`
  );
  for (const s of payload.commissionStatements) {
    const mandateId = mandateIds.get(s.mandateRef);
    if (!mandateId) continue;
    added.commissionStatements += Number(
      insStmt.run(userId, mandateId, s.year, s.quarter, s.statementAmount, s.statementDate, s.paymentDueDate, s.notes, s.createdAt, s.updatedAt).changes
    );
  }
  return added;
}

export async function confirmProfileRestore(actorUserId: number, code: string, choices: ProfileRestoreChoices, askPassword: () => void): Promise<ProfileRestoreResult> {
  const s = sessionOf(code, actorUserId);
  const { payload } = s;
  if (!payload) throw new HttpError(410, 'Questa importazione del profilo è scaduta: scegli di nuovo il file');
  const target = checkedTarget(payload, choices);
  askPassword();
  return working(s, async () => {
    const placed: string[] = [];
    // Un secondo nome, non una copia: è immediato e non occupa altro spazio. Quello provvisorio poi se ne va
    const place = (base: string, entry: string | null, subdirs: string[], name: string): string | null => {
      if (!entry) return null;
      const from = path.join(s.dir, ...entry.split('/'));
      const rel = freePath(subdirs, name, (r) => !fs.existsSync(path.join(base, r)));
      const to = path.join(base, rel);
      fs.mkdirSync(path.dirname(to), { recursive: true });
      placed.push(to);
      try { fs.linkSync(from, to); } catch { fs.copyFileSync(from, to); }
      return rel;
    };
    try {
      const saved = runBackup('prima di ripristinare un profilo');
      if (!saved.ok) throw new HttpError(500, `La copia di sicurezza non è riuscita, quindi non si ripristina nulla: ${saved.error}`);
      const warnings = new Set<string>();
      const lost = [
        ...payload.mandates.flatMap((m) => m.files),
        ...payload.clients.flatMap((c) => c.media),
        ...payload.earningsEntries.filter((e) => e.data.attachment_name)
      ].filter((f) => !f.file).length;
      if (lost) warnings.add(`Allegati che mancavano già quando il profilo è stato esportato: ${lost}`);
      const { user, restored, old } = inTransaction(() => {
        const user_ = 'id' in target ? target : createUser(payload.user, target.username, target.password, warnings);
        const old_ = 'id' in target && choices.strategy === 'replace' ? clearUser(user_.id) : null;
        return { user: user_, old: old_, restored: addProfile(payload, user_.id, warnings, place) };
      });
      if (old) {
        setAsideFiles(old.uploads);
        for (const p of old.plans) {
          const f = usesOf('portale', p) ? null : realFileInside(PORTAL_FILES_DIR, p);
          if (f) try { fs.rmSync(f.at, { force: true }); } catch (e) { console.error('[Profili] PDF del piano di prima non eliminato:', (e as Error).message); }
        }
      }
      return { targetUserId: user.id, targetName: user.name, createdUser: !('id' in target), restored, warnings: [...warnings] };
    } catch (e) {
      for (const f of placed) {
        try { fs.rmSync(f, { force: true }); fs.rmdirSync(path.dirname(f)); } catch { /* cartella con altri file */ }
      }
      // Un valore che il database non accetta: il file l'ha scritto altro
      throw /constraint failed|datatype mismatch/i.test((e as Error).message) && !(e instanceof HttpError) ? damaged('valori') : explained(e);
    } finally { await discard(s); }
  });
}
