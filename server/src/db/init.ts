import crypto from 'node:crypto';
import path from 'node:path';
import { DATA_DIR, db, sqlite } from './connection.js';
import { pdfTemplateSettings } from './schema.js';
import { SCHEMA_SQL } from './schema-sql.js';
import { enforceTextCase } from './text-case.js';
import { applyVersionedMigrations, checkSchema, currentVersion, LATEST_VERSION, readDatabaseState, StartupStop } from './versions.js';
import { activeModules } from '../plugins/index.js';
import { loadModules } from '../plugins/loader.js';
import { orderlyStop } from '../plugins/start-guard.js';
import { applyModulePortals } from '../services/portals/module-portals.js';
import { applyModuleRules } from '../services/suppliers/module-rules.js';
import { settleAtStart } from '../services/modules/module-change.js';
import { ensureRoles } from '../services/system/permissions.js';
import { copyBeforeUpdate, UPDATE_COPIES_DIR } from '../services/system/update-copy.js';

/** First administrator's password up to version 1.3.2, published in the README: whoever still has it can only change it. */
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
 * In place of the administrator's password until someone chooses it on this PC: no password can match it, because it has no salt.
 * It is the only sign that the setup is pending: it lives and dies with the row, so a restored copy brings its own state.
 */
const SETUP_PENDING = 'da-impostare';

export const setupPending = (): boolean => Boolean(sqlite.prepare('SELECT 1 FROM users WHERE password_hash = ?').get(SETUP_PENDING));

/** First password of the administrator, only once: of two requests at the same time one finds nothing to set and gets null. */
export function completeSetup(password: string): number | null {
  const row = sqlite.prepare('UPDATE users SET password_hash = ?, must_change_password = 0 WHERE password_hash = ? RETURNING id')
    .get(hashPassword(password), SETUP_PENDING) as { id: number } | undefined;
  return row?.id ?? null;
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
La copia dei dati fatta prima dell'aggiornamento è nella cartella ${UPDATE_COPIES_DIR}; i passi sono nel README, «Passare a una versione nuova con i propri dati».`, { cause: e });
  }
}

/** Creates the schema (idempotent), applies the numbered migrations and the first-start data. */
export async function initDatabase(): Promise<void> {
  const found = protectData();
  sqlite.exec('PRAGMA journal_mode = WAL;');
  updateDatabase(found);
  const changed = enforceTextCase(() => console.log(`[Database] Scrittura dei campi: copia dei dati di prima in ${copyBeforeUpdate(LATEST_VERSION)}`));
  if (changed) console.log(`[Database] Scrittura dei campi: ${changed} righe corrette`);
  const now = new Date().toISOString();

  // An import or a removal of a module interrupted by the end of the program is finished or undone before its folder is read
  await settleAtStart();
  // Modules turned on, then the suppliers and the portal they bring (the public project starts with an empty catalog)
  await loadModules();
  // I portali prima: dicono di quale agenzia sono le regole di un modulo
  applyModulePortals(activeModules);
  applyModuleRules(activeModules);

  // First installation: only the administrator, who cannot sign in until the password is chosen (POST /api/auth/setup)
  if (!sqlite.prepare('SELECT id FROM users LIMIT 1').get()) {
    sqlite
      .prepare(
        `INSERT INTO users (email, username, password_hash, must_change_password, full_name, role, role_id, active, created_at)
         VALUES (NULL, 'admin', ?, 1, 'Amministratore', 'admin', (SELECT id FROM roles WHERE slug = 'admin'), 1, ?)`
      )
      .run(SETUP_PENDING, now);
  }
  requireInitialPasswordChange();

  // Data collection sheet (PDF): standard texts of the form, the agency's name is left to whoever uses it
  if ((await db.select().from(pdfTemplateSettings).limit(1)).length === 0) {
    await db.insert(pdfTemplateSettings).values({
      id: 1,
      agencyName: '',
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
