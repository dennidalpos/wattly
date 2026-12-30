import { plainRuleValue, RULE_FIELD_OF } from '../../../shared/src/supplier-rule-fields.js';
import { sqlite } from './connection.js';

type Rules = Record<string, unknown>;
/** Voci del fornitore che non sono regole (le stesse di `SUPPLIER_KEYS` in services/suppliers/affiliations.ts, che qui non si può caricare). */
const OWN = ['slug', 'name', 'priorityRank', 'isActiveMandate'];
const pick = (rules: Rules, keep: (k: string) => boolean): Rules => Object.fromEntries(Object.entries(rules).filter(([k]) => keep(k)));

/**
 * Voci cambiate a mano sulle regole di un modulo, com'erano scritte prima della versione 28 del database e nei file dei moduli di allora: passano alle
 * agenzie del modulo, dove non coprono ciò che c'è già (con `win` sì). Senza agenzie le regole del modulo valgono per tutti, e le voci restano del fornitore.
 */
export function placeHandChanges(supplierId: number, moduleId: string, hand: Rules, win = false): void {
  if (!Object.keys(hand).length) return;
  const now = new Date().toISOString();
  const agencies = sqlite.prepare('SELECT a.id FROM agencies a JOIN portals p ON p.id = a.portal_id WHERE p.module_id = ? ORDER BY a.id').all(moduleId) as Array<{ id: number }>;
  for (const a of agencies) {
    const here = sqlite.prepare('SELECT rules_json as rules FROM affiliation_supplier_rules WHERE supplier_id = ? AND agency_id = ?').get(supplierId, a.id) as { rules: string } | undefined;
    const saved = here ? JSON.parse(here.rules) as Rules : {};
    const rules = JSON.stringify(win ? { ...saved, ...hand } : { ...hand, ...saved });
    if (here) sqlite.prepare('UPDATE affiliation_supplier_rules SET rules_json = ?, updated_at = ? WHERE supplier_id = ? AND agency_id = ?').run(rules, now, supplierId, a.id);
    else sqlite.prepare('INSERT INTO affiliation_supplier_rules (agency_id, supplier_id, rules_json, updated_at) VALUES (?, ?, ?, ?)').run(a.id, supplierId, rules, now);
  }
  if (agencies.length) return;
  const saved = JSON.parse((sqlite.prepare('SELECT rules_json as rules FROM suppliers WHERE id = ?').get(supplierId) as { rules: string }).rules) as Rules;
  sqlite.prepare('UPDATE suppliers SET rules_json = ? WHERE id = ?').run(JSON.stringify({ ...saved, ...pick(hand, (k) => win || !(k in saved)) }), supplierId);
}

/** Regole iniziali di un fornitore inserito a mano (uguali a `defaultSupplierRules` in mandates.ts, qui per evitare import circolari). */
const DEFAULT_SUPPLIER_RULES: Rules = {
  allowedProfiles: ['PRIVATE', 'BUSINESS', 'CONDOMINIUM'],
  allowedOperations: ['SWITCH', 'VOLTURA', 'SUBENTRO', 'PRIMA_ATTIVAZIONE', 'RINNOVO'],
  allowVolturaGasWithBonusSociale: true,
  borderlineNotes: ['Fornitore inserito da un agente: regole di vendibilità ancora da completare.']
};
const isPlaceholderRules = (rules: Rules): boolean => {
  if (Object.keys(rules).every((k) => OWN.includes(k))) return true;
  return Object.keys(rules).every((k) => OWN.includes(k) || RULE_FIELD_OF.has(k))
    && [...RULE_FIELD_OF].every(([k, f]) => JSON.stringify(plainRuleValue(f, rules[k])) === JSON.stringify(plainRuleValue(f, DEFAULT_SUPPLIER_RULES[k])));
};

/**
 * Prima agenzia collegata al portale di un modulo (#338): finché il modulo non aveva un'agenzia, le modifiche scritte a mano sul fornitore
 * valevano sopra quelle del modulo. Collegando la prima agenzia le copiamo nelle sue eccezioni (senza toccare il fornitore né sovrascrivere
 * eventuali eccezioni già presenti), così non spariscono dietro il modulo. Per una seconda agenzia non si fa nulla.
 */
