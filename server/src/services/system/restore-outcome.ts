/**
 * Dopo un ripristino chiesto dalla pagina: che cosa si dice all'amministratore, e che cosa aspetta la sua conferma.
 * Con i dati di qualche giorno fa gli avvisi email già mandati ripartirebbero e i portali si leggerebbero un minuto dopo l'avvio, magari con
 * password cambiate nel frattempo. Le impostazioni non si toccano: avvisi e letture automatiche stanno fermi finché chi amministra non legge
 * l'esito e li fa ripartire. A mano si può sempre.
 */
import { DATA_DIR, inTransaction, sqlite } from '../../db/connection.js';
import { visiblePortal } from '../modules/module-scope.js';
import { forgetNote, removeAside, removeLeftovers, removeOldAsides, settled, type RestoreNote } from '../../db/restore-exchange.js';

interface RestoreOutcome {
  id: string;
  ok: boolean;
  at: string;
  by: string;
  folder: string;
  copy: string;
  /** Cartella con i dati di prima; null se il ripristino non è riuscito e sono al loro posto. */
  aside: string | null;
  safety: string | null;
  reason: string | null;
  modulesOff: string[];
  passwords: 'ok' | 'unreadable' | 'none';
  /** Letto da un amministratore, che ha fatto ripartire avvisi e letture. */
  seen: boolean;
  /** Avvisi e letture sono fermi: dopo un ripristino riuscito, o uno non riuscito quando lo erano già. */
  paused: boolean;
}

const KEY = '_lastRestore';
/** Impostazioni che riguardano questo PC e non l'archivio: dopo un ripristino restano quelle di adesso. */
const PC_SETTINGS = ['backupEnabled', 'backupHour', 'backupDir', 'backupKeep', '_lastBackup'];

const read = (key: string) => (sqlite.prepare('SELECT value FROM app_settings WHERE key = ?').get(key) as { value: string } | undefined)?.value ?? null;
const write = (key: string, value: string) => {
  sqlite.prepare('INSERT INTO app_settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at')
    .run(key, value, new Date().toISOString());
};

/** Da portare nel database ripristinato: null = non impostata, vale il valore predefinito. */
export const settingsOfThisPc = (): Record<string, string | null> => Object.fromEntries(PC_SETTINGS.map((k) => [k, read(k)]));

export function lastRestore(): RestoreOutcome | null {
  try { return JSON.parse(read(KEY) ?? 'null') as RestoreOutcome | null; } catch { return null; }
}

export async function markRestoreSeen(): Promise<void> {
  const last = lastRestore();
  if (!last) return;
  write(KEY, JSON.stringify({ ...last, seen: true }));
  if (last.ok && last.aside) {
    try {
      const removed = await removeAside(DATA_DIR, last.aside);
      if (removed) console.log(`[Ripristino] Cartella di sicurezza rimossa dopo conferma: ${last.aside}`);
    } catch (e) {
      console.error('[Ripristino] Cartella di sicurezza non rimossa:', (e as Error).message);
    }
  }
}

/** Avvisi email e letture automatiche dei portali aspettano che qualcuno legga l'esito. */
export function automaticsPaused(): boolean {
  const last = lastRestore();
  return Boolean(last?.paused && !last.seen);
}

/** Se c'è qualcosa che partirebbe da solo. */
export function automaticsWaiting(): boolean {
  let mail: { enabled?: boolean } | null = null;
  try { mail = JSON.parse(read('_mail') ?? 'null') as { enabled?: boolean } | null; } catch { /* illeggibile: gli avvisi non partono */ }
  return Boolean(mail?.enabled) || Boolean(sqlite.prepare(`SELECT 1 FROM portal_accounts pa JOIN portals p ON p.id = pa.portal_id WHERE pa.auto_sync = 1 AND pa.secret_enc IS NOT NULL AND ${visiblePortal('p')} LIMIT 1`).get());
}

function record(note: RestoreNote, ok: boolean): void {
  if (lastRestore()?.id === note.id) return; // un avvio interrotto subito dopo averlo scritto
  const at = new Date().toISOString();
  const paused = ok || automaticsPaused();
  inTransaction(() => {
    if (ok) {
      for (const [k, v] of Object.entries(note.keep ?? {})) {
        if (!PC_SETTINGS.includes(k)) continue;
        if (v === null) sqlite.prepare('DELETE FROM app_settings WHERE key = ?').run(k); else write(k, v);
      }
    }
    const outcome: RestoreOutcome = {
      id: note.id, ok, at, by: note.by, folder: note.folder, copy: note.copy, aside: ok ? note.aside : null, safety: note.safety ?? null,
      reason: ok ? null : note.reason ?? null, modulesOff: note.modulesOff ?? [], passwords: note.passwords ?? 'none', seen: false, paused
    };
    write(KEY, JSON.stringify(outcome));
    // Il registro delle attività del database ripristinato è quello della copia: la richiesta è rimasta in quello di prima
    sqlite.prepare('INSERT INTO audit_log (at, user_id, user_name, method, path, status, ip) VALUES (?, NULL, ?, ?, ?, ?, NULL)')
      .run(at, note.by, 'POST', '/api/system/restore', ok ? 200 : 500);
  });
}

/** Prima di rispondere alle richieste. */
export function recordRestore(): void {
  if (settled.kind !== 'trial' && settled.kind !== 'back') return;
  const { note } = settled;
  try { record(note, settled.kind === 'trial'); } catch (e) {
    if (settled.kind === 'trial') throw e;
    console.error('[Ripristino]', (e as Error).message); // disco pieno: i dati di prima si aprono lo stesso
  }
  if (settled.kind === 'trial') console.log(`[Ripristino] Dati della copia ${note.copy} (${note.folder}), chiesto da ${note.by}. I dati di prima sono in ${note.aside}`);
  else console.error(`[Ripristino] Copia ${note.copy} (${note.folder}) non ripristinata, i dati sono quelli di prima: ${note.reason}`);
}

/** Il server risponde: i dati della copia vanno bene, da qui non si torna più indietro da soli. */
let cleaning: Promise<void> = Promise.resolve();
export function restoreArrived(): void {
  forgetNote(DATA_DIR);
  const last = lastRestore();
  const keepName = last && !last.seen ? last.aside : null;
  cleaning = (async () => {
    await removeLeftovers(DATA_DIR);
    const removedOld = await removeOldAsides(DATA_DIR, 7, keepName);
    if (removedOld.length > 0) console.log(`[Ripristino] Rimosse ${removedOld.length} vecchie cartelle di sicurezza (> 7 giorni): ${removedOld.join(', ')}`);
  })().catch((e) => { console.error('[Ripristino] Avanzi non tolti:', (e as Error).message); });
}
/** Finisce quando gli avanzi del ripristino di prima non ci sono più. */
export const leftoversGone = (): Promise<void> => cleaning;
