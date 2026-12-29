// Aggiornamento automatico dei portali: ogni portale ha la sua regola (attiva o no, ora di partenza), una volta al giorno.
import { sqlite } from '../../db/connection.js';
import { isWebAddress } from '../../../../shared/src/validators.js';
import type { PortalAccountRow, PortalRow } from './portal-accounts.js';
import { getSettings } from '../system/settings.js';

interface PortalSchedule {
  enabled: boolean;
  /** Ora locale del server, 0-23 */
  hour: number;
}

/** Regola del portale, salvata nella sua configurazione. Senza una regola propria valgono i valori generali di prima. */
export function scheduleOf(portal: Pick<PortalRow, 'config_json'>): PortalSchedule {
  const s = getSettings();
  const base = { enabled: s.autoSyncEnabled, hour: s.autoSyncHour };
  try {
    const own = (JSON.parse(portal.config_json || '{}') as { schedule?: Partial<PortalSchedule> }).schedule;
    return {
      enabled: typeof own?.enabled === 'boolean' ? own.enabled : base.enabled,
      hour: Number.isInteger(own?.hour) && own!.hour! >= 0 && own!.hour! <= 23 ? own!.hour! : base.hour
    };
  } catch {
    return base;
  }
}

const slot = (day: Date, hour: number, shift = 0) => new Date(day.getFullYear(), day.getMonth(), day.getDate() + shift, hour);

/**
 * Prossimo giro automatico, o null se la regola è spenta. Un orario già passato e mai servito (server spento) dà `now`:
 * si recupera subito. Conta l'ultimo aggiornamento di qualsiasi tipo, quindi uno manuale prima dell'ora non la salta.
 */
export function nextRun(schedule: PortalSchedule, lastSyncAt: string | null, now = new Date()): Date | null {
  if (!schedule.enabled) return null;
  const today = slot(now, schedule.hour);
  const reached = now >= today;
  const latest = reached ? today : slot(now, schedule.hour, -1);
  if (!lastSyncAt || Date.parse(lastSyncAt) < latest.getTime()) return now;
  return reached ? slot(now, schedule.hour, 1) : today;
}

/** Prossimo giro per l'accesso di un agente: serve l'indirizzo, la password salvata e l'automatico acceso anche da lui. */
export function nextRunFor(portal: PortalRow, account: PortalAccountRow | undefined, now = new Date()): Date | null {
  if (!account?.secret_enc || !account.auto_sync || !portal.active || !isWebAddress(portal.base_url)) return null;
  return nextRun(scheduleOf(portal), account.last_sync_at, now);
}

/** Accessi da aggiornare adesso; `adapter` = solo quelli dei portali di questo tipo. */
export function dueAccounts(now = new Date(), adapter?: string): Array<{ userId: number; portalId: number }> {
  const rows = sqlite
    .prepare(
      `SELECT pa.user_id as userId, pa.portal_id as portalId, pa.last_sync_at as lastSyncAt, p.config_json, p.adapter, p.base_url FROM portal_accounts pa
       JOIN users u ON u.id = pa.user_id JOIN portals p ON p.id = pa.portal_id
       WHERE pa.auto_sync = 1 AND pa.secret_enc IS NOT NULL AND u.active = 1 AND p.active = 1 ORDER BY pa.id`
    )
    .all() as Array<{ userId: number; portalId: number; lastSyncAt: string | null; config_json: string; adapter: string; base_url: string }>;
  return rows
    .filter((r) => (!adapter || r.adapter === adapter) && isWebAddress(r.base_url))
    .filter((r) => { const next = nextRun(scheduleOf(r), r.lastSyncAt, now); return next !== null && next <= now; })
    .map(({ userId, portalId }) => ({ userId, portalId }));
}