export function preserveSupplierOverridesForFirstAgency(portalId: number, agencyId: number): void {
  const portal = sqlite.prepare('SELECT module_id as moduleId FROM portals WHERE id = ?').get(portalId) as { moduleId: string | null } | undefined;
  if (!portal?.moduleId) return;
  const others = Number((sqlite.prepare('SELECT COUNT(*) as n FROM agencies a JOIN portals p ON p.id = a.portal_id WHERE p.module_id = ? AND a.id <> ?').get(portal.moduleId, agencyId) as { n: number }).n);
  if (others > 0) return;
  const modRows = sqlite.prepare('SELECT supplier_id as supplierId, rules_json as rules FROM supplier_module_rules WHERE module_id = ?').all(portal.moduleId) as Array<{ supplierId: number; rules: string }>;
  const now = new Date().toISOString();
  for (const mr of modRows) {
    const sup = sqlite.prepare('SELECT rules_json as rules FROM suppliers WHERE id = ?').get(mr.supplierId) as { rules: string } | undefined;
    if (!sup) continue;
    const saved = JSON.parse(sup.rules) as Rules;
    if (isPlaceholderRules(saved)) continue;
    const modRules = JSON.parse(mr.rules) as Rules;
    const diffs: Rules = {};
    for (const [k, f] of RULE_FIELD_OF) {
      if (!(k in saved)) continue;
      if (JSON.stringify(plainRuleValue(f, saved[k])) !== JSON.stringify(plainRuleValue(f, modRules[k]))) diffs[k] = saved[k];
    }
    if (!Object.keys(diffs).length) continue;
    const here = sqlite.prepare('SELECT rules_json as rules FROM affiliation_supplier_rules WHERE supplier_id = ? AND agency_id = ?').get(mr.supplierId, agencyId) as { rules: string } | undefined;
    const existing = here ? JSON.parse(here.rules) as Rules : {};
    const merged = JSON.stringify({ ...diffs, ...existing });
    if (here) sqlite.prepare('UPDATE affiliation_supplier_rules SET rules_json = ?, updated_at = ? WHERE supplier_id = ? AND agency_id = ?').run(merged, now, mr.supplierId, agencyId);
    else sqlite.prepare('INSERT INTO affiliation_supplier_rules (agency_id, supplier_id, rules_json, updated_at) VALUES (?, ?, ?, ?)').run(agencyId, mr.supplierId, merged, now);
  }
}

/**
 * Un modulo che torna dopo essere stato eliminato: le regole rimaste scritte a mano sulle sue agenzie e uguali alle sue tornano a seguirlo, e così le
 * sue zone. `rules` = quelle che porta adesso. Si chiama solo la prima volta che porta il fornitore.
 */
export function returnToModule(supplierId: number, slug: string, moduleId: string, rules: Rules): void {
  const agencies = (sqlite.prepare('SELECT a.id FROM agencies a JOIN portals p ON p.id = a.portal_id WHERE p.module_id = ? ORDER BY a.id').all(moduleId) as Array<{ id: number }>).map((a) => a.id);
  for (const a of agencies) {
    const here = sqlite.prepare('SELECT rules_json as rules FROM affiliation_supplier_rules WHERE supplier_id = ? AND agency_id = ?').get(supplierId, a) as { rules: string } | undefined;
    if (!here) continue;
    const left = pick(JSON.parse(here.rules) as Rules, (k) => { const v = (JSON.parse(here.rules) as Rules)[k]; return v === null || JSON.stringify(v) !== JSON.stringify(rules[k]); });
    if (Object.keys(left).length) sqlite.prepare('UPDATE affiliation_supplier_rules SET rules_json = ? WHERE supplier_id = ? AND agency_id = ?').run(JSON.stringify(left), supplierId, a);
    else sqlite.prepare('DELETE FROM affiliation_supplier_rules WHERE supplier_id = ? AND agency_id = ?').run(supplierId, a);
  }
  // Ogni agenzia ne aveva una copia uguale: ne basta una, del modulo
  const kept = sqlite.prepare('SELECT MIN(agency_id) as id FROM territorial_rules WHERE supplier_slug = ? AND module_id = ? AND agency_id IN (SELECT value FROM json_each(?))').get(slug, moduleId, JSON.stringify(agencies)) as { id: number | null };
  if (kept.id === null) return;
  sqlite.prepare('DELETE FROM territorial_rules WHERE supplier_slug = ? AND module_id = ? AND agency_id <> ? AND agency_id IN (SELECT value FROM json_each(?))').run(slug, moduleId, kept.id, JSON.stringify(agencies));
  sqlite.prepare('UPDATE territorial_rules SET agency_id = NULL WHERE supplier_slug = ? AND module_id = ? AND agency_id = ?').run(slug, moduleId, kept.id);
}

