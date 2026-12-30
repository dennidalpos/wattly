import { sqlite } from '../../db/connection.js';
import type { RuleSource } from '../../../../shared/src/supplier-rules-engine.js';
import { isRuleSource } from '../../../../shared/src/supplier-rule-fields.js';
import { affiliationKey, MODULES_OF_AGENCIES } from './affiliations.js';
import { visibleDocument, visibleSupplier } from '../modules/module-scope.js';
import { listMandates, type MandateRow } from './mandates.js';
import { localDay, localDayOf } from '../../../../shared/src/local-day.js';

export interface RuleSourcesInfo {
  /** Documenti da cui vengono le regole; `documentId` è il file in Modulistica, anche solo nello Storico: allora `removedDate` è il giorno del ritiro. */
  items: Array<RuleSource & { documentId: number | null; removedDate: string | null }>;
  /** Documento arrivato in Modulistica dopo la lettura delle regole: vanno ricontrollate. */
  newer: { documentId: number; file: string; date: string } | null;
  /** Tabelle di comuni e REMI lette da un documento che il fornitore ha ritirato senza sostituirlo: valgono ancora, ma vanno ricontrollate. */
  withdrawnZones: Array<{ documentId: number; file: string; date: string }>;
}

interface DocRow { id: number; file: string; category: string; date: string | null; removedAt: string | null }

/** Fonti delle regole di un livello, con i file delle sue tabelle di zone, confrontate con i documenti presenti in Modulistica. */
export function ruleSourcesInfo(slug: string, rules: { sources?: RuleSource[] }, zones: Array<{ file: string }>): RuleSourcesInfo {
  const sources = Array.isArray(rules.sources) ? rules.sources.filter(isRuleSource) : [];
  const zoneFiles = zones.map((z) => z.file).filter(Boolean);
  if (!sources.length && !zoneFiles.length) return { items: [], newer: null, withdrawnZones: [] };
  // Anche i ritirati: dicono da dove vengono le regole. Prima quelli ancora pubblicati, poi i più recenti
  const all = sqlite
    .prepare(
      `SELECT id, file_name as file, category, updated_date as date, removed_at as removedAt FROM modulistica_items
       WHERE LOWER(supplier_slug) = LOWER(?) AND ${visibleDocument()} ORDER BY removed_at IS NOT NULL, updated_date DESC, id DESC`
    )
    .all(slug) as unknown as DocRow[];
  const docs = all.filter((d) => !d.removedAt);
  const same = (d: DocRow, s: { file: string }) => d.file.toLowerCase() === s.file.toLowerCase();
  const lastRead = sources.map((s) => s.readAt).sort().at(-1);
  // Una nuova versione può avere lo stesso nome oppure essere un altro vademecum arrivato dopo la lettura
  const newer = docs.find((d) => d.date && (
    sources.some((s) => same(d, s) && d.date! > s.docDate) ||
    (lastRead && d.category === 'VADEMECUM' && /vademecum/i.test(d.file) && d.date > lastRead)
  ));
  return {
    items: sources.map((s) => {
      const doc = all.find((d) => same(d, s));
      return { ...s, documentId: doc?.id ?? null, removedDate: doc?.removedAt ? localDayOf(doc.removedAt) : null };
    }),
    newer: newer ? { documentId: newer.id, file: newer.file, date: newer.date! } : null,
    withdrawnZones: zoneFiles.flatMap((file) => {
      const doc = all.find((d) => same(d, { file }));
      return doc?.removedAt ? [{ documentId: doc.id, file, date: localDayOf(doc.removedAt) }] : [];
    })
  };
}

/** Fornitori che si possono eliminare: nessuna pratica, mandato, piano, codice, livello o consenso li usa. Una lettura sola per tabella. */
export const UNUSED_SUPPLIERS = `SELECT id FROM suppliers WHERE id NOT IN (${['contracts', 'agent_mandates', 'mandate_plans', 'mandate_codes', 'mandate_levels'].map((t) => `SELECT supplier_id FROM ${t} WHERE supplier_id IS NOT NULL`).join(' UNION ')}
  UNION SELECT consenso_marketing_fornitore_id FROM clients WHERE consenso_marketing_fornitore_id IS NOT NULL)`;

