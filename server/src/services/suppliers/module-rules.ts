/**
 * Rules of the suppliers brought by modules: one row per supplier and module in `supplier_module_rules`, with the documents they were read from.
 * They never touch `suppliers.rules_json`, which holds only what is written by hand: `rulesLevel` in affiliations.ts puts the levels together.
 * With the module off its row stays, and so do the rules of its agency.
 * `suppliers.module_id` = the supplier itself is the module's, so it is hidden with it (`module-scope.ts`): one added by hand only gets the rules.
 */
import { styled } from '../../db/text-case.js';
import { inTransaction, sqlite } from '../../db/connection.js';
import { adoptZones, placeHandChanges, returnToModule } from '../../db/rule-levels.js';
import type { ActiveModule } from '../../plugins/index.js';
import { allOff, reportFailure } from '../../plugins/loader.js';
import { onlyDifferences, OTHER_RULE_KEYS, plainRuleValue, RULE_FIELD_OF, type RuleDifferences } from '../../../../shared/src/supplier-rule-fields.js';
import { isPlaceholder, type ModuleLevel, SUPPLIER_KEYS } from './affiliations.js';
import { MANDATE_TO_CONFIGURE } from './supplier-info.js';

type Rules = Record<string, unknown>;

function moduleValues(rules: object): Rules {
  const out: Rules = {};
  for (const [k, v] of Object.entries(rules)) {
    const field = RULE_FIELD_OF.get(k);
    const value = field ? plainRuleValue(field, v) : v;
    if ((field || OTHER_RULE_KEYS.has(k)) && value !== null && value !== undefined) out[k] = value;
  }
  return out;
}
const hasOtherParts = (rules: Rules): boolean => Object.keys(rules).some((k) => !RULE_FIELD_OF.has(k) && !SUPPLIER_KEYS.has(k));

/** Le regole che un modulo porta per un fornitore. */
export function saveModuleRules(supplierId: number, moduleId: string, rules: Rules): void {
  sqlite.prepare(`INSERT INTO supplier_module_rules (supplier_id, module_id, rules_json, updated_at) VALUES (?, ?, ?, ?)
    ON CONFLICT(supplier_id, module_id) DO UPDATE SET rules_json = excluded.rules_json, updated_at = excluded.updated_at WHERE rules_json <> excluded.rules_json`)
    .run(supplierId, moduleId, JSON.stringify(rules), new Date().toISOString());
}

/**
 * Fornitore del catalogo delle versioni senza moduli: ha una priorità sua, la categoria «da configurare» o parti che nessuno scrive a mano. La
 * pagina crea ogni fornitore con priorità 99 e categoria «disponibile», e non le cambia più: nel dubbio il fornitore è dell'utente.
 */
const isFromCatalog = (s: { category: string; rank: number }, rules: Rules): boolean => s.rank !== 99 || s.category === MANDATE_TO_CONFIGURE || hasOtherParts(rules);

