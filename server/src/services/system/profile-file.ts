/**
 * File di un profilo, `profilo_<utente>_<giorno>.wattly-profilo`: tutto ciò che segue una persona, per portarlo su un altro PC o rimetterlo dov'era.
 * La forma è quella dei moduli (module-file.ts) con la sigla «WATTLYPR»: uno zip, cifrato se c'è una password, con `profile.json`, i `file/000001` e
 * `elenco.json`. Qui la forma dei dati e l'esportazione; il ripristino è in profile-restore.ts.
 *
 * Gli id del database non escono: ogni riga ha un `ref` valido solo nel file, e quello di forniture e pratiche riparte da 1 per ogni cliente. Fornitori,
 * agenzie e portali si ritrovano dal nome. L'impronta della password di accesso a Wattly non esce mai; le password dei portali solo con quella del file.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { isContactOutcome } from '../../../../shared/src/callbacks.js';
import { issueKeyParts } from '../../../../shared/src/issues.js';
import { DATA_DIR, PORTAL_FILES_DIR, sqlite, UPLOADS_DIR } from '../../db/connection.js';
import { LATEST_VERSION } from '../../db/versions.js';
import { HttpError } from '../../middleware/auth.js';
import { safeSegment } from '../files/folder-cleanup.js';
import { realFileInside } from '../files/stored-files.js';
import { type FileKind, FORMAT, refuseTooLarge, writeModuleFile } from '../modules/module-file.js';
import { GROUP_BYTES } from '../modules/module-reader.js';
import { loginSite } from '../portals/portal-accounts.js';
import { decryptSecret } from './secrets.js';

export const PROFILE_KIND: FileKind = { magic: 'WATTLYPR', tooLarge: 'Troppi dati per un file solo' };
export const TEMP_DIR = path.join(DATA_DIR, 'provvisori', 'profili');

export type Row = Record<string, unknown>;
export const all = (sql: string, ...params: unknown[]): Row[] => sqlite.prepare(sql).all(...(params as never[])) as Row[];
export const removeQuietly = (p: string) => fs.promises.rm(p, { recursive: true, force: true, maxRetries: 5, retryDelay: 150 }).catch((e: Error) => { console.error('[Profili] File provvisorio non eliminato:', e.message); });

/** Le note di un utente le scrive e le vede solo l'Amministratore. */
const ADMIN_COLS = ['notes'];
export const PROFILE_USER_COLS = [
  'username', 'email', 'full_name', 'nome', 'cognome', 'ragione_sociale', 'codice_fiscale', 'vat_number', 'pec', 'phone', 'cellulare', 'birth_date', 'birth_place', 'birth_prov',
  'indirizzo_via', 'indirizzo_civ', 'indirizzo_cap', 'indirizzo_comune', 'indirizzo_prov', 'iban', 'enasarco', 'own_clients',
  'agent_figure', 'subject_type', 'has_vat', 'tax_regime', 'sdi', 'ateco', 'mandate_scope', 'rea_number', 'rea_prov', 'scia_date', 'has_collaborators',
  'legal_form', 'legal_rep', 'company_kind', 'incarico_date', 'badge_number', 'badge_expiry', 'incaricato_mode', 'work_methods_json', ...ADMIN_COLS
];

/** Colonne che si possono portare da un database all'altro: senza l'id e senza i riferimenti ad altre righe, che qui sarebbero di qualcun altro. */
export function dataColumns(table: string): Set<string> {
  const refs = new Set(all(`PRAGMA foreign_key_list(${table})`).map((c) => String(c.from)));
  return new Set(all(`PRAGMA table_info(${table})`).map((c) => String(c.name)).filter((c) => c !== 'id' && !refs.has(c)));
}
/** La chiave della proposta da cui viene un compenso (services/contracts/earnings.ts), divisa attorno all'id. Null se non ne ha uno. */
export function earningKeyParts(key: unknown): { kind: 'm' | 'o:a' | 'o:p'; id: number; period: string } | null {
  const [, kind, id, period] = /^(m|o:a|o:p):(\d+):(.*)$/s.exec(String(key ?? '')) ?? [];
  return kind ? { kind: kind as 'm' | 'o:a' | 'o:p', id: Number(id), period } : null;
}
const pick = (row: Row, cols: Iterable<string>): Row => Object.fromEntries([...cols].filter((c) => c in row).map((c) => [c, row[c] ?? null]));