/** Categoria dei fornitori precaricati su un'installazione nuova: finché non si registra un mandato è "da configurare". */
export const MANDATE_TO_CONFIGURE = 'MANDATE_TO_CONFIGURE';

type SupplierMandateStatus = 'ATTIVO' | 'NON_INIZIATO' | 'SOSPESO' | 'SCADUTO' | 'CESSATO';
const MANDATE_ORDER: SupplierMandateStatus[] = ['ATTIVO', 'NON_INIZIATO', 'SOSPESO', 'SCADUTO', 'CESSATO'];

interface SupplierMandateInfo {
  status: SupplierMandateStatus;
  /** Agenzia del mandato; vuoto se diretto con il fornitore. */
  agencyName: string | null;
  userName: string | null;
  startDate: string | null;
  endDate: string | null;
}

/** Mandati ancora in corso che finiscono entro `until`; `userId` null = di tutti. Dalla fine più vicina. */
export function endingMandates(userId: number | null, until: string): Array<{ id: number; label: string; userName: string | null; endDate: string }> {
  return listMandates({ userId }).filter((m) => m.status !== 'CESSATO' && m.endDate && m.endDate <= until)
    .map((m) => ({ id: m.id, label: m.label, userName: m.userName, endDate: m.endDate! }))
    .sort((a, b) => a.endDate.localeCompare(b.endDate));
}

/** Documenti con scadenza di mandati, agenzie e fornitori che l'utente segue (`userId` null = tutti). */
export function endingRecordFiles(userId: number | null, until: string): Array<{ id: number; name: string; owner: string; kind: 'mandate' | 'agency' | 'supplier'; ownerId: number; expiryDate: string }> {
  const mandates = listMandates({ userId }).filter((m) => m.status !== 'CESSATO');
  // Chi segue tutto vede anche agenzie e fornitori senza mandato
  const everyName = (from: string) => new Map((sqlite.prepare(`SELECT id, name FROM ${from}`).all() as Array<{ id: number; name: string }>).map((r) => [r.id, r.name]));
  const labels = {
    mandate: new Map(mandates.map((m) => [m.id, m.label])),
    agency: userId === null ? everyName('agencies') : new Map(mandates.filter((m) => m.agencyId).map((m) => [Number(m.agencyId), m.agencyName || ''])),
    supplier: userId === null ? everyName(`suppliers s WHERE ${visibleSupplier('s')}`) : new Map(mandates.flatMap((m) => m.suppliers).map((s) => [s.id, s.name]))
  };
  const rows = sqlite.prepare(`SELECT id, original_name as name, mandate_id as mandateId, agency_id as agencyId, supplier_id as supplierId, expiry_date as expiryDate
    FROM record_files WHERE expiry_date IS NOT NULL AND expiry_date <= ? ORDER BY expiry_date`).all(until) as Array<{ id: number; name: string; mandateId: number | null; agencyId: number | null; supplierId: number | null; expiryDate: string }>;
  return rows.flatMap((r) => {
    const kind = r.mandateId ? 'mandate' as const : r.agencyId ? 'agency' as const : 'supplier' as const;
    const ownerId = (r.mandateId ?? r.agencyId ?? r.supplierId)!;
    const owner = labels[kind].get(ownerId);
    return owner === undefined ? [] : [{ id: r.id, name: r.name, owner, kind, ownerId, expiryDate: r.expiryDate }];
  });
}

/** Stato di un mandato a una certa data: "attivo" vale solo tra la data di inizio e quella di fine. */
export function mandateStatusOn(m: Pick<MandateRow, 'status' | 'startDate' | 'endDate'>, today: string): SupplierMandateStatus {
  if (m.status !== 'ATTIVO') return m.status as SupplierMandateStatus;
  if (m.endDate && m.endDate < today) return 'SCADUTO';
  if (m.startDate && m.startDate > today) return 'NON_INIZIATO';
  return 'ATTIVO';
}

