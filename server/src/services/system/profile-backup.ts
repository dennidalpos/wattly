/**
 * Esportazione e ripristino di un intero profilo utente (`.wattly-profilo`).
 * Mentre il backup globale (`backup.ts`) fotografa l'intera app, questo archivio permette a un agente
 * (o all'Amministratore) di esportare un singolo profilo completo — dati anagrafici, preferenze, mandati,
 * codici, livelli, piani, clienti, forniture, pratiche, timeline, allegati, righe e piani portale —
 * e all'Amministratore di ripristinarlo riassegnandolo ESATTAMENTE a quell'agente (esistente o creato),
 * mai assegnando silenziosamente i dati ad Admin.
 *
 * I file estratti finiscono sempre nell'alberatura canonica pulita di `data/`:
 *   - allegati cliente: `uploads/<clientId>/<file>`
 *   - documenti mandato: `uploads/mandati/<mandateId>/<file>`
 *   - PDF piani provvigionali: `portale/<portalSlug>/<userId>/provvigioni/<file>`
 */
import crypto from 'node:crypto';
import { once } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { ZipArchive } from 'archiver';
import { DATA_DIR, inTransaction, PORTAL_FILES_DIR, sqlite, UPLOADS_DIR } from '../../db/connection.js';
import { hashPassword } from '../../db/init.js';
import { HttpError } from '../../middleware/auth.js';
import { cleanFileName, planFileName, planSubdirs, safeSegment } from '../files/folder-cleanup.js';
import { realFileInside } from '../files/stored-files.js';
import { deriveKey, HEADER_BYTES, MAX_BYTES, refuseTooLarge, TAG_BYTES } from '../modules/module-file.js';
import { damaged, ZipReader } from '../modules/zip-reader.js';
import { loginSite } from '../portals/portal-accounts.js';
import { runBackup } from './backup.js';
import { baseProfileOfRole, roleIdBySlug } from './permissions.js';
import { decryptSecret, encryptSecret } from './secrets.js';
import { safeFileType } from '../../middleware/security.js';

const FORMAT = 1;
const MAGIC = 'WATTLYPR';
const SCRYPT = { log2N: 17, r: 8, p: 1 };
const TEMP_DIR = path.join(DATA_DIR, 'provvisori', 'profili');
const MAX_UPLOAD = MAX_BYTES + 64 * 1024 ** 2;
const EXPIRES_MS = 30 * 60_000;

type Row = Record<string, unknown>;

const PROFILE_USER_COLS = [
  'username', 'email', 'full_name', 'nome', 'cognome', 'ragione_sociale', 'codice_fiscale',
  'vat_number', 'pec', 'phone', 'cellulare', 'birth_date', 'birth_place', 'birth_prov',
  'indirizzo_via', 'indirizzo_civ', 'indirizzo_cap', 'indirizzo_comune', 'indirizzo_prov',
  'iban', 'enasarco', 'notes', 'own_clients'
] as const;

const all = (sql: string, ...params: unknown[]): Row[] => sqlite.prepare(sql).all(...(params as never[])) as Row[];
const getOne = (sql: string, ...params: unknown[]): Row | undefined => sqlite.prepare(sql).get(...(params as never[])) as Row | undefined;
const tableCols = (table: string): Set<string> => new Set(all(`PRAGMA table_info(${table})`).map((c) => String(c.name)));
const pick = (row: Row, cols: readonly string[]): Row => Object.fromEntries(cols.filter((c) => c in row).map((c) => [c, row[c] ?? null]));
const removeQuietly = (p: string) => fs.promises.rm(p, { recursive: true, force: true, maxRetries: 5, retryDelay: 150 }).catch(() => undefined);

export interface ProfileCounts {
  clients: number;
  supplyPoints: number;
  contracts: number;
  mediaFiles: number;
  mandates: number;
  mandateFiles: number;
  portalAccounts: number;
  portalContracts: number;
  commissionPlans: number;
  preferences: number;
}

export interface ExportedProfileResult {
  path: string;
  name: string;
  counts: ProfileCounts;
  remove(): Promise<void>;
}

interface StoredFileRef { from: string; entry: string; label: string }

function cleanBaseName(s: string): string {
  return safeSegment(s, 'profilo');
}

async function sealStream(password: string): Promise<(source: AsyncIterable<Buffer>) => AsyncGenerator<Buffer>> {
  const [salt, iv] = [crypto.randomBytes(16), crypto.randomBytes(12)];
  const header = Buffer.concat([Buffer.from(MAGIC, 'latin1'), Buffer.from([FORMAT, SCRYPT.log2N, SCRYPT.r, SCRYPT.p]), salt, iv]);
  const key = await deriveKey(password, salt, SCRYPT);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv).setAAD(header);
  return async function* seal(source) {
    yield header;
    for await (const chunk of source) yield cipher.update(chunk);
    yield Buffer.concat([cipher.final(), cipher.getAuthTag()]);
  };
}

