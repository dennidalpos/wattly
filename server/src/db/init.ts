import crypto from 'node:crypto';
import path from 'node:path';
import { DATA_DIR, db, sqlite } from './connection.js';
import { pdfTemplateSettings } from './schema.js';
import { SCHEMA_SQL } from './schema-sql.js';
import { applyVersionedMigrations, checkSchema, currentVersion, LATEST_VERSION, readDatabaseState, StartupStop } from './versions.js';
import { activeModules, type SeedSupplier } from '../plugins/index.js';
import { loadModules } from '../plugins/loader.js';
import { orderlyStop } from '../plugins/start-guard.js';
import { applyModuleRules } from '../services/suppliers/module-rules.js';
import { MANDATE_TO_CONFIGURE } from '../services/suppliers/supplier-info.js';
import { ensureRoles } from '../services/system/permissions.js';
import { copyBeforeUpdate, UPDATE_COPIES_DIR } from '../services/system/update-copy.js';

/** Password of the first administrator, published in the README: whoever still has it can only change it. */
export const INITIAL_PASSWORD = 'admin';

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${hash}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const [salt, key] = stored.split(':');
  if (!salt || !key) return false;
  const hashBuf = crypto.scryptSync(password, salt, 64);
  const keyBuf = Buffer.from(key, 'hex');
  if (hashBuf.length !== keyBuf.length) return false;
  return crypto.timingSafeEqual(hashBuf, keyBuf);
}

/**
 * Existing installations still on the published initial password: the change becomes mandatory, for open sessions too.
 * Runs at every start, so a restored old backup is covered as well.
 */
function requireInitialPasswordChange(): void {
  const rows = sqlite.prepare('SELECT id, password_hash FROM users WHERE must_change_password = 0').all() as Array<{ id: number; password_hash: string }>;
  const flag = sqlite.prepare('UPDATE users SET must_change_password = 1 WHERE id = ?');
  for (const u of rows) if (verifyPassword(INITIAL_PASSWORD, u.password_hash)) flag.run(u.id);
}

/**
 * TRANSITION, only for `plugins/legacy.ts` (the modules use `applyModuleRules`): adds the missing suppliers of the initial catalog, in alphabetical order, with no mandate, priority or notes.
 * Suppliers already in the database are left as they are: only the missing document sources of the rules are added.
 */
export function seedSuppliers(list: SeedSupplier[], now: string): void {
  const find = sqlite.prepare('SELECT id, rules_json as rulesJson FROM suppliers WHERE slug = ?');
  const removed = sqlite.prepare('SELECT 1 FROM removed_suppliers WHERE slug = ?');
  const setRules = sqlite.prepare('UPDATE suppliers SET rules_json = ? WHERE id = ?');
  const insert = sqlite.prepare(
    `INSERT INTO suppliers (slug, name, category, priority_rank, is_active_mandate, rules_json, notes, updated_at)
     VALUES (?, ?, ?, 99, 0, ?, NULL, ?)`
  );
  for (const s of [...list].sort((a, b) => a.name.localeCompare(b.name, 'it'))) {
    const found = find.get(s.slug) as { id: number; rulesJson: string } | undefined;
    if (!found) {
      // Eliminato o unito a un altro dall'utente: non torna a ogni avvio
      if (removed.get(s.slug)) continue;
      insert.run(s.slug, s.name, MANDATE_TO_CONFIGURE, JSON.stringify({ ...s.rules, slug: s.slug, name: s.name, priorityRank: 99, isActiveMandate: false }), now);
      continue;
    }
    const rules = JSON.parse(found.rulesJson) as Record<string, unknown>;
    if (s.rules.sources?.length && !rules.sources) setRules.run(JSON.stringify({ ...rules, sources: s.rules.sources }), found.id);
  }
}

/** Prima di ogni scrittura: dati di una versione più nuova non si toccano, quelli da aggiornare si copiano così come sono. */
function protectData(): { version: number; pending: boolean } {
  const { version, pending } = readDatabaseState();
  if (version > LATEST_VERSION) {
    throw new StartupStop(`I dati sono di una versione più nuova di Wattly: il database è alla versione ${version}, questo programma arriva alla ${LATEST_VERSION}. Wattly non parte e non ha modificato i dati.
Installare di nuovo la versione più nuova di Wattly, oppure rimettere la copia dei dati fatta prima dell'aggiornamento (cartella ${UPDATE_COPIES_DIR}; i passi sono nel README, «Passare a una versione nuova con i propri dati»).`);
  }
  if (!pending) return { version, pending };
  try {
    console.log(`[Database] Aggiornamento dalla versione ${version} alla ${LATEST_VERSION}: copia dei dati di prima in ${copyBeforeUpdate(version)}`);
  } catch (e) {
    throw new StartupStop(`Prima di aggiornare il database Wattly ne salva una copia, ma la copia non è riuscita: ${(e as Error).message}. Wattly non parte e non ha modificato i dati.
Controllare lo spazio libero sul disco e che si possa scrivere nella cartella ${UPDATE_COPIES_DIR}, poi avviare di nuovo Wattly.`);
  }
  return { version, pending };
}

