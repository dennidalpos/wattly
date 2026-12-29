import { onlyDifferences, type RuleDifferences } from '@shared/supplier-rule-fields';
import { tr } from '../i18n';

/** Canale con cui si vende un fornitore: un'agenzia (`a:<id>`) o «Fornitori diretti» (`diretti`). */
export interface Affiliation { key: string; name: string }
export interface SupplierAffiliation extends Affiliation {
  /** La vende anche l'utente, con un suo mandato attivo */
  own: boolean;
  /** Regole fissate al posto di quelle generali del fornitore: una può essere oggi uguale alla generale */
  differences: RuleDifferences;
  /** Impronta delle regole lette: si rimanda salvando */
  rulesVersion: string;
  ownZones: boolean;
  /** Tabelle di comuni e REMI che valgono per questa affiliazione */
  territorialSources: Array<{ file: string; date: string }>;
}
/** Regole usate da una verifica; `key` vuoto = generali. `differs` = per questo fornitore cambia da un'affiliazione all'altra. */
export interface RulesOf { key: string | null; name: string | null; differs: boolean }

/** Pagina di un'agenzia, dei fornitori diretti o di un'altra provenienza. */
export const agencyPage = (key: string): string => `/fornitori/agenzie/${key}`;
export const affiliationName = (a: Affiliation): string => (a.key === 'diretti' ? tr('Fornitori diretti') : a.name);
/** Le regole o le zone cambiano davvero rispetto a quelle generali (`rules`). */
export const hasDifferences = (a: SupplierAffiliation, rules: object): boolean => a.ownZones || Object.keys(onlyDifferences(rules, a.differences)).length > 0;

/** Di chi sono le regole usate, solo quando non è ovvio. */
export const rulesOfText = (r?: RulesOf | null): string =>
  !r?.differs ? '' : r.key ? tr('Regole di {{name}}', { name: affiliationName({ key: r.key, name: r.name || '' }) }) : tr('Regole generali');