/** Esporta un singolo profilo completo in un file `.wattly-profilo`. */
export async function exportProfile(
  targetUserId: number,
  opts: { includePortalPassword: boolean; filePassword: string },
  signal: AbortSignal
): Promise<ExportedProfileResult> {
  if (opts.includePortalPassword && opts.filePassword.length < 10) {
    throw new HttpError(400, 'Per includere le password dei portali serve una password del file di almeno 10 caratteri', { field: 'filePassword' });
  }
  const userRow = getOne('SELECT u.*, r.slug as role_slug, r.name as role_name FROM users u LEFT JOIN roles r ON r.id = u.role_id WHERE u.id = ?', targetUserId);
  if (!userRow) throw new HttpError(404, 'Utente non trovato');

  const supplierSlugById = new Map(all('SELECT id, slug FROM suppliers').map((s) => [Number(s.id), String(s.slug)]));
  const agencyNameById = new Map(all('SELECT id, name FROM agencies').map((a) => [Number(a.id), String(a.name)]));
  const portalById = new Map(all('SELECT id, slug, adapter, name, base_url, config_json FROM portals').map((p) => [Number(p.id), p]));

  const storedFiles: StoredFileRef[] = [];
  const registerFile = (baseDir: string, storedPath: unknown, label: string): string | null => {
    const f = realFileInside(baseDir, typeof storedPath === 'string' ? storedPath : null);
    if (!f) return null;
    const entry = `file/${String(storedFiles.length + 1).padStart(6, '0')}`;
    storedFiles.push({ from: f.real, entry, label });
    return entry;
  };

  // Preferenze
  const preferences = all('SELECT pref_key, value_json FROM user_preferences WHERE user_id = ? ORDER BY pref_key', targetUserId)
    .map((r) => ({ key: String(r.pref_key), valueJson: String(r.value_json) }));

  // Mandati + codici + livelli + piani + documenti
  const mandateRows = all('SELECT * FROM agent_mandates WHERE user_id = ? ORDER BY id', targetUserId);
  const mandateRefById = new Map<number, number>();
  const mandates = mandateRows.map((m, idx) => {
    const id = Number(m.id);
    const ref = idx + 1;
    mandateRefById.set(id, ref);
    return {
      ref,
      kind: String(m.kind),
      supplierSlug: m.supplier_id ? supplierSlugById.get(Number(m.supplier_id)) ?? null : null,
      agencyName: m.agency_id ? agencyNameById.get(Number(m.agency_id)) ?? null : null,
      agentCode: m.agent_code ?? null,
      startDate: m.start_date ?? null,
      endDate: m.end_date ?? null,
      status: String(m.status),
      notes: m.notes ?? null,
      codes: all('SELECT supplier_id, code, notes, created_at FROM mandate_codes WHERE mandate_id = ? ORDER BY id', id).map((c) => ({
        supplierSlug: c.supplier_id ? supplierSlugById.get(Number(c.supplier_id)) ?? null : null,
        code: String(c.code),
        notes: c.notes ?? null,
        createdAt: String(c.created_at)
      })),
      levels: all('SELECT supplier_id, level, valid_from, created_at FROM mandate_levels WHERE mandate_id = ? ORDER BY id', id).map((l) => ({
        supplierSlug: l.supplier_id ? supplierSlugById.get(Number(l.supplier_id)) ?? null : null,
        level: String(l.level),
        validFrom: l.valid_from ?? null,
        createdAt: String(l.created_at)
      })),
      plans: all('SELECT * FROM mandate_plans WHERE mandate_id = ? ORDER BY id', id).map((p) => ({
        supplierSlug: p.supplier_id ? supplierSlugById.get(Number(p.supplier_id)) ?? null : null,
        clientType: p.client_type ?? null,
        commodity: p.commodity ?? null,
        offerName: p.offer_name ?? null,
        level: p.level ?? null,
        amount: Number(p.amount),
        validFrom: p.valid_from ?? null,
        validTo: p.valid_to ?? null,
        notes: p.notes ?? null,
        createdAt: String(p.created_at),
        updatedAt: String(p.updated_at)
      })),
      files: all('SELECT * FROM record_files WHERE mandate_id = ? ORDER BY id', id).map((f) => ({
        category: String(f.category),
        originalName: String(f.original_name),
        mimeType: String(f.mime_type),
        sizeBytes: Number(f.size_bytes || 0),
        expiryDate: f.expiry_date ?? null,
        notes: f.notes ?? null,
        createdAt: String(f.created_at),
        file: registerFile(UPLOADS_DIR, f.stored_path, String(f.original_name))
      }))
    };
  });

  // Clienti + forniture + pratiche + timeline + segnalazioni accettate + allegati
  const clientCols = [...tableCols('clients')].filter((c) => !['id', 'assigned_agent_id', 'consenso_marketing_fornitore_id'].includes(c));
  const spCols = [...tableCols('supply_points')].filter((c) => !['id', 'client_id'].includes(c));
  const contractCols = [...tableCols('contracts')].filter((c) => !['id', 'client_id', 'supply_point_id', 'assigned_agent_id', 'supplier_id', 'mandate_id'].includes(c));

  const clientRows = all('SELECT * FROM clients WHERE assigned_agent_id = ? ORDER BY id', targetUserId);
  const clientRefById = new Map<number, number>();
  const spRefById = new Map<number, number>();
  const contractRefById = new Map<number, number>();

  let totalSp = 0;
  let totalContracts = 0;
  let totalMedia = 0;

  const clientsData = clientRows.map((c, cIdx) => {
    const cid = Number(c.id);
    const cRef = cIdx + 1;
    clientRefById.set(cid, cRef);
    const supplyPoints = all('SELECT * FROM supply_points WHERE client_id = ? ORDER BY id', cid).map((sp, sIdx) => {
      const spRef = sIdx + 1;
      spRefById.set(Number(sp.id), spRef);
      totalSp++;
      return { ref: spRef, data: pick(sp, spCols) };
    });
    const contracts = all('SELECT * FROM contracts WHERE client_id = ? ORDER BY id', cid).map((ct, kIdx) => {
      const kRef = kIdx + 1;
      contractRefById.set(Number(ct.id), kRef);
      totalContracts++;
      return {
        ref: kRef,
        spRef: ct.supply_point_id ? spRefById.get(Number(ct.supply_point_id)) ?? null : null,
        supplierSlug: ct.supplier_id ? supplierSlugById.get(Number(ct.supplier_id)) ?? null : null,
        mandateRef: ct.mandate_id ? mandateRefById.get(Number(ct.mandate_id)) ?? null : null,
        data: pick(ct, contractCols)
      };
    });
    const timelineEvents = all('SELECT * FROM timeline_events WHERE client_id = ? ORDER BY id', cid).map((ev) => ({
      spRef: ev.supply_point_id ? spRefById.get(Number(ev.supply_point_id)) ?? null : null,
      contractRef: ev.contract_id ? contractRefById.get(Number(ev.contract_id)) ?? null : null,
      eventDate: String(ev.event_date),
      eventType: String(ev.event_type),
      supplierName: ev.supplier_name ?? null,
      offerCte: ev.offer_cte ?? null,
      title: String(ev.title),
      description: ev.description ?? null,
      documentRef: ev.document_ref ?? null,
      createdAt: String(ev.created_at)
    }));
    const acceptedIssues = all('SELECT issue_key, accepted_at FROM accepted_issues WHERE client_id = ?', cid).map((ai) => ({
      issueKey: String(ai.issue_key),
      acceptedAt: String(ai.accepted_at)
    }));
    const media = all('SELECT * FROM media_files WHERE client_id = ? ORDER BY id', cid).map((mf) => {
      totalMedia++;
      return {
        spRef: mf.supply_point_id ? spRefById.get(Number(mf.supply_point_id)) ?? null : null,
        contractRef: mf.contract_id ? contractRefById.get(Number(mf.contract_id)) ?? null : null,
        category: String(mf.category),
        originalName: String(mf.original_name),
        mimeType: String(mf.mime_type),
        sizeBytes: Number(mf.size_bytes || 0),
        issueDate: mf.issue_date ?? null,
        expiryDate: mf.expiry_date ?? null,
        notes: mf.notes ?? null,
        createdAt: String(mf.created_at),
        file: registerFile(UPLOADS_DIR, mf.stored_path, String(mf.original_name))
      };
    });
    return {
      ref: cRef,
      marketingSupplierSlug: c.consenso_marketing_fornitore_id ? supplierSlugById.get(Number(c.consenso_marketing_fornitore_id)) ?? null : null,
      data: pick(c, clientCols),
      supplyPoints,
      contracts,
      timelineEvents,
      acceptedIssues,
      media
    };
  });

  // Dati portale dell'utente
  const portalAccounts = all('SELECT * FROM portal_accounts WHERE user_id = ? ORDER BY id', targetUserId).flatMap((pa) => {
    const portal = portalById.get(Number(pa.portal_id));
    if (!portal) return [];
    const password = opts.includePortalPassword ? decryptSecret(pa.secret_enc as string | null) : null;
    return [{
      portalSlug: String(portal.slug),
      portalAdapter: String(portal.adapter),
      site: loginSite(portal as { base_url: string; config_json: string }),
      username: String(pa.username || ''),
      autoSync: Boolean(pa.auto_sync && password),
      portalDisplayName: pa.portal_display_name ?? null,
      password
    }];
  });

  const pcCols = [...tableCols('portal_contracts')].filter((c) => !['id', 'portal_id', 'user_id', 'contract_id', 'client_id', 'check_contract_id'].includes(c));
  const portalContracts = all('SELECT * FROM portal_contracts WHERE user_id = ? ORDER BY id', targetUserId).flatMap((pc) => {
    const portal = portalById.get(Number(pc.portal_id));
    if (!portal) return [];
    return [{
      portalSlug: String(portal.slug),
      portalAdapter: String(portal.adapter),
      clientRef: pc.client_id ? clientRefById.get(Number(pc.client_id)) ?? null : null,
      contractRef: pc.contract_id ? contractRefById.get(Number(pc.contract_id)) ?? null : null,
      data: pick(pc, pcCols)
    }];
  });

  const cpCols = [...tableCols('commission_plans')].filter((c) => !['id', 'portal_id', 'user_id', 'pdf_path'].includes(c));
  const commissionPlans = all('SELECT * FROM commission_plans WHERE user_id = ? ORDER BY id', targetUserId).flatMap((cp) => {
    const portal = portalById.get(Number(cp.portal_id));
    if (!portal) return [];
    return [{
      portalSlug: String(portal.slug),
      portalAdapter: String(portal.adapter),
      data: pick(cp, cpCols),
      file: registerFile(PORTAL_FILES_DIR, cp.pdf_path, `Provvigioni_${String(cp.gestore)}.pdf`)
    }];
  });

  const counts: ProfileCounts = {
    clients: clientsData.length,
    supplyPoints: totalSp,
    contracts: totalContracts,
    mediaFiles: totalMedia,
    mandates: mandates.length,
    mandateFiles: mandates.reduce((n, m) => n + m.files.length, 0),
    portalAccounts: portalAccounts.length,
    portalContracts: portalContracts.length,
    commissionPlans: commissionPlans.length,
    preferences: preferences.length
  };

  const userPayload: Row & { roleSlug: string; roleName: string } = {
    ...pick(userRow, PROFILE_USER_COLS),
    roleSlug: String(userRow.role_slug || userRow.role || 'agent'),
    roleName: String(userRow.role_name || userRow.role || 'Agente')
  };

  const payload = {
    format: FORMAT,
    createdAt: new Date().toISOString(),
    user: userPayload,
    preferences,
    mandates,
    clients: clientsData,
    portalAccounts,
    portalContracts,
    commissionPlans
  };

  const payloadBytes = Buffer.from(JSON.stringify(payload), 'utf8');
  const approxFilesBytes = storedFiles.reduce((n, f) => {
    try { return n + fs.statSync(f.from).size; } catch { return n; }
  }, 0);
  refuseTooLarge(payloadBytes.length + approxFilesBytes, storedFiles.length + 2);

  fs.mkdirSync(TEMP_DIR, { recursive: true, mode: 0o700 });
  const target = path.join(TEMP_DIR, `${crypto.randomBytes(12).toString('hex')}.tmp`);
  const stop = new AbortController();
  const zip = new ZipArchive({ zlib: { level: 6 } });
  const seal = opts.filePassword ? await sealStream(opts.filePassword) : null;
  const out = fs.createWriteStream(target, { flags: 'wx', mode: 0o600 });
  const written = seal
    ? pipeline(zip, seal, out, { signal: AbortSignal.any([signal, stop.signal]) })
    : pipeline(zip, out, { signal: AbortSignal.any([signal, stop.signal]) });
  written.catch(() => {});
  zip.on('error', () => {});

  const filesList: Array<{ name: string; bytes: number; sha256: string }> = [];
  let totalBytes = 0;

  async function addEntry(name: string, content: AsyncIterable<Buffer> | Buffer[]): Promise<void> {
    refuseTooLarge(totalBytes, filesList.length + 1);
    const hash = crypto.createHash('sha256');
    let bytes = 0;
    const source = Readable.from((async function* measured() {
      for await (const chunk of content) {
        hash.update(chunk);
        bytes += chunk.length;
        refuseTooLarge(totalBytes + bytes, 0);
        yield chunk;
      }
    })(), { objectMode: false });
    try {
      const stopped = new Promise<never>((_, reject) => { source.once('error', reject); });
      const done = Promise.race([once(zip, 'entry'), stopped, written]);
      zip.append(source, { name });
      await done;
    } finally { source.destroy(); }
    totalBytes += bytes;
    filesList.push({ name, bytes, sha256: hash.digest('hex') });
  }

  try {
    await addEntry('profile.json', [payloadBytes]);
    for (const f of storedFiles) {
      const handle = await fs.promises.open(f.from, 'r');
      const stream = handle.createReadStream();
      stream.once('error', () => {});
      try { await addEntry(f.entry, stream); } finally { stream.destroy(); }
    }
    await addEntry('elenco.json', [Buffer.from(JSON.stringify({
      format: FORMAT,
      createdAt: payload.createdAt,
      user: {
        username: payload.user.username,
        email: payload.user.email,
        fullName: payload.user.full_name,
        roleSlug: payload.user.roleSlug
      },
      counts,
      files: filesList
    }))]);
    await Promise.all([zip.finalize(), written]);
  } catch (e) {
    stop.abort();
    await written.catch(() => {});
    await removeQuietly(target);
    throw e;
  }

  const label = cleanBaseName(String(userRow.username || userRow.full_name || `utente_${targetUserId}`));
  const day = new Date().toISOString().slice(0, 10);
  return {
    path: target,
    name: `profilo_${label}_${day}.wattly-profilo`,
    counts,
    remove: () => removeQuietly(target)
  };
}