/** Schema, ruoli e migrazioni, tutto o niente: se l'aggiornamento di dati in uso non riesce, restano com'erano e si spiega che fare. */
function updateDatabase({ version, pending }: { version: number; pending: boolean }): void {
  try {
    applyVersionedMigrations(() => {
      sqlite.exec(SCHEMA_SQL);
      ensureRoles();
    });
  } catch (e) {
    if (!pending) throw e;
    // Il dettaglio tecnico va nel registro; all'utente basta il motivo
    console.error(`[Database] ${(e as Error).message}`);
    const reason = (((e as Error).cause ?? e) as Error).message;
    throw new StartupStop(`L'aggiornamento dei dati dalla versione ${version} alla ${LATEST_VERSION} non è riuscito: ${reason}. Wattly non parte e i dati sono com'erano prima.
Installare di nuovo la versione di prima di Wattly, oppure chiedere assistenza allegando il registro (cartella ${path.join(DATA_DIR, 'logs')}).
La copia dei dati fatta prima dell'aggiornamento è nella cartella ${UPDATE_COPIES_DIR}; i passi sono nel README, «Passare a una versione nuova con i propri dati».`);
  }
}

/** Creates the schema (idempotent), applies the numbered migrations and the first-start data. */
export async function initDatabase(): Promise<void> {
  const found = protectData();
  sqlite.exec('PRAGMA journal_mode = WAL;');
  updateDatabase(found);
  const now = new Date().toISOString();

  // Modules turned on, then the suppliers they bring (the public project starts with an empty catalog)
  await loadModules();
  try {
    seedSuppliers(activeModules.find((m) => m.builtIn)?.plugin.suppliers ?? [], now);
  } catch (e) {
    console.error('[Moduli] Fornitori della cartella privata non aggiornati, restano quelli di prima:', e);
  }
  applyModuleRules(activeModules.filter((m) => !m.builtIn));

  // First installation: only the administrator, with a mandatory password change at first login
  if (!sqlite.prepare('SELECT id FROM users LIMIT 1').get()) {
    sqlite
      .prepare(
        `INSERT INTO users (email, username, password_hash, must_change_password, full_name, role, role_id, active, created_at)
         VALUES (NULL, 'admin', ?, 1, 'Amministratore', 'admin', (SELECT id FROM roles WHERE slug = 'admin'), 1, ?)`
      )
      .run(hashPassword(INITIAL_PASSWORD), now);
  }
  requireInitialPasswordChange();

  // Data collection sheet (PDF): default header
  if ((await db.select().from(pdfTemplateSettings).limit(1)).length === 0) {
    await db.insert(pdfTemplateSettings).values({
      id: 1,
      agencyName: 'WATTLY',
      subtitle: 'SCHEDA UNIVERSALE RACCOLTA DATI LUCE & GAS',
      versionLabel: '1.0',
      defaultFooterNote: 'Modulo universale di raccolta dati per le forniture di luce e gas.'
    });
  }
}

/** Called at startup once every table exists: reports columns described in schema.ts and missing from the database. */
export function verifyDatabase(): void {
  const issues = checkSchema();
  if (issues.length) console.error(`[Database] Schema not aligned (version ${currentVersion()}): ${issues.map((i) => `${i.table}${i.column ? '.' + i.column : ''} ${i.problem}`).join(', ')}`);
  else console.log(`[Database] Version ${currentVersion()}, schema aligned`);
}

if (import.meta.url === `file:///${process.argv[1].replace(/\\/g, '/')}` || process.argv[1]?.endsWith('init.ts')) {
  initDatabase()
    .then(() => {
      console.log('Database initialized.');
      orderlyStop();
      process.exit(0);
    })
    .catch((err) => {
      console.error('Database init error:', err instanceof StartupStop ? err.message : err);
      process.exit(1);
    });
}
