/**
 * General rules of the suppliers brought by modules. `suppliers.rules_json` always holds the rules in force; `supplier_module_rules` says
 * which module they come from, its values (`rules_json`) and the fields changed by hand (`hand_json`, null = left empty by hand).
 * A field changed by hand stays when the module is updated, the others follow it; with the module off everything stays as it is.
 * A supplier in several modules follows one only: the first turned on, until it is turned off or no longer brings it.
 * `suppliers.module_id` = the supplier itself is the module's, so it is hidden with it (`module-scope.ts`): one added by hand only follows the rules.
 */
import { inTransaction, sqlite } from '../../db/connection.js';
import type { ActiveModule } from '../../plugins/index.js';
import { allOff, reportFailure } from '../../plugins/loader.js';
import { onlyDifferences, OTHER_RULE_KEYS, plainRuleValue, RULE_FIELD_OF, type RuleDifferences, withDifferences } from '../../../../shared/src/supplier-rule-fields.js';
import { defaultSupplierRules } from './mandates.js';
import { MANDATE_TO_CONFIGURE } from './supplier-info.js';

type Rules = Record<string, unknown>;

/** Written by Wattly or by the user, never by a module (as every key that Wattly does not know). */
const OWN_KEYS = new Set(['slug', 'name', 'priorityRank', 'isActiveMandate']);

const everyField = (rules: Rules): Rules => Object.fromEntries([...RULE_FIELD_OF.keys()].map((k) => [k, rules[k] ?? null]));
/** Fields different from the module's, plus those already changed by hand and still with that value. In doubt a field is a hand change. */
const changedByHand = (module: Rules, inForce: Rules, before: RuleDifferences = {}): RuleDifferences => onlyDifferences(module, everyField(inForce), before);

function moduleValues(rules: object): Rules {
  const out: Rules = {};
  for (const [k, v] of Object.entries(rules)) {
    const field = RULE_FIELD_OF.get(k);
    const value = field ? plainRuleValue(field, v) : v;
    if ((field || OTHER_RULE_KEYS.has(k)) && value !== null && value !== undefined) out[k] = value;
  }
  return out;
}
/** Parts nobody edits in the pages, such as the documents the rules were read from. */
const otherParts = (rules: Rules): Rules => Object.fromEntries(Object.entries(rules).filter(([k]) => !RULE_FIELD_OF.has(k) && !OWN_KEYS.has(k)));

interface OriginRow { supplierId: number; moduleId: string; rules: string; hand: string }
const originOf = (supplierId: number): OriginRow | undefined =>
  sqlite.prepare('SELECT supplier_id as supplierId, module_id as moduleId, rules_json as rules, hand_json as hand FROM supplier_module_rules WHERE supplier_id = ?').get(supplierId) as OriginRow | undefined;

/** Da quale modulo vengono le regole di un fornitore, con quali valori, e che cosa è cambiato a mano. */
export function saveOrigin(supplierId: number, moduleId: string, module: Rules, hand: RuleDifferences): void {
  sqlite.prepare(`INSERT INTO supplier_module_rules (supplier_id, module_id, rules_json, hand_json, updated_at) VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(supplier_id) DO UPDATE SET module_id = excluded.module_id, rules_json = excluded.rules_json, hand_json = excluded.hand_json, updated_at = excluded.updated_at`)
    .run(supplierId, moduleId, JSON.stringify(module), JSON.stringify(hand), new Date().toISOString());
}

/** Rules nobody has written yet: exactly those given to a supplier created by hand. */
const isPlaceholder = (rules: Rules): boolean => {
  const { slug, name } = rules;
  return Object.keys(otherParts(rules)).length === 0 && Object.keys(onlyDifferences(defaultSupplierRules(String(slug), String(name)), everyField(rules))).length === 0;
};

/**
 * Fornitore del catalogo delle versioni senza moduli: ha una priorità sua, la categoria «da configurare» o parti che nessuno scrive a mano. La
 * pagina crea ogni fornitore con priorità 99 e categoria «disponibile», e non le cambia più: nel dubbio il fornitore è dell'utente.
 */
