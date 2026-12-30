import type { RulesOrigin } from '../components/suppliers/ModuleRules';
import type { RuleSourcesInfo } from '../components/suppliers/RuleSources';
import { onlyDifferences, RULE_FIELD_OF, type RuleDifferences, withDifferences } from '@shared/supplier-rule-fields';
import { tr } from '../i18n';

/** Canale con cui si vende un fornitore: un'agenzia (`a:<id>`) o «Fornitori diretti» (`diretti`). */
export interface Affiliation { key: string; name: string }
export interface SupplierAffiliation extends Affiliation {
  /** La vende anche l'utente, con un suo mandato attivo */
  own: boolean;
  /** Regole che valgono prima delle modifiche a mano: quelle del fornitore con quelle del modulo dell'agenzia */
  base: Record<string, unknown>;
  /** Il modulo dell'agenzia porta regole per questo fornitore */
  fromModule: boolean;
  hasRules: boolean;
  rulesOrigin: RulesOrigin | null;
  sources: RuleSourcesInfo;
  /** Modifiche a mano rispetto a `base`: una può essere oggi uguale */
  differences: RuleDifferences;
  /** Impronta delle regole lette: si rimanda salvando */
  rulesVersion: string;
  ownZones: boolean;
  /** Tabelle di comuni e REMI che valgono per questa affiliazione */
  territorialSources: Array<{ file: string; date: string }>;
}
/** Regole usate da una verifica; `key` vuoto = quelle del fornitore. `differs` = per questo fornitore cambia da un'affiliazione all'altra. */
export interface RulesOf { key: string | null; name: string | null; differs: boolean }

/** Pagina di un'agenzia, dei fornitori diretti o di un'altra provenienza. */
export const agencyPage = (key: string): string => `/fornitori/agenzie/${key}`;
export const affiliationName = (a: Affiliation): string => (a.key === 'diretti' ? tr('Fornitori diretti') : a.name);
/** Regole che valgono per un'affiliazione. */
export const rulesInForce = (a: SupplierAffiliation): Record<string, unknown> => withDifferences(a.base, a.differences);
/** Ciò che per un'affiliazione cambia davvero rispetto alle regole del fornitore (`rules`). */
export const changesFrom = (rules: object, a: SupplierAffiliation): RuleDifferences => { const now = rulesInForce(a); return onlyDifferences(rules, Object.fromEntries([...RULE_FIELD_OF.keys()].map((k) => [k, now[k] ?? null]))); };
export const hasDifferences = (a: SupplierAffiliation, rules: object): boolean => a.ownZones || Object.keys(changesFrom(rules, a)).length > 0;

/** Di chi sono le regole usate, solo quando non è ovvio. */
export const rulesOfText = (r?: RulesOf | null): string =>
  !r?.differs ? '' : r.key ? tr('Regole di {{name}}', { name: affiliationName({ key: r.key, name: r.name || '' }) }) : tr('Regole del fornitore');