// ---- Importazione / Ripristino di un singolo profilo ----

interface ProfilePayload {
  format: number;
  createdAt: string;
  user: Row & { roleSlug: string; roleName: string };
  preferences: Array<{ key: string; valueJson: string }>;
  mandates: Array<{
    ref: number; kind: string; supplierSlug: string | null; agencyName: string | null;
    agentCode: string | null; startDate: string | null; endDate: string | null; status: string; notes: string | null;
    codes: Array<{ supplierSlug: string | null; code: string; notes: string | null; createdAt: string }>;
    levels: Array<{ supplierSlug: string | null; level: string; validFrom: string | null; createdAt: string }>;
    plans: Array<{ supplierSlug: string | null; clientType: string | null; commodity: string | null; offerName: string | null; level: string | null; amount: number; validFrom: string | null; validTo: string | null; notes: string | null; createdAt: string; updatedAt: string }>;
    files: Array<{ category: string; originalName: string; mimeType: string; sizeBytes: number; expiryDate: string | null; notes: string | null; createdAt: string; file: string | null }>;
  }>;
  clients: Array<{
    ref: number; marketingSupplierSlug: string | null; data: Row;
    supplyPoints: Array<{ ref: number; data: Row }>;
    contracts: Array<{ ref: number; spRef: number | null; supplierSlug: string | null; mandateRef: number | null; data: Row }>;
    timelineEvents: Array<{ spRef: number | null; contractRef: number | null; eventDate: string; eventType: string; supplierName: string | null; offerCte: string | null; title: string; description: string | null; documentRef: string | null; createdAt: string }>;
    acceptedIssues: Array<{ issueKey: string; acceptedAt: string }>;
    media: Array<{ spRef: number | null; contractRef: number | null; category: string; originalName: string; mimeType: string; sizeBytes: number; issueDate: string | null; expiryDate: string | null; notes: string | null; createdAt: string; file: string | null }>;
  }>;
  portalAccounts: Array<{ portalSlug: string; portalAdapter: string; site: string; username: string; autoSync: boolean; portalDisplayName: string | null; password: string | null }>;
  portalContracts: Array<{ portalSlug: string; portalAdapter: string; clientRef: number | null; contractRef: number | null; data: Row }>;
  commissionPlans: Array<{ portalSlug: string; portalAdapter: string; data: Row; file: string | null }>;
}

