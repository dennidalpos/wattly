import { sqlite } from '../db/connection.js';

export interface AppSettings {
  orgName: string;
  orgSubtitle: string;
  /** Ragione sociale della mandataria riportata sulle PDA (campo "Nome agenzia") */
  agencyName: string;
  autoSyncEnabled: boolean;
  autoSyncHour: number; // 0-23, ora locale del server
  expiryWarningDays: number;
  /** Backup automatico (audit 19/12/2026): cartella di destinazione, ora, copie del database da conservare */
  backupEnabled: boolean;
  backupHour: number;
  backupDir: string;
  backupKeep: number;
}

const DEFAULTS: AppSettings = {
  orgName: 'Wattly',
  orgSubtitle: 'Agenzia plurimandataria',
  agencyName: '',
  autoSyncEnabled: true,
  autoSyncHour: 6,
  expiryWarningDays: 60,
  backupEnabled: true,
  backupHour: 13,
  backupDir: '',
  backupKeep: 14
};

/** Impostazioni che vedono solo gli amministratori (percorsi del server). */
export const ADMIN_ONLY_SETTINGS = ['backupEnabled', 'backupHour', 'backupDir', 'backupKeep'] as const;

export function getSettings(): AppSettings {
  const rows = sqlite.prepare('SELECT key, value FROM app_settings').all() as Array<{ key: string; value: string }>;
  const out: AppSettings = { ...DEFAULTS };
  for (const r of rows) {
    if (!(r.key in DEFAULTS)) continue;
    try {
      (out as unknown as Record<string, unknown>)[r.key] = JSON.parse(r.value);
    } catch { /* ignore malformed */ }
  }
  return out;
}

export function saveSettings(patch: Partial<AppSettings>): AppSettings {
  const now = new Date().toISOString();
  const stmt = sqlite.prepare(
    'INSERT INTO app_settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at'
  );
  for (const [k, v] of Object.entries(patch)) {
    if (!(k in DEFAULTS) || v === undefined) continue;
    stmt.run(k, JSON.stringify(v), now);
  }
  return getSettings();
}
