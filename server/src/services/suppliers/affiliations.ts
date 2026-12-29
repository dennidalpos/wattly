/**
 * Affiliazione = canale con cui un agente vende: un'agenzia, oppure «Fornitori diretti», uno solo per tutti i mandati diretti.
 * Le regole e le zone di un fornitore sono generali; ogni affiliazione tiene solo ciò che cambia. Unico punto che conosce le
 * chiavi (a:<id agenzia> · diretti, le stesse del selettore: services/clients/data-scope.ts), le affiliazioni di un agente e quali regole valgono per una pratica.
 */
import { createHash } from 'node:crypto';
import { sqlite } from '../../db/connection.js';
import { can, HttpError, type AuthUser } from '../../middleware/auth.js';
import { onlyDifferences, RULE_FIELD_OF, type RuleDifferences } from '../../../../shared/src/supplier-rule-fields.js';
import type { RuleIssue } from '../../../../shared/src/supplier-rules-engine.js';
import { agencySupplierList } from './mandates.js';

export const DIRECT = 'diretti';
export const DIRECT_NAME = 'Fornitori diretti';

export interface Affiliation { key: string; name: string }
export interface AgentAffiliation extends Affiliation { agencyId: number | null }
interface SupplierRef { id: number; slug: string }

export const affiliationKey = (agencyId: number | null): string => (agencyId === null ? DIRECT : `a:${agencyId}`);

/** Agenzia di una chiave; null per i fornitori diretti. Il formato è verificato: si può scrivere nell'SQL. */
export function agencyOfKey(key: string): number | null {
  if (key === DIRECT) return null;
  const id = /^a:([1-9]\d{0,9})$/.exec(key)?.[1];
  if (!id) throw new HttpError(400, 'Agenzia non valida', { field: 'affiliation' });
  return Number(id);
}

/**
 * Affiliazioni con cui un agente vende un fornitore, dai mandati attivi: le agenzie che lo elencano o, se non ce ne sono, quelle
 * senza elenco, che valgono per tutti; poi i fornitori diretti. Senza fornitore, tutte le sue agenzie.
 */
export function agentAffiliations(userId: number, supplierSlug?: string | null): AgentAffiliation[] {
  const rows = sqlite
    .prepare(
      `SELECT m.kind, m.agency_id as agencyId, a.name, s.slug FROM agent_mandates m
       LEFT JOIN agencies a ON a.id = m.agency_id LEFT JOIN suppliers s ON s.id = m.supplier_id
       WHERE m.user_id = ? AND m.status = 'ATTIVO' ORDER BY m.id`
    )
    .all(userId) as Array<{ kind: string; agencyId: number | null; name: string | null; slug: string | null }>;
  const agencies = rows.filter((r) => r.agencyId && r.name).map((r) => ({ ...r, suppliers: agencySupplierList(Number(r.agencyId)) }));
  const listed = supplierSlug ? agencies.filter((a) => a.suppliers.some((s) => s.slug === supplierSlug)) : agencies;
  const found = listed.length ? listed : agencies.filter((a) => !a.suppliers.length);
  const direct = supplierSlug ? rows.filter((r) => r.kind === 'DIRETTO' && r.slug === supplierSlug) : [];
  const out = new Map<string, AgentAffiliation>();
  for (const r of [...found, ...direct]) {
    const agencyId = r.kind === 'DIRETTO' ? null : Number(r.agencyId);
    const key = affiliationKey(agencyId);
    if (!out.has(key)) out.set(key, { key, name: agencyId === null ? DIRECT_NAME : r.name!.trim(), agencyId });
  }
  return [...out.values()];
}

/**
 * Agency through which a user sells a supplier (e.g. on the PDAs). Null when there is no agency; empty when the choice is
 * not certain (several agencies, or an agency and a direct mandate), so nobody prints the wrong name.
 */
