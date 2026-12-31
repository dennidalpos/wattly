import { styled } from '../../db/text-case.js';
import { sqlite } from '../../db/connection.js';
import { preserveSupplierOverridesForFirstAgency } from '../../db/rule-levels.js';
import { HttpError } from '../../middleware/auth.js';
import { assertSupplierVisible, visiblePortal, visibleSupplier } from '../modules/module-scope.js';
import { parseDateFlexible } from '../../../../shared/src/validators.js';

/**
 * Mandati degli agenti (lotto v7). Un mandato è il "modulo" con cui un agente lavora:
 *  - DIRETTO  → con un solo fornitore;
 *  - AGENZIA  → tramite un'agenzia / terzista, che offre più fornitori e può avere un portale con sincronizzazione.
 */
type MandateKind = 'DIRETTO' | 'AGENZIA';
export const MANDATE_STATUSES = ['ATTIVO', 'SOSPESO', 'CESSATO'] as const;

export interface MandateRow {
  id: number;
  userId: number;
  userName: string | null;
  kind: MandateKind;
  supplierId: number | null;
  supplierName: string | null;
  agencyId: number | null;
  agencyName: string | null;
  portalId: number | null;
  portalName: string | null;
  /** Un modulo in funzione legge il portale dell'agenzia; con il modulo spento l'agenzia vale come una senza portale */
  portalSync: boolean;
  /** Codici dell'agente in questo mandato, separati da virgola (testo pronto da mostrare) */
  agentCode: string | null;
  /** Nessuno, uno o più codici; supplierId vuoto = valido per tutto il mandato */
  codes: MandateCode[];
  /** Livelli provvigionali dell'agente, dal più recente; supplierId vuoto = valido per tutto il mandato */
  levels: MandateLevel[];
  startDate: string | null;
  endDate: string | null;
  status: string;
  notes: string | null;
  label: string;
  /** Fornitori tra cui scegliere: quelli di un modulo spento no, ma restano del mandato (`sellsSupplier`) */
  suppliers: Array<{ id: number; name: string; slug: string }>;
  /** Agenzia senza elenco dei fornitori: li ammette tutti. Con soli fornitori nascosti l'elenco è vuoto ma non vuol dire "tutti" */
  anySupplier: boolean;
  contracts: number;
  plans: number;
  portalLinked: boolean;
}

export interface MandateCode { id: number; supplierId: number | null; supplierName: string | null; code: string; notes: string | null }

/** `validFrom` vuoto = da sempre: il livello vale per le pratiche firmate da quel giorno, fino al livello successivo. */
export interface MandateLevel { id: number; supplierId: number | null; supplierName: string | null; level: string; validFrom: string | null }

/** Livello in forma unica: "Livello 4.50" e "4,5" sono lo stesso. */
export function levelText(v: unknown): string | null {
  const s = String(v ?? '').trim().replace(/\s+/g, ' ').replace(/^(livello|level|liv\.?)\s*(?=\S)/i, '');
  if (!s) return null;
  if (s.length > 40) throw new HttpError(400, 'Livello troppo lungo (massimo 40 caratteri)', { field: 'level' });
  return /^\d+([.,]\d+)?$/.test(s) ? String(Number(s.replace(',', '.'))).replace('.', ',') : s;
}

export function mandateLevels(mandateId: number): MandateLevel[] {
  return sqlite
    .prepare(
      `SELECT l.id, l.supplier_id as supplierId, s.name as supplierName, l.level, l.valid_from as validFrom FROM mandate_levels l
       LEFT JOIN suppliers s ON s.id = l.supplier_id WHERE l.mandate_id = ? ORDER BY s.name IS NOT NULL, s.name, COALESCE(l.valid_from, '') DESC, l.id DESC`
    )
    .all(mandateId) as unknown as MandateLevel[];
}

/** Livello dell'agente per un fornitore in un giorno: quello del fornitore, altrimenti quello di tutto il mandato. */
export function levelAt(levels: MandateLevel[], supplierId: number | null, date: string): string | null {
  // L'elenco è dal più recente: il primo già iniziato è quello in vigore
  const inForce = (sid: number | null) => levels.find((l) => l.supplierId === sid && (l.validFrom || '') <= date);
  return ((supplierId !== null && inForce(supplierId)) || inForce(null))?.level ?? null;
}

