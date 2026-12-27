/**
 * Modules on in this process, and what they bring, put together. `loader.ts` fills the list at startup; the rest of the program only asks here.
 * The order is the one in which the user turned them on.
 */
import type { RuleIssue } from '../../../shared/src/supplier-rules-engine.js';
import type { PdaTemplate } from '../pda/pda-types.js';
import type { BillHints } from '../services/documents/doc-extract.js';
import type { PortalConnector, TerritorialCheckParams, TerritorialCheckResult, WattlyModule } from './types.js';

export type * from './types.js';

export interface ActiveModule {
  id: string;
  name: string;
  version: string;
  plugin: WattlyModule;
  /** TRANSITION: see `legacy.ts` */
  builtIn?: boolean;
}

export const activeModules: ActiveModule[] = [];

const each = <K extends keyof WattlyModule>(key: K): Array<NonNullable<WattlyModule[K]>> =>
  activeModules.flatMap((m) => { const part = m.plugin[key]; return part ? [part as NonNullable<WattlyModule[K]>] : []; });

/** Connector that reads this kind of portal; undefined when its module is off or missing (and for link-only portals). */
export const connectorOf = (adapter: string): PortalConnector | undefined => each('portal').find((p) => p.adapter === adapter);

/** Kinds of portal that can be read now, with the name of the module. */
export const readableAdapters = (): Array<{ adapter: string; name: string }> =>
  activeModules.flatMap((m) => (m.plugin.portal ? [{ adapter: m.plugin.portal.adapter, name: m.name }] : []));

/** PDA templates: one per supplier PDF (empty without modules). */
export const pdaTemplates = (): PdaTemplate[] => each('pdaTemplates').flat();

export const modulePatterns = (): Array<{ name: string; re: RegExp }> => each('supplierPatterns').flat();

/** One expression that matches when any of them does. */
function anyOf(list: Array<RegExp | undefined>): RegExp | undefined {
  const all = list.filter((r) => r !== undefined);
  if (!all.length) return undefined;
  const flags = [...new Set(all.flatMap((r) => r.flags.split('')))].filter((f) => f !== 'g' && f !== 'y').join('');
  return new RegExp(all.map((r) => `(?:${r.source})`).join('|'), flags);
}

export function billHints(): BillHints {
  const all = each('billHints');
  return {
    distributors: all.flatMap((h) => h.distributors ?? []),
    issuerTaxIds: new Set(all.flatMap((h) => [...(h.issuerTaxIds ?? [])])),
    issuerEmailDomain: anyOf(all.map((h) => h.issuerEmailDomain)),
    issuerEmailLocal: anyOf(all.map((h) => h.issuerEmailLocal))
  };
}

const STATUSES = ['NOT_APPLICABLE', 'OK', 'WARNING', 'BLOCKED'] as const;
const LISTS = ['blockers', 'warnings', 'info', 'matches'] as const;

/** The result of a module as plain data, or an error when it is not made as `TerritorialCheckResult`. */
function readZones(raw: unknown): TerritorialCheckResult {
  const r = JSON.parse(JSON.stringify(raw)) as TerritorialCheckResult;
  const isObject = (x: unknown) => x !== null && typeof x === 'object' && !Array.isArray(x);
  const issue = (x: unknown) => isObject(x) && ['BLOCKER', 'WARNING', 'INFO'].includes((x as RuleIssue).severity)
    && (['code', 'title', 'detail'] as const).every((k) => typeof (x as RuleIssue)[k] === 'string');
  if (!STATUSES.includes(r.status) || !LISTS.every((k) => Array.isArray(r[k]) && r[k].every(k === 'matches' ? isObject : issue))) throw new Error(`risultato non valido: ${JSON.stringify(r).slice(0, 300)}`);
  return r;
}

/** Zone checks of every module: the strictest result counts, the same message appears once. A check that fails says so, it does not pass for good. */
export function checkZones(params: TerritorialCheckParams): TerritorialCheckResult {
  const out: TerritorialCheckResult = { status: 'NOT_APPLICABLE', blockers: [], warnings: [], info: [], matches: [] };
  for (const m of activeModules) {
    if (!m.plugin.territorial) continue;
    let r: TerritorialCheckResult;
    try {
      r = readZones(m.plugin.territorial.check(params));
    } catch (e) {
      console.error(`[Moduli] ${m.id}: controllo delle zone non riuscito`, e);
      r = { status: 'WARNING', blockers: [], info: [], matches: [], warnings: [{ severity: 'WARNING', code: 'ZONE_NON_CONTROLLATE', title: 'Zone non controllate', detail: `Il controllo delle zone del modulo «${m.name}» non è riuscito: verificale a mano.` }] };
    }
    if (STATUSES.indexOf(r.status) > STATUSES.indexOf(out.status)) out.status = r.status;
    for (const k of LISTS) {
      const seen = new Set(out[k].map((x) => JSON.stringify(x)));
      (out[k] as unknown[]).push(...r[k].filter((x) => !seen.has(JSON.stringify(x))));
    }
  }
  return out;
}