// ---- Forma dei dati ----

const text = z.string();
const some = z.string().nullish().transform((v) => v ?? null);
const ref = z.number().int().positive();
const refOrNone = ref.nullish().transform((v) => v ?? null);
const row = z.record(z.string(), z.union([z.string(), z.number(), z.null()]));
const file = z.string().regex(/^file\/\d{6}$/).nullish().transform((v) => v ?? null);
const size = z.number().int().min(0);
const portal = { portalSlug: text, portalAdapter: text };

export const payloadSchema = z.object({
  format: z.number().int(),
  /** Manca nei file delle prime versioni */
  dbVersion: z.number().int().optional(),
  createdAt: text,
  user: z.object({ roleSlug: text, roleName: text }).catchall(z.union([z.string(), z.number(), z.null()])),
  preferences: z.array(z.object({ key: text, valueJson: text })),
  mandates: z.array(z.object({
    ref, kind: text, supplierSlug: some, agencyName: some, agentCode: some, startDate: some, endDate: some, status: text, notes: some,
    codes: z.array(z.object({ supplierSlug: some, code: text, notes: some, createdAt: text })),
    levels: z.array(z.object({ supplierSlug: some, level: text, validFrom: some, createdAt: text })),
    plans: z.array(z.object({ supplierSlug: some, clientType: some, commodity: some, offerName: some, level: some, amount: z.number(), validFrom: some, validTo: some, notes: some, createdAt: text, updatedAt: text })),
    files: z.array(z.object({ category: text, originalName: text, sizeBytes: size, expiryDate: some, notes: some, createdAt: text, file }))
  })),
  clients: z.array(z.object({
    ref, marketingSupplierSlug: some, data: row,
    supplyPoints: z.array(z.object({ ref, data: row })),
    contracts: z.array(z.object({ ref, spRef: refOrNone, supplierSlug: some, mandateRef: refOrNone, data: row })),
    timelineEvents: z.array(z.object({ spRef: refOrNone, contractRef: refOrNone, eventDate: text, eventType: text, supplierName: some, offerCte: some, title: text, description: some, documentRef: some, outcome: some.transform((v) => (isContactOutcome(v) ? v : null)), createdAt: text })),
    /** `eventRef`: posto del contatto in `timelineEvents`, da 1. Manca nei file delle prime versioni */
    callbacks: z.array(z.object({ contractRef: refOrNone, eventRef: refOrNone, dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), createdAt: text, doneAt: some })).default([]),
    /** `ref`: la fornitura o la pratica di cui parla la chiave, che nel nome ha l'id di prima. Manca nei file delle prime versioni */
    acceptedIssues: z.array(z.object({ issueKey: text, acceptedAt: text, ref: refOrNone })),
    media: z.array(z.object({ spRef: refOrNone, contractRef: refOrNone, category: text, originalName: text, sizeBytes: size, issueDate: some, expiryDate: some, notes: some, createdAt: text, file }))
  })),
  portalAccounts: z.array(z.object({ ...portal, site: text, username: text, autoSync: z.boolean(), portalDisplayName: some, password: some })),
  portalContracts: z.array(z.object({ ...portal, clientRef: refOrNone, contractRef: refOrNone, checkClientRef: refOrNone, checkContractRef: refOrNone, data: row })),
  commissionPlans: z.array(z.object({ ...portal, data: row, file })),
  /** `source`: il mandato, l'agenzia o il portale di cui parla `source_key`, che ha dentro l'id di prima. Manca nei file delle prime versioni */
  earningsEntries: z.array(z.object({
    mandateRef: refOrNone, data: row, file, source: z.object({ mandateRef: refOrNone, agencyName: some, portalSlug: some, portalAdapter: some }).nullish().transform((v) => v ?? null)
  })).default([]),
  commissionStatements: z.array(z.object({
    mandateRef: ref,
    year: z.number().int(),
    quarter: z.number().int().min(1).max(4),
    statementAmount: z.number(),
    statementDate: some,
    paymentDueDate: some,
    notes: some,
    createdAt: text,
    updatedAt: text
  })).default([])
});
export type ProfilePayload = z.output<typeof payloadSchema>;