const isFromCatalog = (s: { category: string; rank: number }, rules: Rules): boolean =>
  s.rank !== 99 || s.category === MANDATE_TO_CONFIGURE || Object.keys(otherParts(rules)).length > 0;

/** At startup: adds the missing suppliers and brings the rules in line with the active modules. */
export function applyModuleRules(modules: ActiveModule[]): void {
  const enabled = new Set((sqlite.prepare('SELECT id FROM modules WHERE enabled = 1').all() as Array<{ id: string }>).map((m) => m.id));
  const brings = (id: string, slug: string) => modules.some((m) => m.id === id && m.plugin.suppliers?.some((s) => s.slug === slug));
  const loaded = new Set(modules.map((m) => m.id));
  const find = sqlite.prepare('SELECT id, rules_json as rules, module_id as moduleId, category, priority_rank as rank FROM suppliers WHERE slug = ?');
  const removed = sqlite.prepare('SELECT 1 FROM removed_suppliers WHERE slug = ?');
  const now = new Date().toISOString();

  /** A module on but not working today keeps its suppliers: tomorrow it may work again. */
  const holds = (id: string, slug: string) => enabled.has(id) && (!loaded.has(id) || brings(id, slug));

  for (const m of modules) {
    // I dati sbagliati di un modulo non fermano quelli dopo; i suoi restano come prima
    try { applyOne(m); } catch (e) {
      console.error(`[Moduli] ${m.id}: fornitori e regole non aggiornati`, e);
      reportFailure(m.id, `Fornitori e regole di questo modulo non aggiornati, restano quelli di prima: ${String((e as Error)?.message ?? e).slice(0, 300)}`);
    }
  }
  function applyOne(m: ActiveModule): void {
    inTransaction(() => {
      for (const s of [...(m.plugin.suppliers ?? [])].sort((a, b) => a.name.localeCompare(b.name, 'it'))) {
        const module = moduleValues(s.rules);
        const found = find.get(s.slug) as { id: number; rules: string; moduleId: string | null; category: string; rank: number } | undefined;
        if (!found) {
          // Eliminato o unito a un altro dall'utente: non torna a ogni avvio
          if (removed.get(s.slug)) continue;
          const info = sqlite.prepare(`INSERT INTO suppliers (slug, name, category, priority_rank, is_active_mandate, rules_json, notes, module_id, updated_at) VALUES (?, ?, ?, 99, 0, ?, NULL, ?, ?)`)
            .run(s.slug, s.name, MANDATE_TO_CONFIGURE, JSON.stringify({ ...module, slug: s.slug, name: s.name, priorityRank: 99, isActiveMandate: false }), m.id, now);
          saveOrigin(Number(info.lastInsertRowid), m.id, module, {});
          continue;
        }
        const inForce = JSON.parse(found.rules) as Rules;
        const origin = originOf(found.id);
        if (origin && origin.moduleId !== m.id && holds(origin.moduleId, s.slug)) continue;
        const before = origin ? (JSON.parse(origin.rules) as Rules) : module;
        const hand = !origin && isPlaceholder(inForce) ? {} : changedByHand(before, inForce, origin ? (JSON.parse(origin.hand) as RuleDifferences) : {});
        // Prima volta: con voci cambiate a mano anche le fonti già scritte restano, sono quelle delle regole in vigore
        const others = !origin && Object.keys(hand).length ? { ...otherParts(module), ...otherParts(inForce) } : { ...otherParts(inForce), ...otherParts(module) };
        if (origin) for (const k of Object.keys(otherParts(before))) if (!(k in module)) delete others[k];
        const own = Object.fromEntries(Object.entries(inForce).filter(([k]) => OWN_KEYS.has(k)));
        const next = JSON.stringify(withDifferences({ ...others, ...Object.fromEntries(Object.entries(module).filter(([k]) => RULE_FIELD_OF.has(k))), ...own }, hand));
        if (canonical(next) !== canonical(found.rules)) sqlite.prepare('UPDATE suppliers SET rules_json = ?, updated_at = ? WHERE id = ?').run(next, now, found.id);
        // Prima volta: è del modulo se viene dal vecchio catalogo, altrimenti l'ha inserito l'utente e resta suo
        if (origin ? found.moduleId !== null && found.moduleId !== m.id : found.moduleId === null && isFromCatalog(found, inForce)) {
          sqlite.prepare('UPDATE suppliers SET module_id = ? WHERE id = ?').run(m.id, found.id);
        }
        if (!origin || origin.moduleId !== m.id || origin.rules !== JSON.stringify(module) || origin.hand !== JSON.stringify(hand)) saveOrigin(found.id, m.id, module, hand);
      }
    });
  }
}