export interface ProfilePreview {
  code: string;
  originalUser: { username: string | null; email: string | null; fullName: string; roleSlug: string; roleName: string };
  createdAt: string;
  counts: ProfileCounts;
  matchedUserId: number | null;
  defaultMode: 'existing' | 'create';
  users: Array<{ id: number; fullName: string; username: string | null; email: string | null; role: string }>;
}

interface ProfileSession {
  code: string;
  userId: number;
  dir: string;
  busy: boolean;
  expires?: NodeJS.Timeout;
  payload?: ProfilePayload;
  counts?: ProfileCounts;
}
let currentSession: ProfileSession | null = null;

async function discardSession(s: ProfileSession): Promise<void> {
  clearTimeout(s.expires);
  if (currentSession === s) currentSession = null;
  await removeQuietly(s.dir);
}

function requireSession(code: string, userId: number): ProfileSession {
  const s = currentSession;
  if (!s || s.code !== code || s.userId !== userId) throw new HttpError(410, 'Questa importazione del profilo è scaduta: scegli di nuovo il file');
  if (s.busy) throw new HttpError(409, 'È già in corso un\'operazione sul profilo: riprova tra poco');
  return s;
}

async function needsProfilePassword(file: string): Promise<boolean> {
  const handle = await fs.promises.open(file, 'r');
  try {
    const { buffer, bytesRead } = await handle.read(Buffer.alloc(HEADER_BYTES), 0, HEADER_BYTES, 0);
    if (bytesRead === HEADER_BYTES && buffer.toString('latin1', 0, MAGIC.length) === MAGIC) {
      if (buffer[8] !== FORMAT) throw new HttpError(400, 'Questo file profilo è di una versione più nuova di Wattly: aggiorna Wattly, poi riprova');
      return true;
    }
    if (bytesRead < 4 || buffer.readUInt32LE(0) !== 0x04034b50) throw damaged('formato');
    return false;
  } finally { await handle.close(); }
}

async function decryptProfile(source: string, target: string, password: string, signal: AbortSignal): Promise<void> {
  const { size } = await fs.promises.stat(source);
  if (size < HEADER_BYTES + TAG_BYTES) throw damaged('troncato');
  const handle = await fs.promises.open(source, 'r');
  const [header, tag] = [Buffer.alloc(HEADER_BYTES), Buffer.alloc(TAG_BYTES)];
  try {
    await handle.read(header, 0, HEADER_BYTES, 0);
    await handle.read(tag, 0, TAG_BYTES, size - TAG_BYTES);
  } finally { await handle.close(); }
  const cost = { log2N: header[9], r: header[10], p: header[11] };
  if (cost.log2N < 14 || cost.log2N > 17 || cost.r !== 8 || cost.p !== 1) throw damaged('scrypt');
  const key = await deriveKey(password, header.subarray(12, 28), cost);
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, header.subarray(28, 40), { authTagLength: TAG_BYTES }).setAAD(header).setAuthTag(tag);
  try {
    await pipeline(fs.createReadStream(source, { start: HEADER_BYTES, end: size - TAG_BYTES - 1 }), decipher, fs.createWriteStream(target, { flags: 'wx', mode: 0o600 }), { signal });
  } catch (e) {
    if (signal.aborted || (e as NodeJS.ErrnoException).syscall) throw e;
    throw new HttpError(400, 'La password del file è sbagliata, oppure il file è rovinato', { field: 'filePassword' });
  }
}