/** Il fornitore è di questo mandato, anche se il suo modulo è spento; un'agenzia senza elenco li ha tutti. */
export function sellsSupplier(m: Pick<MandateRow, 'kind' | 'supplierId' | 'agencyId'>, supplierId: number): boolean {
  if (m.kind === 'DIRETTO') return m.supplierId === supplierId;
  const list = m.agencyId ? agencySupplierList(m.agencyId) : [];
  return !list.length || list.some((s) => s.id === supplierId);
}

/** `used` = fornitori che il mandato usa già: si salvano di nuovo anche con il loro modulo spento, uno nuovo no. */
function mandateSupplier(m: MandateRow, v: unknown, used: Array<number | null>, error: string, field: string): number | null {
  if (v === undefined || v === null || v === '') return null;
  const sid = Number(v);
  if (!sqlite.prepare('SELECT 1 FROM suppliers WHERE id = ?').get(sid) || !sellsSupplier(m, sid)) throw new HttpError(400, error, { field });
  if (!used.includes(sid)) assertSupplierVisible('id', sid, field);
  return sid;
}

/** Sostituisce i livelli di un mandato. Le pratiche già inserite non cambiano. */
export function setMandateLevels(mandateId: number, input: unknown): void {
  if (!Array.isArray(input)) return;
  const m = getMandate(mandateId);
  if (!m) throw new HttpError(404, 'Mandato non trovato');
  const seen = new Set<string>();
  const used = [m.supplierId, ...m.levels.map((l) => l.supplierId)];
  const rows: Array<[number | null, string, string | null]> = [];
  for (const raw of input as Array<Record<string, unknown>>) {
    const level = levelText(raw?.level);
    if (!level) continue;
    const sid = mandateSupplier(m, raw.supplierId, used, 'Il fornitore del livello non è tra quelli del mandato', 'levels');
    const from = String(raw.validFrom ?? '').trim() || null;
    if (from && parseDateFlexible(from)?.iso !== from) throw new HttpError(400, `Data non valida: ${from}`, { field: 'levels' });
    const key = `${sid ?? ''}|${from ?? ''}`;
    if (seen.has(key)) throw new HttpError(400, 'Due livelli dello stesso fornitore iniziano lo stesso giorno: tienine uno', { field: 'levels' });
    seen.add(key);
    rows.push([sid, level, from]);
  }
  const now = new Date().toISOString();
  sqlite.prepare('DELETE FROM mandate_levels WHERE mandate_id = ?').run(mandateId);
  const ins = sqlite.prepare('INSERT INTO mandate_levels (mandate_id, supplier_id, level, valid_from, created_at) VALUES (?, ?, ?, ?, ?)');
  for (const r of rows) ins.run(mandateId, ...r, now);
}

export function mandateCodes(mandateId: number): MandateCode[] {
  return (sqlite
    .prepare(
      `SELECT c.id, c.supplier_id as supplierId, s.name as supplierName, c.code, c.notes FROM mandate_codes c
       LEFT JOIN suppliers s ON s.id = c.supplier_id WHERE c.mandate_id = ? ORDER BY s.name IS NOT NULL, s.name, c.id`
    )
    .all(mandateId) as unknown as MandateCode[]).map((r) => ({ ...r, id: Number(r.id), supplierId: r.supplierId == null ? null : Number(r.supplierId) }));
}

function codesText(codes: MandateCode[]): string | null {
  if (!codes.length) return null;
  return codes.map((c) => (c.supplierName ? `${c.code} (${c.supplierName})` : c.code)).join(', ');
}

/**
 * Sostituisce i codici di un mandato. Un codice legato a un fornitore deve essere tra quelli del mandato.
 * Tiene aggiornato agent_mandates.agent_code (testo riassuntivo) per le esportazioni.
 */