/** At startup: adds the missing suppliers and saves the rules of the active modules. */
export function applyModuleRules(modules: ActiveModule[]): void {
  const enabled = new Set((sqlite.prepare('SELECT id FROM modules WHERE enabled = 1').all() as Array<{ id: string }>).map((m) => m.id));
  const brings = (id: string, slug: string) => modules.some((m) => m.id === id && m.plugin.suppliers?.some((s) => s.slug === slug));
  const loaded = new Set(modules.map((m) => m.id));
  const find = sqlite.prepare('SELECT id, name, rules_json as rules, module_id as moduleId, category, priority_rank as rank FROM suppliers WHERE slug = ?');
  const findByVat = sqlite.prepare('SELECT id, name, rules_json as rules, module_id as moduleId, category, priority_rank as rank FROM suppliers WHERE partita_iva = ?');
  const removed = sqlite.prepare('SELECT 1 FROM removed_suppliers WHERE slug = ?');
  const known = sqlite.prepare('SELECT 1 FROM supplier_module_rules WHERE supplier_id = ? LIMIT 1');
  const has = sqlite.prepare('SELECT 1 FROM supplier_module_rules WHERE supplier_id = ? AND module_id = ?');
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
  adoptZones();

  function applyOne(m: ActiveModule): void {
    inTransaction(() => {
      for (const s of [...(m.plugin.suppliers ?? [])].sort((a, b) => a.name.localeCompare(b.name, 'it'))) {
        const module = moduleValues(s.rules);
        const vat = s.partitaIva ? s.partitaIva.toUpperCase().replace(/\s+/g, '').replace(/^IT/, '') : null;
        // Livello 3: aggancio prima per P.IVA (su fornitori da fonti autorevoli/utente), poi per slug
        const matchedByVat = vat ? (findByVat.get(vat) as { id: number; name: string; rules: string; moduleId: string | null; category: string; rank: number } | undefined) : undefined;
        const found = matchedByVat ?? (find.get(s.slug) as { id: number; name: string; rules: string; moduleId: string | null; category: string; rank: number } | undefined);
        if (!found) {
          // Eliminato o unito a un altro dall'utente: non torna a ogni avvio
          if (removed.get(s.slug)) continue;
          const info = sqlite.prepare(`INSERT INTO suppliers (slug, name, category, priority_rank, is_active_mandate, rules_json, notes, partita_iva, is_active, module_id, updated_at) VALUES (?, ?, ?, 99, 0, ?, NULL, ?, 1, ?, ?)`)
            .run(s.slug, s.name, MANDATE_TO_CONFIGURE, JSON.stringify({ slug: s.slug, name: styled('NOME', s.name), priorityRank: 99, isActiveMandate: false }), vat, m.id, now);
          saveModuleRules(Number(info.lastInsertRowid), m.id, module);
          continue;
        }
        // Un fornitore aggiunto dall'utente o importato da ARERA (`module_id IS NULL`) non diventa mai di proprietà del modulo
        if (matchedByVat && found.moduleId === null && !isFromCatalog(found, JSON.parse(found.rules) as Rules)) {
          saveModuleRules(found.id, m.id, module);
          continue;
        }
        const written = JSON.parse(found.rules) as Rules;
        // Un fornitore del vecchio catalogo, visto per la prima volta: le regole generali erano una copia di queste, a mano c'è solo ciò che cambia
        const old = !known.get(found.id) && found.moduleId === null && isFromCatalog(found, written);
        if (old && !isPlaceholder(written)) {
          const hand: RuleDifferences = onlyDifferences(module, Object.fromEntries([...RULE_FIELD_OF.keys()].map((k) => [k, written[k] ?? null])));
          sqlite.prepare('UPDATE suppliers SET rules_json = ? WHERE id = ?').run(JSON.stringify(Object.fromEntries(Object.entries(written).filter(([k]) => SUPPLIER_KEYS.has(k)))), found.id);
          placeHandChanges(found.id, m.id, hand);
        }
        if (old || (found.moduleId !== null && found.moduleId !== m.id && !holds(found.moduleId, s.slug))) sqlite.prepare('UPDATE suppliers SET module_id = ? WHERE id = ?').run(m.id, found.id);
        if (!has.get(found.id, m.id)) returnToModule(found.id, s.slug, m.id, module);
        saveModuleRules(found.id, m.id, module);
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

export interface RulesOrigin {
  moduleId: string;
  moduleName: string;
  /** ON: its rules are followed · PROBLEM: on, but it does not work now · OFF: turned off or gone, the rules stay in force · DROPPED: works, but no longer brings this supplier */
  state: 'ON' | 'PROBLEM' | 'OFF' | 'DROPPED';
  /** Values of the module for the fields changed by hand on this level; null = empty in the module */
  changed: Record<string, unknown>;
}

/** Where the rules of a level come from. `modules` = the active ones, `hand` = the changes by hand of that level. */
export function rulesOrigins(modules: ActiveModule[]): (slug: string, module: ModuleLevel | null, hand: RuleDifferences) => RulesOrigin | null {
  const known = new Map((sqlite.prepare('SELECT id, name, enabled FROM modules').all() as Array<{ id: string; name: string; enabled: number }>).map((m) => [m.id, m]));
  return (slug, module, hand) => {
    if (!module) return null;
    const active = modules.find((m) => m.id === module.moduleId);
    const info = known.get(module.moduleId);
    const state = active ? (active.plugin.suppliers?.some((s) => s.slug === slug) ? 'ON' : 'DROPPED') : info?.enabled && !allOff() ? 'PROBLEM' : 'OFF';
    return { moduleId: module.moduleId, moduleName: info?.name ?? module.moduleId, state, changed: Object.fromEntries(Object.keys(hand).filter((k) => RULE_FIELD_OF.has(k)).map((k) => [k, module.rules[k] ?? null])) };
  };
}