export async function receiveProfile(userId: number, source: Readable, declared: number, signal: AbortSignal): Promise<{ code: string; locked: boolean }> {
  if (declared > MAX_UPLOAD) throw new HttpError(413, 'File o dati troppo grandi');
  const before = currentSession;
  if (before && (before.busy || before.userId !== userId)) throw new HttpError(409, 'È già in corso un\'importazione del profilo: riprova tra poco');
  const code = crypto.randomBytes(16).toString('hex');
  const dir = path.join(TEMP_DIR, code);
  const s: ProfileSession = { code, userId, dir, busy: true };
  currentSession = s;
  try {
    if (before) await discardSession(before);
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    const uploaded = path.join(dir, 'caricato');
    let bytes = 0;
    const limit = new Transform({ transform(piece: Buffer, _enc, done) {
      bytes += piece.length;
      if (bytes > MAX_UPLOAD) done(new HttpError(413, 'File o dati troppo grandi')); else done(null, piece);
    } });
    await pipeline(source, limit, fs.createWriteStream(uploaded, { flags: 'wx', mode: 0o600 }), { signal });
    const locked = await needsProfilePassword(uploaded);
    s.busy = false;
    s.expires = setTimeout(() => { void discardSession(s); }, EXPIRES_MS).unref();
    return { code, locked };
  } catch (e) {
    await discardSession(s);
    throw e;
  }
}

export async function cancelProfileImport(userId: number, code: string): Promise<void> {
  const s = currentSession;
  if (s && s.code === code && s.userId === userId && !s.busy) await discardSession(s);
}

function matchExistingUser(u: ProfilePayload['user']): number | null {
  const users = all('SELECT id, username, email, full_name FROM users ORDER BY active DESC, id');
  const username = typeof u.username === 'string' ? u.username.trim().toLowerCase() : '';
  if (username) {
    const found = users.find((x) => typeof x.username === 'string' && x.username.trim().toLowerCase() === username);
    if (found) return Number(found.id);
  }
  const email = typeof u.email === 'string' ? u.email.trim().toLowerCase() : '';
  if (email) {
    const found = users.find((x) => typeof x.email === 'string' && x.email.trim().toLowerCase() === email);
    if (found) return Number(found.id);
  }
  const fullName = typeof u.full_name === 'string' ? u.full_name.trim().toLowerCase() : '';
  if (fullName) {
    const matches = users.filter((x) => String(x.full_name || '').trim().toLowerCase() === fullName);
    if (matches.length === 1) return Number(matches[0].id);
  }
  return null;
}

export async function openProfile(userId: number, code: string, password: string, signal: AbortSignal): Promise<ProfilePreview> {
  const s = requireSession(code, userId);
  if (s.payload) throw new HttpError(410, 'Questa importazione del profilo è scaduta: scegli di nuovo il file');
  s.busy = true;
  clearTimeout(s.expires);
  const uploaded = path.join(s.dir, 'caricato');
  const clear = path.join(s.dir, 'aperto');
  try {
    const locked = await needsProfilePassword(uploaded);
    if (locked && !password) throw new HttpError(400, 'Questo file ha una password: scrivila', { field: 'filePassword' });
    if (locked) await decryptProfile(uploaded, clear, password, signal);
    const zip = await ZipReader.open(locked ? clear : uploaded);
    try {
      const listEntry = zip.entries.get('elenco.json');
      const profileEntry = zip.entries.get('profile.json');
      if (!listEntry || !profileEntry || zip.last !== 'elenco.json') throw damaged('elenco');
      const list = JSON.parse((await zip.buffer(listEntry, 16 * 1024 ** 2)).toString('utf8')) as {
        format: number;
        counts: ProfileCounts;
        files: Array<{ name: string; bytes: number; sha256: string }>;
      };
      if (list.format > FORMAT) throw new HttpError(400, 'Questo file profilo è di una versione più nuova di Wattly: aggiorna Wattly, poi riprova');
      const hashes = new Map(list.files.map((f) => [f.name, f.sha256]));
      const profileBuf = await zip.buffer(profileEntry, 64 * 1024 ** 2);
      if (crypto.createHash('sha256').update(profileBuf).digest('hex') !== hashes.get('profile.json')) throw damaged('impronta');
      const payload = JSON.parse(profileBuf.toString('utf8')) as ProfilePayload;
      if (payload.format !== FORMAT || !payload.user) throw damaged('profilo');
      for (const e of zip.entries.values()) {
        if (e === listEntry || e === profileEntry) continue;
        if (!/^file\/\d{6}$/.test(e.name)) throw damaged('voce sconosciuta');
        signal.throwIfAborted();
        const target = path.join(s.dir, ...e.name.split('/'));
        await fs.promises.mkdir(path.dirname(target), { recursive: true });
        const hash = crypto.createHash('sha256');
        const out = await fs.promises.open(target, 'wx', 0o600);
        try {
          for await (const piece of zip.content(e)) { hash.update(piece); await out.writeFile(piece); }
          await out.sync();
        } finally { await out.close(); }
        if (hash.digest('hex') !== hashes.get(e.name)) throw damaged('impronta');
      }
      s.payload = payload;
      s.counts = list.counts;
      await Promise.all([removeQuietly(clear), removeQuietly(uploaded)]);
      const matchedUserId = matchExistingUser(payload.user);
      const users = all('SELECT id, full_name as fullName, username, email, role FROM users ORDER BY active DESC, full_name').map((u) => ({
        id: Number(u.id),
        fullName: String(u.fullName),
        username: u.username ? String(u.username) : null,
        email: u.email ? String(u.email) : null,
        role: String(u.role)
      }));
      return {
        code: s.code,
        originalUser: {
          username: payload.user.username ? String(payload.user.username) : null,
          email: payload.user.email ? String(payload.user.email) : null,
          fullName: String(payload.user.full_name || payload.user.username || 'Agente'),
          roleSlug: String(payload.user.roleSlug || 'agent'),
          roleName: String(payload.user.roleName || 'Agente')
        },
        createdAt: payload.createdAt,
        counts: list.counts,
        matchedUserId,
        // Mai assegnare silenziosamente ad Admin: se non c'è corrispondenza si propone di creare l'utente originale
        defaultMode: matchedUserId !== null ? 'existing' : 'create',
        users
      };
    } finally { await zip.close(); }
  } catch (e) {
    if (e instanceof HttpError && e.details?.field === 'filePassword') await removeQuietly(clear);
    else await discardSession(s);
    throw e;
  } finally {
    s.busy = false;
    if (currentSession === s) s.expires = setTimeout(() => { void discardSession(s); }, EXPIRES_MS).unref();
  }
}

function insertRow(table: string, data: Row, validCols: Set<string>): number {
  const keys = Object.keys(data).filter((k) => validCols.has(k));
  const sql = `INSERT INTO ${table} (${keys.join(', ')}) VALUES (${keys.map(() => '?').join(', ')})`;
  return Number(sqlite.prepare(sql).run(...(keys.map((k) => data[k] ?? null) as never[])).lastInsertRowid);
}