export function setMandateCodes(mandateId: number, input: unknown): void {
  if (!Array.isArray(input)) return;
  const m = getMandate(mandateId);
  if (!m) throw new HttpError(404, 'Mandato non trovato');
  const seen = new Set<string>();
  const used = [m.supplierId, ...m.codes.map((c) => c.supplierId)];
  const rows: Array<{ supplierId: number | null; code: string; notes: string | null }> = [];
  for (const raw of input as Array<Record<string, unknown>>) {
    const code = String(raw?.code ?? '').trim();
    if (!code) continue;
    if (code.length > 60) throw new HttpError(400, 'Codice agente troppo lungo (massimo 60 caratteri)');
    const sid = mandateSupplier(m, raw?.supplierId, used, 'Il fornitore del codice non è tra quelli del mandato', 'codes');
    const key = `${sid ?? ''}|${code.toUpperCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const notes = String(raw?.notes ?? '').trim() || null;
    rows.push({ supplierId: sid, code, notes });
  }
  const now = new Date().toISOString();
  sqlite.prepare('DELETE FROM mandate_codes WHERE mandate_id = ?').run(mandateId);
  const ins = sqlite.prepare('INSERT INTO mandate_codes (mandate_id, supplier_id, code, notes, created_at) VALUES (?, ?, ?, ?, ?)');
  for (const r of rows) ins.run(mandateId, r.supplierId, r.code, r.notes, now);
  refreshCodesText(mandateId);
}

/** Riscrive il testo riassuntivo dei codici (agent_mandates.agent_code). */
export function refreshCodesText(mandateId: number): void {
  sqlite.prepare('UPDATE agent_mandates SET agent_code = ? WHERE id = ?').run(codesText(mandateCodes(mandateId)), mandateId);
}

/**
 * Codice agente da usare per un fornitore (es. sulle PDA): prima il codice dedicato a quel fornitore, poi quello
 * valido per tutto il mandato, tra i mandati attivi dell'utente che offrono il fornitore. Vuoto se non ne ha.
 */
export function agentCodeFor(userId: number, supplierSlug?: string | null): string {
  const rows = sqlite
    .prepare(
      `SELECT c.code, c.supplier_id as sid, s.slug as codeSlug, ms.slug as mandateSlug, m.agency_id as agencyId
       FROM mandate_codes c JOIN agent_mandates m ON m.id = c.mandate_id
       LEFT JOIN suppliers s ON s.id = c.supplier_id LEFT JOIN suppliers ms ON ms.id = m.supplier_id
       WHERE m.user_id = ? AND m.status = 'ATTIVO' ORDER BY c.id`
    )
    .all(userId) as Array<{ code: string; sid: number | null; codeSlug: string | null; mandateSlug: string | null; agencyId: number | null }>;
  if (!rows.length) return '';
  if (!supplierSlug) return rows.length === 1 ? rows[0].code : '';
  const exact = rows.find((r) => r.codeSlug === supplierSlug);
  if (exact) return exact.code;
  const general = rows.filter((r) => r.sid === null);
  const named = general.find((r) =>
    r.mandateSlug ? r.mandateSlug === supplierSlug : Boolean(r.agencyId) && agencySupplierList(Number(r.agencyId)).some((s) => s.slug === supplierSlug)
  );
  // Un'agenzia senza elenco fornitori vale per tutti, come nella scelta del mandato sulle pratiche
  const anySupplier = () => general.find((r) => !r.mandateSlug && Boolean(r.agencyId) && agencySupplierList(Number(r.agencyId)).length === 0);
  return (named || anySupplier())?.code || '';
}

const MANDATE_SQL = `
  SELECT m.id, m.user_id as userId, u.full_name as userName, m.kind, m.supplier_id as supplierId, s.name as supplierName,
         m.agency_id as agencyId, a.name as agencyName, p.id as portalId, p.name as portalName,
         m.agent_code as agentCode, m.start_date as startDate, m.end_date as endDate, m.status, m.notes,
         (SELECT COUNT(*) FROM contracts c WHERE c.mandate_id = m.id) as contracts,
         (SELECT COUNT(*) FROM mandate_plans mp WHERE mp.mandate_id = m.id) as plans,
         (SELECT COUNT(*) FROM portal_accounts pa WHERE pa.user_id = m.user_id AND pa.portal_id = p.id AND pa.username <> '') as portalLinked
  FROM agent_mandates m
  LEFT JOIN users u ON u.id = m.user_id
  LEFT JOIN suppliers s ON s.id = m.supplier_id
  LEFT JOIN agencies a ON a.id = m.agency_id
  LEFT JOIN portals p ON p.id = a.portal_id AND ${visiblePortal('p')}`;

export function mandateLabel(m: { kind: string; supplierName?: string | null; agencyName?: string | null }): string {
  return m.kind === 'DIRETTO' ? `Diretto ${m.supplierName || 'fornitore'}` : m.agencyName || 'Agenzia';
}

/** Tutti i fornitori salvati per l'agenzia, anche quelli di un modulo spento: per mostrarli si passa da `visibleOnly`. */
export function agencySupplierList(agencyId: number): Array<{ id: number; name: string; slug: string }> {
  return sqlite
    .prepare(
      `SELECT s.id, s.name, s.slug FROM agency_suppliers x JOIN suppliers s ON s.id = x.supplier_id
       WHERE x.agency_id = ? ORDER BY s.priority_rank, s.name`
    )
    .all(agencyId) as unknown as Array<{ id: number; name: string; slug: string }>;
}

/** Fornitori da mostrare e tra cui scegliere: senza quelli di un modulo spento. */
export function visibleOnly<T extends { id: number }>(list: T[]): T[] {
  const shown = new Set((sqlite.prepare(`SELECT s.id FROM suppliers s WHERE ${visibleSupplier('s')}`).all() as Array<{ id: number }>).map((s) => s.id));
  return list.filter((s) => shown.has(s.id));
}

/** Fornitori da mostrare dei mandati diretti non cessati; `userId` null = di tutti gli agenti. */
export function directSuppliers(userId: number | null): Array<{ id: number; name: string; slug: string }> {
  return sqlite
    .prepare(
      `SELECT s.id, s.name, s.slug FROM suppliers s
       WHERE s.id IN (SELECT supplier_id FROM agent_mandates WHERE kind = 'DIRETTO' AND status <> 'CESSATO'${userId === null ? '' : ' AND user_id = ?'}) AND ${visibleSupplier('s')} ORDER BY s.priority_rank, s.name`
    )
    .all(...(userId === null ? [] : [userId])) as unknown as Array<{ id: number; name: string; slug: string }>;
}

function decorate(r: Record<string, unknown>): MandateRow {
  const row = r as unknown as MandateRow;
  const suppliers =
    row.kind === 'DIRETTO'
      ? row.supplierId
        ? [{ id: Number(row.supplierId), name: String(row.supplierName || ''), slug: String((sqlite.prepare('SELECT slug FROM suppliers WHERE id = ?').get(row.supplierId) as { slug: string } | undefined)?.slug || '') }]
        : []
      : row.agencyId
        ? agencySupplierList(Number(row.agencyId))
        : [];
  const codes = mandateCodes(Number(row.id));
  return { ...row, portalSync: Boolean(row.portalId), codes, levels: mandateLevels(Number(row.id)), agentCode: codesText(codes), contracts: Number(row.contracts || 0), plans: Number(row.plans || 0), portalLinked: Boolean(row.portalId) && Number(r.portalLinked || 0) > 0, label: mandateLabel(row), suppliers: visibleOnly(suppliers), anySupplier: row.kind === 'AGENZIA' && suppliers.length === 0 };
}

export function listMandates(filter: { userId?: number | null; activeOnly?: boolean }): MandateRow[] {
  const where: string[] = [];
  const params: number[] = [];
  if (filter.userId) { where.push('m.user_id = ?'); params.push(filter.userId); }
  if (filter.activeOnly) where.push("m.status = 'ATTIVO'");
  const rows = sqlite
    .prepare(`${MANDATE_SQL} ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY u.full_name, m.status, a.name, s.name`)
    .all(...params) as Array<Record<string, unknown>>;
  return rows.map(decorate);
}

export function getMandate(id: number): MandateRow | null {
  const r = sqlite.prepare(`${MANDATE_SQL} WHERE m.id = ?`).get(id) as Record<string, unknown> | undefined;
  return r ? decorate(r) : null;
}

/**
 * Verifica il mandato indicato su una pratica: deve esistere ed essere dell'agente a cui è intestata la pratica.
 * Restituisce id ed etichetta (salvata anche in contracts.mandate_channel per elenchi ed export).
 */
export function resolveContractMandate(mandateId: unknown, agentId: number): { id: number; label: string } | null {
  if (mandateId === undefined || mandateId === null || mandateId === '') return null;
  const m = getMandate(Number(mandateId));
  if (!m) throw new HttpError(400, 'Mandato inesistente');
  if (m.userId !== agentId) throw new HttpError(400, "Il mandato non appartiene all'agente che ha in carico il cliente");
  return { id: m.id, label: m.label };
}

/**
 * Modulo portale: mandato dell'agente verso l'agenzia che usa questo portale.
 * Se l'agente collega un account portale e non ha ancora il mandato, viene creato (ATTIVO).
 */
export function ensurePortalMandate(userId: number, portalId: number, create = true): { id: number; label: string } | null {
  let agency = sqlite.prepare('SELECT id, name FROM agencies WHERE portal_id = ? ORDER BY active DESC, id LIMIT 1').get(portalId) as { id: number; name: string } | undefined;
  if (!agency) {
    if (!create) return null;
    // Portale senza agenzia (base nuova): l'agenzia nasce con il nome del portale, rinominabile da Fornitori e agenzie → Agenzie
    const p = sqlite.prepare('SELECT name FROM portals WHERE id = ?').get(portalId) as { name: string } | undefined;
    if (!p) return null;
    const ts = new Date().toISOString();
    const id = Number(
      sqlite
        .prepare('INSERT INTO agencies (name, portal_id, notes, created_by_user_id, active, created_at, updated_at) VALUES (?, ?, ?, ?, 1, ?, ?)')
        .run(p.name, portalId, 'Creata al primo accesso: completare ragione sociale e fornitori.', userId, ts, ts).lastInsertRowid
    );
    agency = { id, name: styled('NOME', p.name) };
    preserveSupplierOverridesForFirstAgency(portalId, id);
  }
  const existing = sqlite
    .prepare("SELECT id FROM agent_mandates WHERE user_id = ? AND agency_id = ? ORDER BY CASE status WHEN 'ATTIVO' THEN 0 ELSE 1 END, id LIMIT 1")
    .get(userId, agency.id) as { id: number } | undefined;
  if (existing) return { id: existing.id, label: agency.name };
  if (!create) return null;
  const now = new Date().toISOString();
  const id = Number(
    sqlite
      .prepare("INSERT INTO agent_mandates (user_id, kind, agency_id, status, notes, created_at, updated_at) VALUES (?, 'AGENZIA', ?, 'ATTIVO', ?, ?, ?)")
      .run(userId, agency.id, 'Creato al primo accesso', now, now).lastInsertRowid
  );
  return { id, label: agency.name };
}

/** Slug univoco per un nuovo fornitore inserito da un agente. */
export const nameToSlug = (name: string): string =>
  name
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40) || 'fornitore';

export function uniqueSupplierSlug(name: string): string {
  const base = nameToSlug(name);
  let slug = base;
  for (let i = 2; sqlite.prepare('SELECT 1 FROM suppliers WHERE slug = ?').get(slug); i++) slug = `${base}-${i}`;
  return slug;
}

/** Regole minime per un fornitore nuovo: tutto ammesso, da completare in Fornitori e regole. */
export const RULES_TO_COMPLETE = 'Fornitore inserito da un agente: regole di vendibilità ancora da completare.';
export function defaultSupplierRules(slug: string, name: string): Record<string, unknown> {
  return {
    slug,
    name,
    priorityRank: 99,
    isActiveMandate: true,
    allowedProfiles: ['PRIVATE', 'BUSINESS', 'CONDOMINIUM'],
    allowedOperations: ['SWITCH', 'VOLTURA', 'SUBENTRO', 'PRIMA_ATTIVAZIONE', 'RINNOVO'],
    allowVolturaGasWithBonusSociale: true,
    borderlineNotes: [RULES_TO_COMPLETE]
  };
}