export interface ProfileCounts {
  clients: number; supplyPoints: number; contracts: number; mediaFiles: number; mandates: number; mandateFiles: number;
  portalAccounts: number; portalContracts: number; commissionPlans: number; preferences: number;
  earningsEntries: number; commissionStatements: number;
}
const sum = <T>(list: T[], n: (x: T) => number) => list.reduce((t, x) => t + n(x), 0);
export const countsOf = (p: ProfilePayload): ProfileCounts => ({
  clients: p.clients.length,
  supplyPoints: sum(p.clients, (c) => c.supplyPoints.length),
  contracts: sum(p.clients, (c) => c.contracts.length),
  mediaFiles: sum(p.clients, (c) => c.media.length),
  mandates: p.mandates.length,
  mandateFiles: sum(p.mandates, (m) => m.files.length),
  portalAccounts: p.portalAccounts.length,
  portalContracts: p.portalContracts.length,
  commissionPlans: p.commissionPlans.length,
  preferences: p.preferences.length,
  earningsEntries: p.earningsEntries.length,
  commissionStatements: p.commissionStatements.length
});

// ---- Esportazione ----

interface FileToWrite { from: string; label: string; bytes: number; rows: Array<{ file: string | null }> }

/** Tutti i dati di una persona. I file si dicono in `files`: il loro nome nell'archivio si scrive nelle righe solo quando ci sono entrati davvero. */
function profileOf(userId: number, withPortalPasswords: boolean, adminView: boolean): { payload: ProfilePayload; files: FileToWrite[] } {
  const user = all('SELECT u.*, r.slug AS role_slug, r.name AS role_name FROM users u LEFT JOIN roles r ON r.id = u.role_id WHERE u.id = ?', userId)[0];
  if (!user) throw new HttpError(404, 'Utente non trovato');
  const names = (sql: string) => { const m = new Map(all(sql).map((r) => [Number(r.id), String(r.name)])); return (id: unknown) => m.get(Number(id)) ?? null; };
  const supplier = names('SELECT id, slug AS name FROM suppliers');
  const agency = names('SELECT id, name FROM agencies');
  const portals = new Map(all('SELECT id, slug, adapter, base_url, config_json FROM portals').map((p) => [Number(p.id), p]));

  // Un PDF può essere di molte righe: nell'archivio entra una volta
  const files = new Map<string, FileToWrite>();
  const withFile = <T extends object>(line: T, base: string, stored: unknown, label: string): T & { file: string | null } => {
    const out = { ...line, file: null };
    const f = realFileInside(base, stored ? String(stored) : null);
    if (f) {
      const known = files.get(f.real) ?? { from: f.real, label, bytes: f.bytes, rows: [] };
      known.rows.push(out);
      files.set(f.real, known);
    }
    return out;
  };
  const document = (f: Row) => ({
    category: f.category, originalName: f.original_name, sizeBytes: Number(f.size_bytes || 0), expiryDate: f.expiry_date, notes: f.notes, createdAt: f.created_at
  });

  const mandateRefs = new Map<number, number>();
  const mandates = all('SELECT * FROM agent_mandates WHERE user_id = ? ORDER BY id', userId).map((m, i) => {
    mandateRefs.set(Number(m.id), i + 1);
    const of = (table: string) => all(`SELECT * FROM ${table} WHERE mandate_id = ? ORDER BY id`, m.id);
    return {
      ref: i + 1, kind: m.kind, supplierSlug: supplier(m.supplier_id), agencyName: agency(m.agency_id), agentCode: m.agent_code, startDate: m.start_date, endDate: m.end_date, status: m.status, notes: m.notes,
      codes: of('mandate_codes').map((c) => ({ supplierSlug: supplier(c.supplier_id), code: c.code, notes: c.notes, createdAt: c.created_at })),
      levels: of('mandate_levels').map((l) => ({ supplierSlug: supplier(l.supplier_id), level: l.level, validFrom: l.valid_from, createdAt: l.created_at })),
      plans: of('mandate_plans').map((p) => ({
        supplierSlug: supplier(p.supplier_id), clientType: p.client_type, commodity: p.commodity, offerName: p.offer_name, level: p.level, amount: p.amount,
        validFrom: p.valid_from, validTo: p.valid_to, notes: p.notes, createdAt: p.created_at, updatedAt: p.updated_at
      })),
      files: of('record_files').map((f) => withFile(document(f), UPLOADS_DIR, f.stored_path, String(f.original_name)))
    };
  });

  const [clientCols, supplyCols, contractCols] = ['clients', 'supply_points', 'contracts'].map(dataColumns);
  const clientRefs = new Map<number, number>();
  const contractRefs = new Map<number, { client: number; contract: number }>();
  const clients = all('SELECT * FROM clients WHERE assigned_agent_id = ? ORDER BY id', userId).map((c, i) => {
    const clientRef = i + 1;
    clientRefs.set(Number(c.id), clientRef);
    const of = (table: string) => all(`SELECT * FROM ${table} WHERE client_id = ? ORDER BY id`, c.id);
    const supplyRefs = new Map<number, number>();
    const supplyPoints = of('supply_points').map((sp, j) => { supplyRefs.set(Number(sp.id), j + 1); return { ref: j + 1, data: pick(sp, supplyCols) }; });
    const contracts = of('contracts').map((k, j) => {
      contractRefs.set(Number(k.id), { client: clientRef, contract: j + 1 });
      return { ref: j + 1, spRef: supplyRefs.get(Number(k.supply_point_id)), supplierSlug: supplier(k.supplier_id), mandateRef: mandateRefs.get(Number(k.mandate_id)), data: pick(k, contractCols) };
    });
    const about = (r: Row) => ({ spRef: supplyRefs.get(Number(r.supply_point_id)), contractRef: contractRefs.get(Number(r.contract_id))?.contract });
    const events = of('timeline_events');
    return {
      ref: clientRef, marketingSupplierSlug: supplier(c.consenso_marketing_fornitore_id), data: pick(c, clientCols), supplyPoints, contracts,
      timelineEvents: events.map((e) => ({
        ...about(e), eventDate: e.event_date, eventType: e.event_type, supplierName: e.supplier_name, offerCte: e.offer_cte, title: e.title, description: e.description, documentRef: e.document_ref, outcome: e.outcome, createdAt: e.created_at
      })),
      callbacks: of('callbacks').map((r) => ({
        contractRef: about(r).contractRef, eventRef: events.findIndex((e) => e.id === r.event_id) + 1 || null, dueDate: r.due_date, createdAt: r.created_at, doneAt: r.done_at
      })),
      acceptedIssues: all('SELECT issue_key, accepted_at FROM accepted_issues WHERE client_id = ?', c.id).map((a) => {
        const k = issueKeyParts(String(a.issue_key));
        return { issueKey: a.issue_key, acceptedAt: a.accepted_at, ref: k?.area === 'utenza' ? supplyRefs.get(k.ref) : k?.area === 'pratica' ? contractRefs.get(k.ref)?.contract : undefined };
      }),
      media: of('media_files').map((m) => withFile({ ...document(m), ...about(m), issueDate: m.issue_date }, UPLOADS_DIR, m.stored_path, String(m.original_name)))
    };
  });

  const onPortal = (table: string, line: (r: Row, portal: Row) => object) => all(`SELECT * FROM ${table} WHERE user_id = ? ORDER BY id`, userId).map((r) => {
    const p = portals.get(Number(r.portal_id))!;
    // Lo stesso oggetto, non una copia: il nome del suo file si scrive dopo
    return Object.assign(line(r, p), { portalSlug: p.slug, portalAdapter: p.adapter });
  });
  const [lineCols, planCols] = ['portal_contracts', 'commission_plans'].map(dataColumns);
  planCols.delete('pdf_path');
  const earningCols = dataColumns('earnings_entries');
  earningCols.delete('attachment_path');
  const sourceOf = (key: unknown) => {
    const k = earningKeyParts(key);
    const p = k?.kind === 'o:p' ? portals.get(k.id) : undefined;
    return k && { mandateRef: k.kind === 'm' ? mandateRefs.get(k.id) : null, agencyName: k.kind === 'o:a' ? agency(k.id) : null, portalSlug: p?.slug, portalAdapter: p?.adapter };
  };
  const earningsEntries = all('SELECT * FROM earnings_entries WHERE user_id = ? ORDER BY id', userId).map((e) =>
    withFile(
      { mandateRef: mandateRefs.get(Number(e.mandate_id)), data: pick(e, earningCols), source: sourceOf(e.source_key) },
      UPLOADS_DIR,
      e.attachment_path,
      String(e.attachment_name || `Compenso ${String(e.id)}`)
    )
  );
  const commissionStatements = all('SELECT * FROM commission_statements WHERE user_id = ? ORDER BY id', userId)
    .filter((s) => mandateRefs.has(Number(s.mandate_id)))
    .map((s) => ({
      mandateRef: mandateRefs.get(Number(s.mandate_id))!,
      year: Number(s.year),
      quarter: Number(s.quarter),
      statementAmount: Number(s.statement_amount),
      statementDate: s.statement_date,
      paymentDueDate: s.payment_due_date,
      notes: s.notes,
      createdAt: s.created_at,
      updatedAt: s.updated_at
    }));
  const payload = {
    format: FORMAT, dbVersion: LATEST_VERSION, createdAt: new Date().toISOString(),
    user: { ...pick(user, PROFILE_USER_COLS.filter((c) => adminView || !ADMIN_COLS.includes(c))), roleSlug: String(user.role_slug || user.role), roleName: String(user.role_name || user.role) },
    preferences: all('SELECT pref_key AS key, value_json AS valueJson FROM user_preferences WHERE user_id = ? ORDER BY pref_key', userId),
    mandates, clients,
    portalAccounts: onPortal('portal_accounts', (a, p) => {
      const password = withPortalPasswords ? decryptSecret(a.secret_enc as string | null) : null;
      return { site: loginSite(p as { base_url: string; config_json: string }), username: String(a.username || ''), autoSync: Boolean(a.auto_sync && password), portalDisplayName: a.portal_display_name, password };
    }),
    portalContracts: onPortal('portal_contracts', (r) => {
      const [linked, toCheck] = [contractRefs.get(Number(r.contract_id)), contractRefs.get(Number(r.check_contract_id))];
      // Il numero della pratica vale solo insieme al suo cliente
      return { clientRef: linked?.client ?? clientRefs.get(Number(r.client_id)), contractRef: linked?.contract, checkClientRef: toCheck?.client, checkContractRef: toCheck?.contract, data: pick(r, lineCols) };
    }),
    commissionPlans: onPortal('commission_plans', (p) => withFile({ data: pick(p, planCols) }, PORTAL_FILES_DIR, p.pdf_path, `Provvigioni ${String(p.gestore)}.pdf`)),
    earningsEntries,
    commissionStatements
  };
  return { payload: payload as unknown as ProfilePayload, files: [...files.values()] };
}