/** Copia un file estratto in una cartella canonica pulita dentro `baseDir`, restituendo il percorso relativo. */
function copyIntoCanonical(sessionDir: string, entry: string | null, baseDir: string, subdirs: string[], fileName: string): string | null {
  if (!entry) return null;
  const from = path.join(sessionDir, ...entry.split('/'));
  if (!fs.existsSync(from)) return null;
  const dir = path.join(baseDir, ...subdirs);
  fs.mkdirSync(dir, { recursive: true });
  const ext = path.extname(fileName);
  const stem = fileName.slice(0, fileName.length - ext.length) || 'file';
  for (let i = 1; i < 1000; i++) {
    const candidate = i === 1 ? fileName : `${stem}_${i}${ext}`;
    const target = path.join(dir, candidate);
    if (!fs.existsSync(target)) {
      fs.copyFileSync(from, target);
      return [...subdirs, candidate].join('/');
    }
  }
  throw new Error(`Troppi file con lo stesso nome: ${fileName}`);
}

export interface ProfileRestoreChoices {
  mode: 'existing' | 'create';
  targetUserId?: number | null;
  newUsername?: string;
  newPassword?: string;
  strategy: 'merge' | 'replace';
}

export interface ProfileRestoreResult {
  targetUserId: number;
  targetName: string;
  createdUser: boolean;
  restored: ProfileCounts;
  warnings: string[];
}