/** Same rules in another order, or with an empty field instead of a missing one, are not a change. */
export function canonical(json: string): string {
  const rules = JSON.parse(json) as Rules;
  const plain = Object.entries(rules).flatMap(([k, v]) => { const f = RULE_FIELD_OF.get(k); const x = f ? plainRuleValue(f, v) : v; return x === null ? [] : [[k, x] as const]; });
  return JSON.stringify(plain.sort(([a], [b]) => (a < b ? -1 : 1)));
}

/**
 * After a save from the page: fields equal to the module's follow it, the others are hand changes. `back` = fields for which the user asked
 * for the module's value. Returns the rules to save.
 */
export function rulesAfterEdit(supplierId: number, inForce: Rules, back: string[]): { rules: Rules; saveOrigin: () => void } {
  const origin = originOf(supplierId);
  if (!origin) return { rules: inForce, saveOrigin: () => {} };
  const module = JSON.parse(origin.rules) as Rules;
  const hand = JSON.parse(origin.hand) as RuleDifferences;
  const reset = back.filter((k) => RULE_FIELD_OF.has(k));
  for (const k of reset) delete hand[k];
  const rules = withDifferences(inForce, Object.fromEntries(reset.map((k) => [k, module[k] ?? null])));
  return { rules, saveOrigin: () => { saveOrigin(supplierId, origin.moduleId, module, changedByHand(module, rules, hand)); } };
}

export interface RulesOrigin {
  moduleId: string;
  moduleName: string;
  /** ON: its rules are followed · PROBLEM: on, but it does not work now · OFF: turned off or gone, the rules stay in force · DROPPED: works, but no longer brings this supplier */
  state: 'ON' | 'PROBLEM' | 'OFF' | 'DROPPED';
  /** Values of the module for the fields changed by hand; null = empty in the module */
  changed: Record<string, unknown>;
  /** Other active modules that bring the same supplier: their rules are not used */
  alsoIn: string[];
}

/** Origin of the rules, by supplier. `modules` = the active ones. */
export function rulesOrigins(modules: ActiveModule[]): Map<number, RulesOrigin> {
  const rows = sqlite.prepare(`SELECT o.supplier_id as supplierId, o.module_id as moduleId, o.rules_json as rules, o.hand_json as hand, s.slug, m.name, m.enabled
    FROM supplier_module_rules o JOIN suppliers s ON s.id = o.supplier_id LEFT JOIN modules m ON m.id = o.module_id`).all() as unknown as Array<OriginRow & { slug: string; name: string | null; enabled: number | null }>;
  return new Map(rows.map((r) => {
    const module = JSON.parse(r.rules) as Rules;
    const bringing = modules.filter((m) => m.plugin.suppliers?.some((s) => s.slug === r.slug));
    const active = modules.some((m) => m.id === r.moduleId);
    const state = active ? (bringing.some((m) => m.id === r.moduleId) ? 'ON' : 'DROPPED') : r.enabled && !allOff() ? 'PROBLEM' : 'OFF';
    return [r.supplierId, {
      moduleId: r.moduleId, moduleName: r.name ?? r.moduleId, state,
      changed: Object.fromEntries(Object.keys(JSON.parse(r.hand) as RuleDifferences).map((k) => [k, module[k] ?? null])),
      alsoIn: bringing.filter((m) => m.id !== r.moduleId).map((m) => m.name)
    }];
  }));
}