export interface ExportedProfile { path: string; name: string; counts: ProfileCounts; remove(): Promise<void> }

/** Una alla volta: ognuna occupa memoria per la password e spazio sul disco. */
let running = false;

/** Scrive il profilo in un file provvisorio. `adminView`: chi esporta è un Amministratore, e vede anche le note sull'utente. */
export async function exportProfile(userId: number, opts: { includePortalPassword: boolean; filePassword: string; adminView?: boolean }, signal: AbortSignal): Promise<ExportedProfile> {
  if (opts.includePortalPassword && opts.filePassword.length < 10) {
    throw new HttpError(400, 'Per includere le password dei portali serve una password del file di almeno 10 caratteri', { field: 'filePassword' });
  }
  if (running) throw new HttpError(409, 'È già in corso un\'esportazione: riprova quando è finita');
  running = true;
  const target = path.join(TEMP_DIR, `${crypto.randomBytes(12).toString('hex')}.tmp`);
  try {
    const { payload, files } = profileOf(userId, opts.includePortalPassword, opts.adminView === true);
    refuseTooLarge(sum(files, (f) => f.bytes), files.length + 2, PROFILE_KIND);
    fs.mkdirSync(TEMP_DIR, { recursive: true, mode: 0o700 });
    await writeModuleFile(target, opts.filePassword, {}, signal, async (w) => {
      let n = 0;
      for (const f of files) {
        const name = `file/${String(n + 1).padStart(6, '0')}`;
        if (!(await w.file(name, f.from, f.label))) continue;
        n++;
        for (const r of f.rows) r.file = name;
      }
      const json = JSON.stringify(payload);
      // Chi lo riapre lo legge tutto in memoria, e oltre questa misura lo rifiuta
      if (Buffer.byteLength(json) > GROUP_BYTES) throw new HttpError(413, PROFILE_KIND.tooLarge);
      await w.text('profile.json', json);
      return {};
    }, PROFILE_KIND);
    const name = safeSegment(String(payload.user.username || payload.user.full_name || `utente_${userId}`), 'profilo');
    return { path: target, name: `profilo_${name}_${payload.createdAt.slice(0, 10)}.wattly-profilo`, counts: countsOf(payload), remove: () => removeQuietly(target) };
  } catch (e) {
    await removeQuietly(target);
    throw e;
  } finally { running = false; }
}