export async function confirmProfileRestore(
  actorUserId: number,
  code: string,
  choices: ProfileRestoreChoices,
  askPassword: () => void
): Promise<ProfileRestoreResult> {
  const s = requireSession(code, actorUserId);
  if (!s.payload) throw new HttpError(410, 'Questa importazione del profilo è scaduta: scegli di nuovo il file');
  const payload = s.payload;
  const warnings: string[] = [];

  // Validazione preliminare (senza consumare tentativi password)
  if (choices.mode === 'existing') {
    if (!choices.targetUserId || !getOne('SELECT id FROM users WHERE id = ?', choices.targetUserId)) {
      throw new HttpError(400, 'Seleziona un utente esistente valido', { field: 'targetUserId' });
    }
  } else {
    const uname = String(choices.newUsername || payload.user.username || '').trim().toLowerCase();
    if (!/^[a-z0-9._-]{3,40}$/.test(uname)) {
      throw new HttpError(400, 'Username: 3-40 caratteri tra lettere, numeri, punto, trattino', { field: 'newUsername' });
    }
    if (getOne('SELECT id FROM users WHERE username = ?', uname)) {
      throw new HttpError(409, 'Esiste già un utente con questo username: scegli «Utente esistente» o un altro username', { field: 'newUsername' });
    }
    const pwd = String(choices.newPassword || '');
    if (pwd.length < 8) {
      throw new HttpError(400, 'Password provvisoria di almeno 8 caratteri', { field: 'newPassword' });
    }
  }

  askPassword();
  const saved = runBackup('prima di ripristinare un profilo');
  if (!saved.ok) throw new HttpError(500, `La copia di sicurezza non è riuscita, quindi non si ripristina nulla: ${saved.error}`);

  s.busy = true;
  clearTimeout(s.expires);
  try {
    const restored: ProfileCounts = {
      clients: 0, supplyPoints: 0, contracts: 0, mediaFiles: 0, mandates: 0, mandateFiles: 0,
      portalAccounts: 0, portalContracts: 0, commissionPlans: 0, preferences: 0
    };

    let targetUserId = 0;
    let targetName = '';
    let createdUser = false;

    const clientCols = tableCols('clients');
    const spCols = tableCols('supply_points');
    const contractCols = tableCols('contracts');
    const pcCols = tableCols('portal_contracts');
    const cpCols = tableCols('commission_plans');
    const supplierIdBySlug = new Map(all('SELECT id, LOWER(slug) as slug FROM suppliers').map((r) => [String(r.slug), Number(r.id)]));
    const agencyIdByName = new Map(all('SELECT id, LOWER(name) as name FROM agencies').map((r) => [String(r.name), Number(r.id)]));
    const portals = all('SELECT id, LOWER(slug) as slug, adapter, base_url, config_json FROM portals');
    const findPortal = (slug: string, adapter: string) =>
      portals.find((p) => String(p.slug) === slug.toLowerCase()) ?? portals.find((p) => String(p.adapter) === adapter);

    inTransaction(() => {
      const now = new Date().toISOString();
      if (choices.mode === 'create') {
        const uname = String(choices.newUsername || payload.user.username || '').trim().toLowerCase();
        const emailRaw = typeof payload.user.email === 'string' && payload.user.email.trim() ? payload.user.email.trim().toLowerCase() : null;
        const email = emailRaw && !getOne('SELECT id FROM users WHERE email = ?', emailRaw) ? emailRaw : null;
        if (emailRaw && !email) warnings.push(`Email «${emailRaw}» già in uso da un altro utente: omessa sul nuovo profilo`);
        const roleId = roleIdBySlug(payload.user.roleSlug) ?? roleIdBySlug('agent')!;
        const baseRole = baseProfileOfRole(roleId);
        const userInsertData: Row = {
          ...pick(payload.user, PROFILE_USER_COLS),
          username: uname,
          email,
          full_name: String(payload.user.full_name || uname),
          password_hash: hashPassword(String(choices.newPassword)),
          must_change_password: 1,
          role: baseRole,
          role_id: roleId,
          active: 1,
          created_at: now
        };
        targetUserId = insertRow('users', userInsertData, tableCols('users'));
        targetName = String(userInsertData.full_name);
        createdUser = true;
      } else {
        targetUserId = Number(choices.targetUserId);
        const u = getOne('SELECT full_name FROM users WHERE id = ?', targetUserId)!;
        targetName = String(u.full_name);
      }

      if (choices.strategy === 'replace' && !createdUser) {
        sqlite.prepare('DELETE FROM user_preferences WHERE user_id = ?').run(targetUserId);
        sqlite.prepare('DELETE FROM commission_plans WHERE user_id = ?').run(targetUserId);
        sqlite.prepare('DELETE FROM portal_contracts WHERE user_id = ?').run(targetUserId);
        sqlite.prepare('DELETE FROM portal_accounts WHERE user_id = ?').run(targetUserId);
        sqlite.prepare('DELETE FROM clients WHERE assigned_agent_id = ?').run(targetUserId);
        sqlite.prepare('DELETE FROM agent_mandates WHERE user_id = ?').run(targetUserId);
      }

      // 1. Preferenze
      for (const pref of payload.preferences) {
        sqlite.prepare(
          `INSERT INTO user_preferences (user_id, pref_key, value_json, updated_at) VALUES (?, ?, ?, ?)
           ON CONFLICT(user_id, pref_key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at`
        ).run(targetUserId, pref.key, pref.valueJson, now);
        restored.preferences++;
      }

      // 2. Mandati
      const mandateIdByRef = new Map<number, number>();
      for (const m of payload.mandates) {
        const supId = m.supplierSlug ? supplierIdBySlug.get(m.supplierSlug.toLowerCase()) ?? null : null;
        const agId = m.agencyName ? agencyIdByName.get(m.agencyName.toLowerCase()) ?? null : null;
        if (choices.strategy === 'merge') {
          const existing = getOne(
            'SELECT id FROM agent_mandates WHERE user_id = ? AND kind = ? AND supplier_id IS ? AND agency_id IS ?',
            targetUserId, m.kind, supId, agId
          );
          if (existing) { mandateIdByRef.set(m.ref, Number(existing.id)); continue; }
        }
        const mId = Number(sqlite.prepare(
          'INSERT INTO agent_mandates (user_id, kind, supplier_id, agency_id, agent_code, start_date, end_date, status, notes, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)'
        ).run(targetUserId, m.kind, supId, agId, m.agentCode, m.startDate, m.endDate, m.status, m.notes, now, now).lastInsertRowid);
        mandateIdByRef.set(m.ref, mId);
        restored.mandates++;
        for (const c of m.codes) {
          const cSup = c.supplierSlug ? supplierIdBySlug.get(c.supplierSlug.toLowerCase()) ?? null : null;
          sqlite.prepare('INSERT INTO mandate_codes (mandate_id, supplier_id, code, notes, created_at) VALUES (?,?,?,?,?)')
            .run(mId, cSup, c.code, c.notes, c.createdAt || now);
        }
        for (const l of m.levels) {
          const lSup = l.supplierSlug ? supplierIdBySlug.get(l.supplierSlug.toLowerCase()) ?? null : null;
          sqlite.prepare('INSERT INTO mandate_levels (mandate_id, supplier_id, level, valid_from, created_at) VALUES (?,?,?,?,?)')
            .run(mId, lSup, l.level, l.validFrom, l.createdAt || now);
        }
        for (const p of m.plans) {
          const pSup = p.supplierSlug ? supplierIdBySlug.get(p.supplierSlug.toLowerCase()) ?? null : null;
          if (!pSup) continue;
          sqlite.prepare(
            'INSERT INTO mandate_plans (mandate_id, supplier_id, client_type, commodity, offer_name, level, amount, valid_from, valid_to, notes, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)'
          ).run(mId, pSup, p.clientType, p.commodity, p.offerName, p.level, p.amount, p.validFrom, p.validTo, p.notes, p.createdAt || now, p.updatedAt || now);
        }
        for (const f of m.files) {
          const rel = copyIntoCanonical(s.dir, f.file, UPLOADS_DIR, ['mandati', String(mId)], cleanFileName(f.originalName));
          if (!rel) continue;
          sqlite.prepare(
            'INSERT INTO record_files (mandate_id, agency_id, supplier_id, category, original_name, stored_path, mime_type, size_bytes, expiry_date, notes, uploaded_by_user_id, created_at) VALUES (?,NULL,NULL,?,?,?,?,?,?,?,?,?)'
          ).run(mId, f.category, f.originalName, rel, safeFileType(f.originalName).type, f.sizeBytes, f.expiryDate, f.notes, targetUserId, f.createdAt || now);
          restored.mandateFiles++;
        }
      }

      // 3. Clienti, forniture, pratiche, timeline, allegati
      const clientIdByRef = new Map<number, number>();
      const contractIdByRef = new Map<number, number>();

      for (const c of payload.clients) {
        let clientId: number | null = null;
        if (choices.strategy === 'merge') {
          const cf = typeof c.data.codice_fiscale === 'string' && c.data.codice_fiscale.trim() ? c.data.codice_fiscale.trim().toUpperCase() : '';
          const piva = typeof c.data.partita_iva === 'string' && c.data.partita_iva.trim() ? c.data.partita_iva.trim() : '';
          if (cf) {
            const found = getOne('SELECT id FROM clients WHERE assigned_agent_id = ? AND UPPER(codice_fiscale) = ? AND client_type = ?', targetUserId, cf, c.data.client_type || 'PRIVATE');
            if (found) clientId = Number(found.id);
          }
          if (!clientId && piva) {
            const found = getOne('SELECT id FROM clients WHERE assigned_agent_id = ? AND partita_iva = ?', targetUserId, piva);
            if (found) clientId = Number(found.id);
          }
        }
        const isNewClient = clientId === null;
        if (clientId === null) {
          const supMkt = c.marketingSupplierSlug ? supplierIdBySlug.get(c.marketingSupplierSlug.toLowerCase()) ?? null : null;
          clientId = insertRow('clients', {
            ...c.data,
            assigned_agent_id: targetUserId,
            consenso_marketing_fornitore_id: supMkt
          }, clientCols);
          restored.clients++;
        }
        clientIdByRef.set(c.ref, clientId);

        const spIdByRef = new Map<number, number>();
        for (const sp of c.supplyPoints) {
          const code = typeof sp.data.code === 'string' && sp.data.code.trim() ? sp.data.code.trim().toUpperCase() : '';
          let existingSp: Row | undefined;
          if (!isNewClient && code) {
            existingSp = getOne("SELECT id FROM supply_points WHERE client_id = ? AND UPPER(REPLACE(code, ' ', '')) = ?", clientId, code.replace(/\s+/g, ''));
          }
          if (existingSp) { spIdByRef.set(sp.ref, Number(existingSp.id)); continue; }
          const spId = insertRow('supply_points', { ...sp.data, client_id: clientId }, spCols);
          spIdByRef.set(sp.ref, spId);
          restored.supplyPoints++;
        }

        const localContractIdByRef = new Map<number, number>();
        for (const ct of c.contracts) {
          const crm = typeof ct.data.crm_contract_code === 'string' && ct.data.crm_contract_code.trim() ? ct.data.crm_contract_code.trim() : '';
          if (!isNewClient && crm) {
            const existingCt = getOne('SELECT id FROM contracts WHERE client_id = ? AND crm_contract_code = ?', clientId, crm);
            if (existingCt) {
              localContractIdByRef.set(ct.ref, Number(existingCt.id));
              contractIdByRef.set(ct.ref, Number(existingCt.id));
              continue;
            }
          }
          const supId = ct.supplierSlug ? supplierIdBySlug.get(ct.supplierSlug.toLowerCase()) ?? null : null;
          const mId = ct.mandateRef ? mandateIdByRef.get(ct.mandateRef) ?? null : null;
          const spId = ct.spRef ? spIdByRef.get(ct.spRef) ?? null : null;
          const ctId = insertRow('contracts', {
            ...ct.data,
            client_id: clientId,
            supply_point_id: spId,
            assigned_agent_id: targetUserId,
            supplier_id: supId,
            mandate_id: mId
          }, contractCols);
          localContractIdByRef.set(ct.ref, ctId);
          contractIdByRef.set(ct.ref, ctId);
          restored.contracts++;
        }

        if (isNewClient) {
          for (const ev of c.timelineEvents) {
            sqlite.prepare(
              'INSERT INTO timeline_events (client_id, supply_point_id, contract_id, event_date, event_type, supplier_name, offer_cte, title, description, document_ref, created_by_user_id, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)'
            ).run(
              clientId,
              ev.spRef ? spIdByRef.get(ev.spRef) ?? null : null,
              ev.contractRef ? localContractIdByRef.get(ev.contractRef) ?? null : null,
              ev.eventDate, ev.eventType, ev.supplierName, ev.offerCte, ev.title, ev.description, ev.documentRef, targetUserId, ev.createdAt || now
            );
          }
        }
        for (const ai of c.acceptedIssues) {
          sqlite.prepare('INSERT OR IGNORE INTO accepted_issues (client_id, issue_key, user_id, accepted_at) VALUES (?,?,?,?)')
            .run(clientId, ai.issueKey, targetUserId, ai.acceptedAt || now);
        }
        for (const mf of c.media) {
          if (!isNewClient) {
            const dup = getOne('SELECT id FROM media_files WHERE client_id = ? AND original_name = ? AND size_bytes = ? AND created_at = ?', clientId, mf.originalName, mf.sizeBytes, mf.createdAt);
            if (dup) continue;
          }
          const rel = copyIntoCanonical(s.dir, mf.file, UPLOADS_DIR, [String(clientId)], cleanFileName(mf.originalName));
          if (!rel) continue;
          sqlite.prepare(
            'INSERT INTO media_files (client_id, supply_point_id, contract_id, category, original_name, stored_path, mime_type, size_bytes, issue_date, expiry_date, notes, uploaded_by_user_id, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)'
          ).run(
            clientId,
            mf.spRef ? spIdByRef.get(mf.spRef) ?? null : null,
            mf.contractRef ? localContractIdByRef.get(mf.contractRef) ?? null : null,
            mf.category, mf.originalName, rel, safeFileType(mf.originalName).type, mf.sizeBytes, mf.issueDate, mf.expiryDate, mf.notes, targetUserId, mf.createdAt || now
          );
          restored.mediaFiles++;
        }
      }

      // 4. Accessi portale
      for (const pa of payload.portalAccounts) {
        const portal = findPortal(pa.portalSlug, pa.portalAdapter);
        if (!portal) { warnings.push(`Portale «${pa.portalSlug}» non presente: accesso non ripristinato`); continue; }
        const pId = Number(portal.id);
        const site = loginSite(portal as { base_url: string; config_json: string });
        const trusted = site !== '' && site === pa.site;
        const secretEnc = trusted && pa.password ? encryptSecret(pa.password) : null;
        if (pa.password && !trusted) warnings.push(`Password del portale «${pa.portalSlug}» non ripristinata: indirizzo diverso`);
        const existing = getOne('SELECT id FROM portal_accounts WHERE user_id = ? AND portal_id = ?', targetUserId, pId);
        if (existing) {
          sqlite.prepare('UPDATE portal_accounts SET username = ?, secret_enc = COALESCE(?, secret_enc), auto_sync = ?, portal_display_name = COALESCE(?, portal_display_name), updated_at = ? WHERE id = ?')
            .run(pa.username, secretEnc, secretEnc && pa.autoSync ? 1 : 0, pa.portalDisplayName, now, Number(existing.id));
        } else {
          sqlite.prepare('INSERT INTO portal_accounts (user_id, portal_id, username, secret_enc, auto_sync, portal_display_name, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?)')
            .run(targetUserId, pId, pa.username, secretEnc, secretEnc && pa.autoSync ? 1 : 0, pa.portalDisplayName, now, now);
        }
        restored.portalAccounts++;
      }

      // 5. Righe portale
      for (const pc of payload.portalContracts) {
        const portal = findPortal(pc.portalSlug, pc.portalAdapter);
        if (!portal) continue;
        const pId = Number(portal.id);
        const lineKey = String(pc.data.line_key || '');
        if (!lineKey) continue;
        const existing = getOne('SELECT id FROM portal_contracts WHERE portal_id = ? AND user_id = ? AND line_key = ?', pId, targetUserId, lineKey);
        if (existing && choices.strategy === 'merge') continue;
        insertRow('portal_contracts', {
          ...pc.data,
          portal_id: pId,
          user_id: targetUserId,
          client_id: pc.clientRef ? clientIdByRef.get(pc.clientRef) ?? null : null,
          contract_id: pc.contractRef ? contractIdByRef.get(pc.contractRef) ?? null : null
        }, pcCols);
        restored.portalContracts++;
      }

      // 6. Piani provvigionali portale + PDF in alberatura pulita
      const copiedPdfByEntry = new Map<string, string>();
      for (const cp of payload.commissionPlans) {
        const portal = findPortal(cp.portalSlug, cp.portalAdapter);
        if (!portal) continue;
        const pId = Number(portal.id);
        let pdfRel: string | null = null;
        if (cp.file) {
          const cached = copiedPdfByEntry.get(cp.file);
          if (cached) pdfRel = cached;
          else {
            const subdirs = planSubdirs(String(portal.slug), targetUserId);
            const rel = copyIntoCanonical(s.dir, cp.file, PORTAL_FILES_DIR, subdirs, planFileName(String(cp.data.gestore || 'fornitore')));
            if (rel) { copiedPdfByEntry.set(cp.file, rel); pdfRel = rel; }
          }
        }
        insertRow('commission_plans', {
          ...cp.data,
          portal_id: pId,
          user_id: targetUserId,
          pdf_path: pdfRel
        }, cpCols);
        restored.commissionPlans++;
      }
    });

    return { targetUserId, targetName, createdUser, restored, warnings };
  } finally {
    await discardSession(s);
  }
}
