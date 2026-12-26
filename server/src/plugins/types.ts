/**
 * Extension points for an installation's private modules (`server/src/private/`, excluded from Git).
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

/** Connector to the mandators' portals (login, contract status, commission plans, documents). */
export interface PortalConnector {
  testLogin(portal: PortalRow, username: string, password: string): Promise<PortalLoginResult>;
  startSync(userId: number, portalId: number, opts?: PortalSyncOptions): PortalSyncJob;
  getJob(userId: number, portalId: number): PortalSyncJob | undefined;
  startScheduler(): void;
  /** Contract status file exported from the portal (Tools → contract status from a portal file). */
  importContractsFile?(portalId: number, userId: number, file: Buffer, source: string): Promise<unknown>;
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

export interface WattlyPlugin {
  name: string;
  /** Suppliers added to the catalog on first start (and when missing), with the mandate to be configured. */
  suppliers?: SeedSupplier[];
  /** PDA (contract proposal) templates, one per supplier PDF. */
  pdaTemplates?: PdaTemplate[];
  /** Extra patterns to recognise the current supplier on a bill (the catalog names are always used). */
  supplierPatterns?: Array<{ name: string; re: RegExp }>;
  /** Distributors, VAT numbers and email domains of the suppliers, to read bills more accurately. */
  billHints?: BillHints;
  portal?: PortalConnector;
  territorial?: TerritorialRules;
}