export function agencyNameFor(userId: number, supplierSlug?: string | null): string | null {
  const all = agentAffiliations(userId, supplierSlug);
  if (!all.some((a) => a.agencyId !== null)) return null;
  return new Set(all.map((a) => (a.agencyId === null ? null : a.name))).size === 1 ? all[0].name : '';
}

/**
 * Affiliazione di un mandato per un fornitore, anche sospeso o cessato: una pratica resta di quella con cui è stata fatta.
 * Un mandato diretto vale solo per il suo fornitore: per un altro non dice niente.
 */
export function mandateAffiliation(m: { kind: string; supplierId: number | null; agencyId: number | null; agencyName: string | null }, supplierId: number): AgentAffiliation | null {
  if (m.kind === 'DIRETTO') return m.supplierId === supplierId ? { key: DIRECT, name: DIRECT_NAME, agencyId: null } : null;
  return m.agencyId ? { key: affiliationKey(m.agencyId), name: (m.agencyName || '').trim(), agencyId: m.agencyId } : null;
}

/**
 * Codice agente per un fornitore, tra i mandati attivi dell'agente con quell'affiliazione: prima il codice dedicato al fornitore,
 * poi quello valido per tutto il mandato. Il mandato della pratica viene prima degli altri e, se è finito, vale solo se nessuno di
 * quelli attivi ha un codice. Vuoto se non ne ha.
 */
export function affiliationCode(userId: number, agencyId: number | null, supplierId: number, contractMandateId = 0): string {
  const r = sqlite
    .prepare(
      `SELECT c.code FROM mandate_codes c JOIN agent_mandates m ON m.id = c.mandate_id
       WHERE m.user_id = $user AND (m.status = 'ATTIVO' OR m.id = $mandate) AND (c.supplier_id IS NULL OR c.supplier_id = $supplier)
         AND ${agencyId === null ? "m.kind = 'DIRETTO' AND m.supplier_id = $supplier" : `m.agency_id = ${Number(agencyId)}`}
       ORDER BY m.status <> 'ATTIVO', c.supplier_id IS NULL, m.id <> $mandate, m.id, c.id LIMIT 1`
    )
    .get({ $user: userId, $mandate: contractMandateId, $supplier: supplierId }) as { code: string } | undefined;
  return r?.code || '';
}

/** Voci fissate per un fornitore, per affiliazione: restano anche se la regola generale diventa uguale. */
export function savedDifferences(supplierId: number): Map<string, RuleDifferences> {
  const rows = sqlite.prepare('SELECT agency_id as agencyId, rules_json as rules FROM affiliation_supplier_rules WHERE supplier_id = ?').all(supplierId) as Array<{ agencyId: number | null; rules: string }>;
  return new Map(rows.map((r) => [affiliationKey(r.agencyId), JSON.parse(r.rules) as RuleDifferences]));
}

/**
 * Impronta delle regole come si leggono: chi salva la rimanda, e se intanto sono cambiate il salvataggio si rifiuta. Viene dal contenuto e
 * non da una data, così vale anche per un'affiliazione senza riga. Per un'affiliazione conta anche la regola generale, da cui si vede cosa cambia.
 */
export function rulesVersion(general: object, differences?: RuleDifferences): string {
  const keys = [...RULE_FIELD_OF.keys()];
  const values = [general as Record<string, unknown>, ...(differences ? [differences] : [])].map((r) => keys.map((k) => (k in r ? [r[k]] : 0)));
  return createHash('sha256').update(JSON.stringify(values)).digest('hex').slice(0, 24);
}

/** Rifiuta un salvataggio fatto su regole vecchie. Senza `read` (programmi che non la mandano) vale l'ultimo salvataggio. */
export function assertRulesVersion(read: unknown, general: object, differences?: RuleDifferences): void {
  if (read === undefined || read === null || read === rulesVersion(general, differences)) return;
  throw new HttpError(409, 'Le tue modifiche non sono state salvate: intanto qualcun altro ha cambiato queste regole. Ora vedi quelle aggiornate: riscrivi le tue modifiche.', { field: 'rulesVersion', code: 'REGOLE_CAMBIATE' });
}

