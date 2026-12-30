// Portali dei mandanti e account degli agenti: dati nel database, comuni a qualsiasi connettore.
import { sqlite } from '../../db/connection.js';

export interface PortalRow {
  id: number;
  slug: string;
  name: string;
  base_url: string;
  adapter: string;
  config_json: string;
  active: number;
  /** Modulo che lo legge; null finché nessun modulo l'ha adottato */
  module_id: string | null;
}

/** Tipo dei portali di solo collegamento, prima della 1.6.0: le righe restano, ma non si vedono e non si modificano più. L'indirizzo è nel sito dell'agenzia. */
export const LINK_ONLY = 'solo-link';

export interface PortalAccountRow {
  id: number;
  user_id: number;
  portal_id: number;
  username: string;
  secret_enc: string | null;
  auto_sync: number;
  portal_display_name: string | null;
  last_login_at: string | null;
  last_sync_at: string | null;
  last_sync_status: string | null;
  last_error: string | null;
}

/** Sito a cui vanno nome utente e password: di solito quello dell'indirizzo, ma la pagina di accesso può essere altrove. Vuoto se l'indirizzo è da completare. */
export function loginSite(portal: Pick<PortalRow, 'base_url' | 'config_json'>): string {
  try {
    const { loginPath } = JSON.parse(portal.config_json || '{}') as { loginPath?: string };
    return new URL(loginPath || '/login', new URL(portal.base_url).origin).origin;
  } catch {
    return '';
  }
}

export function getPortal(id: number): PortalRow | undefined {
  return sqlite.prepare('SELECT * FROM portals WHERE id = ?').get(id) as PortalRow | undefined;
}

export function listPortals(activeOnly = false): PortalRow[] {
  return sqlite.prepare(`SELECT * FROM portals ${activeOnly ? 'WHERE active = 1' : ''} ORDER BY id`).all() as unknown as PortalRow[];
}

export function getAccount(userId: number, portalId: number): PortalAccountRow | undefined {
  return sqlite.prepare('SELECT * FROM portal_accounts WHERE user_id = ? AND portal_id = ?').get(userId, portalId) as PortalAccountRow | undefined;
}

export function lastRun(userId: number, portalId: number): Record<string, unknown> | undefined {
  return sqlite
    .prepare('SELECT id, trigger_kind, status, started_at, finished_at, summary_json, log_text FROM portal_sync_runs WHERE user_id = ? AND portal_id = ? ORDER BY id DESC LIMIT 1')
    .get(userId, portalId) as Record<string, unknown> | undefined;
}