/** Zone generali dei fornitori che un modulo porta: sono del modulo, e sostituiscono quelle dello stesso tipo che aveva già. */
export function adoptZones(): void {
  const rows = sqlite.prepare(`SELECT t.supplier_slug as slug, t.rule_kind as kind, COALESCE(MAX(CASE WHEN r.module_id = s.module_id THEN r.module_id END), MIN(r.module_id)) as moduleId
    FROM territorial_rules t JOIN suppliers s ON s.slug = t.supplier_slug JOIN supplier_module_rules r ON r.supplier_id = s.id
    WHERE t.agency_id IS NULL AND t.direct = 0 AND t.module_id IS NULL
    GROUP BY t.supplier_slug, t.rule_kind`).all() as Array<{ slug: string; kind: string; moduleId: string }>;
  for (const { slug, kind, moduleId } of rows) {
    sqlite.prepare('DELETE FROM territorial_rules WHERE supplier_slug = ? AND rule_kind = ? AND agency_id IS NULL AND direct = 0 AND module_id = ?').run(slug, kind, moduleId);
    sqlite.prepare('UPDATE territorial_rules SET module_id = ? WHERE supplier_slug = ? AND rule_kind = ? AND agency_id IS NULL AND direct = 0 AND module_id IS NULL').run(moduleId, slug, kind);
  }
}

/** Versione 28: le regole portate dai moduli lasciano quelle generali del fornitore, che restano vuote finché non si scrivono. */
export function splitRuleLevels(): void {
  if (!(sqlite.prepare('PRAGMA table_info(territorial_rules)').all() as Array<{ name: string }>).some((c) => c.name === 'module_id')) sqlite.exec('ALTER TABLE territorial_rules ADD COLUMN module_id TEXT');
  if (!(sqlite.prepare('PRAGMA table_info(supplier_module_rules)').all() as Array<{ name: string }>).some((c) => c.name === 'hand_json')) return;
  const old = sqlite.prepare('SELECT o.supplier_id as id, o.module_id as moduleId, o.hand_json as hand, s.rules_json as rules FROM supplier_module_rules o JOIN suppliers s ON s.id = o.supplier_id')
    .all() as Array<{ id: number; moduleId: string; hand: string; rules: string }>;
  sqlite.exec(`CREATE TABLE supplier_module_rules_28 (
      supplier_id INTEGER NOT NULL REFERENCES suppliers(id) ON DELETE CASCADE,
      module_id TEXT NOT NULL,
      rules_json TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (supplier_id, module_id)
    );
    INSERT INTO supplier_module_rules_28 SELECT supplier_id, module_id, rules_json, updated_at FROM supplier_module_rules;
    DROP TABLE supplier_module_rules;
    ALTER TABLE supplier_module_rules_28 RENAME TO supplier_module_rules;`);
  for (const r of old) {
    sqlite.prepare('UPDATE suppliers SET rules_json = ? WHERE id = ?').run(JSON.stringify(pick(JSON.parse(r.rules) as Rules, (k) => OWN.includes(k))), r.id);
    placeHandChanges(r.id, r.moduleId, JSON.parse(r.hand) as Rules);
  }
  adoptZones();
}