/** Affiliazioni che hanno zone proprie per un fornitore. */
export function zoneAffiliations(supplierSlug: string): Set<string> {
  const rows = sqlite.prepare('SELECT DISTINCT agency_id as agencyId FROM territorial_rules WHERE supplier_slug = ? AND (agency_id IS NOT NULL OR direct = 1)').all(supplierSlug) as Array<{ agencyId: number | null }>;
  return new Set(rows.map((r) => affiliationKey(r.agencyId)));
}

/** Affiliazioni con regole o zone che oggi cambiano davvero rispetto a quelle generali. */
function differentAffiliations(supplier: SupplierRef, zonesOnly = false): Set<string> {
  const out = zoneAffiliations(supplier.slug);
  if (zonesOnly) return out;
  const general = JSON.parse((sqlite.prepare('SELECT rules_json as rules FROM suppliers WHERE id = ?').get(supplier.id) as { rules: string }).rules) as object;
  for (const [key, values] of savedDifferences(supplier.id)) if (Object.keys(onlyDifferences(general, values)).length) out.add(key);
  return out;
}

/** Condizione SQL sulle righe di `territorial_rules` che valgono per un tipo di regola: quelle dell'affiliazione se ne ha, altrimenti le generali. */
export function zoneCondition(ruleKind: string, affiliation?: string | null): string {
  if (affiliation) {
    const agencyId = agencyOfKey(affiliation);
    const own = agencyId === null ? 'direct = 1' : `agency_id = ${agencyId}`;
    if (sqlite.prepare(`SELECT 1 FROM territorial_rules WHERE rule_kind = ? AND ${own} LIMIT 1`).get(ruleKind)) return own;
  }
  return 'agency_id IS NULL AND direct = 0';
}

/**
 * Affiliazioni di un fornitore che l'utente può leggere: le proprie, tutte per chi gestisce mandati o fornitori (agenzie che lo
 * vendono o che hanno già differenze, più i fornitori diretti). Senza agenzie né differenze non c'è niente da scegliere.
 */
export function visibleAffiliations(user: AuthUser, supplier: SupplierRef): Affiliation[] {
  if (!can(user, 'mandates.manage') && !can(user, 'suppliers.manage')) return agentAffiliations(user.id, supplier.slug).map(({ key, name }) => ({ key, name }));
  const agencies = sqlite
    .prepare(
      `SELECT a.id, a.name, EXISTS (SELECT 1 FROM agency_suppliers x WHERE x.agency_id = a.id AND x.supplier_id = $id) as listed FROM agencies a
       WHERE EXISTS (SELECT 1 FROM affiliation_supplier_rules r WHERE r.agency_id = a.id AND r.supplier_id = $id)
          OR EXISTS (SELECT 1 FROM territorial_rules t WHERE t.agency_id = a.id AND t.supplier_slug = $slug)
          OR ((a.active = 1 OR EXISTS (SELECT 1 FROM agent_mandates m WHERE m.agency_id = a.id AND m.status = 'ATTIVO'))
            AND (listed OR NOT EXISTS (SELECT 1 FROM agency_suppliers x WHERE x.agency_id = a.id)))
       ORDER BY listed DESC, a.name`
    )
    .all({ $id: supplier.id, $slug: supplier.slug }) as Array<{ id: number; name: string }>;
  if (!agencies.length && !savedDifferences(supplier.id).has(DIRECT) && !zoneAffiliations(supplier.slug).has(DIRECT)) return [];
  return [...agencies.map((a) => ({ key: affiliationKey(a.id), name: a.name.trim() })), { key: DIRECT, name: DIRECT_NAME }];
}

/** Regole usate da una verifica: di un'affiliazione, oppure generali (`key` null). */
export interface RulesOf {
  key: string | null;
  name: string | null;
  /** Dal mandato, scelta dall'utente, unica dell'agente; generali perché l'agente non ne ha o ne ha più di una */
  why: 'MANDATO' | 'SCELTA' | 'UNICA' | 'NESSUNA' | 'PIU_DI_UNA';
  /** Almeno un'affiliazione ha regole o zone diverse per questo fornitore: conviene dire quali si sono usate */
  differs: boolean;
}

