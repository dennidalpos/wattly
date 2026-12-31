import { sqlite } from '../../db/connection.js';
import type { TextCase } from '../../../../shared/src/text-case.js';
import type { WaitingThresholds } from '../../../../shared/src/waiting-contracts.js';

export type CatalogAutoUpdate = 'OFF' | 'WEEKLY' | 'MONTHLY';

interface AppSettings extends WaitingThresholds {
  /** Vuoto finché non lo si scrive: al suo posto compare «Wattly» */
  orgName: string;
  orgSubtitle: string;
  /** Ragione sociale della mandataria riportata sulle PDA (campo "Nome agenzia") */
  agencyName: string;
  /** Aggiornamento automatico dei portali: valori di partenza per chi non ha una regola propria (vedi portal-schedule.ts) */
  autoSyncEnabled: boolean;
  autoSyncHour: number; // 0-23, ora locale del server
  expiryWarningDays: number;
  /** Backup automatico (audit 19/12/2026): cartella di destinazione, ora, copie del database da conservare */
  backupEnabled: boolean;
  backupHour: number;
  backupDir: string;
  backupKeep: number;
  /** Logo dell'organizzazione come data URL (PNG, JPEG, WebP o SVG, al massimo 512 KB); vuoto = icona di Wattly. */
  orgLogo: string;
  /** Mappa degli indirizzi con OpenStreetMap: spenta, nessun indirizzo esce dal server. */
  mapsEnabled: boolean;
  /** L'amministratore segue da solo i clienti: nei primi passi non serve creare un agente. */
  worksAlone: boolean;
  /** Registro attività: per quanti mesi si tengono gli eventi. Si cambia dalla sua pagina (routes/audit.ts). */
  auditMonths: number;
  /** Come si scrivono i campi: si cambia con `changeTextCase` (db/text-case.ts), che riscrive anche i dati salvati. */
  textCase: TextCase;
  /** Aggiornamento automatico dell'elenco ufficiale dei venditori (opt-in, spento di default). */
  catalogAutoUpdate: CatalogAutoUpdate;
  /** Data/ora ISO dell'ultimo tentativo automatico sull'elenco ufficiale. */
  catalogLastAutoCheck: string;
}

export const AUDIT_MONTHS = { min: 6, max: 24, initial: 12 };

const DEFAULTS: AppSettings = {
  orgName: '',
  orgSubtitle: '',
  agencyName: '',
  autoSyncEnabled: true,
  autoSyncHour: 6,
  // Le proposte di rinnovo arrivano almeno 3 mesi prima della scadenza: l'avviso viene prima
  expiryWarningDays: 120,
  waitingDraftDays: 3,
  waitingSignedDays: 2,
  waitingProcessDays: 15,
  backupEnabled: true,
  backupHour: 13,
  backupDir: '',
  backupKeep: 14,
  orgLogo: '',
  mapsEnabled: true,
  worksAlone: false,
  auditMonths: AUDIT_MONTHS.initial,
  textCase: 'MAIUSCOLO',
  catalogAutoUpdate: 'OFF',
  catalogLastAutoCheck: ''
};

/** Impostazioni delle copie di sicurezza: le vede e le salva anche chi ha solo il permesso delle copie, gli altri ruoli no. */
export const BACKUP_SETTINGS = ['backupEnabled', 'backupHour', 'backupDir', 'backupKeep'] as const;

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

/** Tipi di immagine accettati per il logo, con la loro intestazione data URL. */
export const LOGO_DATA_URL_RE = /^data:(image\/(?:png|jpeg|webp|svg\+xml));base64,([A-Za-z0-9+/]+={0,2})$/;
export const LOGO_MAX_BYTES = 512 * 1024;

/** Logo salvato come byte e tipo, oppure null. Una versione breve serve al browser per ricaricarlo solo quando cambia. */
export function getOrgLogo(): { type: string; data: Buffer; version: string } | null {
  const m = LOGO_DATA_URL_RE.exec(getSettings().orgLogo || '');
  if (!m) return null;
  const data = Buffer.from(m[2], 'base64');
  let h = 0;
  for (let i = 0; i < data.length; i += 97) h = (h * 31 + data[i]) >>> 0;
  return { type: m[1], data, version: `${data.length.toString(36)}${h.toString(36)}` };
}
