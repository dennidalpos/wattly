/**
 * What a module can bring (folder `<data>/moduli/<id>`, outside Git and the program: see *Modules* in CONTRIBUTING.md).
 * Wattly works without any of them: an empty supplier catalog, no portal connector, no supplier PDA templates.
 */
import type { RuleIssue, SupplierRulesConfig } from '../../../shared/src/supplier-rules-engine.js';
import type { PdaTemplate } from '../pda/pda-types.js';
import type { PortalRow } from '../services/portals/portal-accounts.js';
import type { BillHints } from '../services/documents/doc-extract.js';

/**
 * Supplier of the initial catalog: only its name and the rules of its documents. Mandate, priority, notes and the
 * agency's own phone numbers depend on who installs Wattly, so they start "to be configured".
 */
export interface SeedSupplier {
  slug: string;
  name: string;
  /** Optional VAT number (11 digits) used first to attach module rules to an existing authoritative/configured supplier. */
  partitaIva?: string;
  rules: Omit<SupplierRulesConfig, 'slug' | 'name' | 'priorityRank' | 'isActiveMandate' | 'qcInternalNumbers'>;
}

export interface PortalLoginResult {
  ok: boolean;
  code: 'OK' | 'INVALID_CREDENTIALS' | 'MFA_REQUIRED' | 'UNREACHABLE';
  message?: string;
  displayName?: string | null;
}

export type PortalSyncStep = 'login' | 'pratiche' | 'provvigioni' | 'modulistica';

export interface PortalSyncOptions {
  trigger?: 'manuale' | 'automatica';
  password?: string;
  steps?: PortalSyncStep[];
  forceDocuments?: boolean;
}

export interface PortalSyncJob {
  status: 'running' | 'ok' | 'partial' | 'error';
  trigger: 'manuale' | 'automatica';
  startedAt: string;
  finishedAt: string | null;
  currentStep: string;
  log: string[];
  result: unknown;
}

/** Connector to a kind of portal (login, contract status, commission plans, documents). */
export interface PortalConnector {
  /** Kind of portal it reads, saved with each portal (`portals.adapter`): lowercase letters, digits, hyphens. Two active modules cannot share it. */
  adapter: string;
  /** Name and address (complete, http or https) of the portal: Wattly registers it at the first start with the module on. Without it the name is the module's and the user writes the address. */
  site?: { name: string; url: string };
  testLogin(portal: PortalRow, username: string, password: string): Promise<PortalLoginResult>;
  /**
   * Starts an update and returns at once. Wattly calls it for the button and once a day (`portal-scheduler.ts`): when the update ends, also
   * with an error, the connector writes `last_sync_at` in `portal_accounts`, otherwise Wattly starts it again ten minutes later.
   */
  startSync(userId: number, portalId: number, opts?: PortalSyncOptions): PortalSyncJob;
  getJob(userId: number, portalId: number): PortalSyncJob | undefined;
  /** Contract status file exported from the portal (Settings → Data → contract status from a file). */
  importContractsFile?: (portalId: number, userId: number, file: Buffer, source: string) => Promise<unknown>;
  /**
   * Downloaded commission plans not to show (they stay in the database): receives all the entries of one supplier,
   * returns one flag per entry. When in doubt the entry must stay visible.
   */
  hiddenPlans?(entries: Array<{ tipologia: string | null; offerta: string | null }>): boolean[];
}

export interface TerritorialCheckParams {
  supplierSlug: string;
  commodity?: 'LUCE' | 'GAS' | 'DUAL';
  comune?: string | null;
  provincia?: string | null;
  cap?: string | null;
  remiCode?: string | null;
  /** Affiliation whose zones apply (`a:<agency id>` or `diretti`): see `zoneCondition` in services/suppliers/affiliations.ts. */
  affiliation?: string | null;
}

export interface TerritorialCheckResult {
  status: 'OK' | 'WARNING' | 'BLOCKED' | 'NOT_APPLICABLE';
  blockers: RuleIssue[];
  warnings: RuleIssue[];
  info: RuleIssue[];
  matches: Array<Record<string, unknown>>;
}

export interface TerritorialRules {
  check(params: TerritorialCheckParams): TerritorialCheckResult;
}

/** Default export of a module's `index.js`. Every part is optional. */
export interface WattlyModule {
  /** Suppliers with their rules: added when missing; the rules of the ones already there follow `services/suppliers/module-rules.ts`. */
  suppliers?: SeedSupplier[];
  /** PDA (contract proposal) templates, one per supplier PDF. Two active modules cannot share an id. */
  pdaTemplates?: PdaTemplate[];
  /** Extra patterns to recognise the current supplier on a bill (the catalog names are always used); the expression has the `g` flag, matches are counted. */
  supplierPatterns?: Array<{ name: string; re: RegExp }>;
  /** Distributors, VAT numbers and email domains of the suppliers, to read bills more accurately. */
  billHints?: BillHints;
  portal?: PortalConnector;
  territorial?: TerritorialRules;
}