/**
 * Affiliazione da usare per una verifica: quella del mandato (se è di questo fornitore), poi quella chiesta (solo tra quelle che l'utente può leggere), poi
 * l'unica dell'agente, altrimenti le regole generali. `note` avvisa quando le generali si usano perché la scelta non è certa.
 */
export function rulesFor(o: {
  user: AuthUser; supplier: SupplierRef; agentId: number;
  mandate?: Parameters<typeof mandateAffiliation>[0] | null; asked?: unknown; zonesOnly?: boolean;
}): { rulesOf: RulesOf; note: RuleIssue | null } {
  const { supplier } = o;
  const different = differentAffiliations(supplier, o.zonesOnly);
  const use = (a: Affiliation, why: RulesOf['why']) => ({ rulesOf: { key: a.key, name: a.name, why, differs: different.size > 0 }, note: null });
  const ofMandate = o.mandate ? mandateAffiliation(o.mandate, supplier.id) : null;
  if (ofMandate) return use(ofMandate, 'MANDATO');
  if (o.asked !== undefined && o.asked !== null && o.asked !== '') {
    const key = String(o.asked);
    agencyOfKey(key);
    const found = visibleAffiliations(o.user, supplier).find((a) => a.key === key);
    if (!found) throw new HttpError(403, 'Agenzia o mandato diretto non disponibile per questo fornitore', { field: 'affiliation' });
    return use(found, 'SCELTA');
  }
  const own = agentAffiliations(o.agentId, supplier.slug);
  if (own.length === 1) return use(own[0], 'UNICA');
  const unsure = own.length ? own.some((a) => different.has(a.key)) : different.size > 0;
  const note: RuleIssue | null = !unsure ? null : {
    severity: 'INFO',
    code: 'REGOLE_GENERALI',
    title: 'Usate le regole generali del fornitore',
    detail: own.length
      ? 'L\'agente vende questo fornitore in più modi, tramite agenzie o diretto, e almeno uno ha regole diverse: scegli il mandato, l\'agenzia o i fornitori diretti per usare le sue.'
      : 'L\'agente non ha un mandato attivo per questo fornitore, e le regole cambiano secondo l\'agenzia o il mandato diretto: scegli il mandato, l\'agenzia o i fornitori diretti per usare le sue.'
  };
  return { rulesOf: { key: null, name: null, why: own.length ? 'PIU_DI_UNA' : 'NESSUNA', differs: different.size > 0 }, note };
}

/**
 * Salva le voci fissate per un'affiliazione. Una uguale alla regola generale si tiene solo se era già salvata con quel valore: una
 * regola scritta a mano resta anche quando quella generale la raggiunge. Senza voci non resta la riga.
 */
export function saveDifferences(supplierId: number, agencyId: number | null, general: object, values: RuleDifferences): RuleDifferences {
  const differences = onlyDifferences(general, values, savedDifferences(supplierId).get(affiliationKey(agencyId)));
  sqlite.prepare('DELETE FROM affiliation_supplier_rules WHERE supplier_id = ? AND agency_id IS ?').run(supplierId, agencyId);
  if (Object.keys(differences).length) {
    sqlite.prepare('INSERT INTO affiliation_supplier_rules (agency_id, supplier_id, rules_json, updated_at) VALUES (?, ?, ?, ?)')
      .run(agencyId, supplierId, JSON.stringify(differences), new Date().toISOString());
  }
  return differences;
}

/** Fornitore unito a un altro: le sue differenze passano alle affiliazioni in cui quello che resta non ne ha. */
export function mergeDifferences(fromId: number, toId: number, general: object): void {
  const kept = savedDifferences(toId);
  for (const [key, values] of savedDifferences(fromId)) if (!kept.has(key)) saveDifferences(toId, agencyOfKey(key), general, values);
}