/** Per ogni fornitore il mandato più favorevole tra quelli registrati in Fornitori e agenzie (tutti gli agenti senza `userId`). */
export function supplierMandates(userId: number | null): Map<number, SupplierMandateInfo> {
  const today = localDay();
  const best = new Map<number, SupplierMandateInfo>();
  for (const m of listMandates({ userId })) {
    const info: SupplierMandateInfo = {
      status: mandateStatusOn(m, today),
      agencyName: m.kind === 'AGENZIA' ? m.agencyName : null,
      userName: m.userName,
      startDate: m.startDate,
      endDate: m.endDate
    };
    for (const s of m.suppliers) {
      const cur = best.get(s.id);
      if (!cur || MANDATE_ORDER.indexOf(info.status) < MANDATE_ORDER.indexOf(cur.status)) best.set(s.id, info);
    }
  }
  return best;
}

interface TerritorialSource { file: string; date: string }

/**
 * Tabelle di comuni e REMI caricate per un fornitore, con il file di origine e la data: le generali o, per un'affiliazione, quelle
 * che valgono per lei (`zoneCondition`: per ogni tipo le sue, altrimenti quelle del modulo della sua agenzia, altrimenti le generali).
 */
export function territorialSources(): (slug: string, affiliation?: string) => TerritorialSource[] {
  const rows = sqlite
    .prepare(
      `SELECT t.supplier_slug as slug, t.rule_kind as kind, t.agency_id as agencyId, t.direct, t.module_id as moduleId, t.source_file as file, MAX(t.updated_at) as loadedAt,
              (SELECT m.updated_date FROM modulistica_items m WHERE m.supplier_slug = t.supplier_slug AND m.file_name = t.source_file
               ORDER BY m.removed_at IS NOT NULL, m.updated_date DESC LIMIT 1) as docDate
       FROM territorial_rules t GROUP BY t.supplier_slug, t.rule_kind, t.agency_id, t.direct, t.module_id, t.source_file ORDER BY t.source_file`
    )
    .all() as Array<{ slug: string; kind: string; agencyId: number | null; direct: number; moduleId: string | null; file: string | null; loadedAt: string; docDate: string | null }>;
  const moduleOf = new Map((sqlite.prepare('SELECT a.id, p.module_id as moduleId FROM agencies a JOIN portals p ON p.id = a.portal_id WHERE p.module_id IS NOT NULL').all() as Array<{ id: number; moduleId: string }>).map((r) => [affiliationKey(r.id), r.moduleId]));
  const owned = new Set((sqlite.prepare(MODULES_OF_AGENCIES).all() as Array<{ module_id: string }>).map((r) => r.module_id));
  return (slug, affiliation) => {
    const mine = rows.filter((r) => r.slug === slug);
    const isOwn = (r: (typeof rows)[number]) => r.agencyId !== null || Boolean(r.direct);
    const own = mine.filter((r) => isOwn(r) && affiliationKey(r.agencyId) === affiliation);
    const module = mine.filter((r) => !isOwn(r) && r.moduleId !== null && r.moduleId === moduleOf.get(affiliation || '') && !own.some((o) => o.kind === r.kind));
    const files = new Map<string, { loadedAt: string; docDate: string | null }>();
    for (const r of [...own, ...module, ...mine.filter((x) => !isOwn(x) && (x.moduleId === null || !owned.has(x.moduleId)) && ![...own, ...module].some((o) => o.kind === x.kind))]) {
      const cur = files.get(r.file || '');
      if (!cur || cur.loadedAt < r.loadedAt) files.set(r.file || '', r);
    }
    return [...files].map(([file, r]) => ({ file, date: r.docDate || localDayOf(r.loadedAt) }));
  };
}
