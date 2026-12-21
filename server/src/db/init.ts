import crypto from 'node:crypto';
import { eq } from 'drizzle-orm';
import { db, sqlite } from './connection.js';
import { pdfTemplateSettings, suppliers } from './schema.js';
import { SCHEMA_SQL } from './schema-sql.js';
import { applyVersionedMigrations, checkSchema, currentVersion } from './versions.js';
import { plugin } from '../plugins/index.js';
import { ensureRoles } from '../services/permissions.js';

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

/** Creates the schema (idempotent), applies the numbered migrations and the first-start data. */
export async function initDatabase(): Promise<void> {
  sqlite.exec(SCHEMA_SQL);
  ensureRoles();
  applyVersionedMigrations();
  const now = new Date().toISOString();

  // Suppliers provided by the installation's private modules (the public project starts with an empty catalog)
  for (const s of plugin.suppliers || []) {
    const found = await db.select({ id: suppliers.id, rulesJson: suppliers.rulesJson }).from(suppliers).where(eq(suppliers.slug, s.slug)).limit(1);
    if (found.length > 0) {
      // Existing suppliers keep their rules: only the missing document sources are added
      const rules = JSON.parse(found[0].rulesJson) as Record<string, unknown>;
      if (s.rules.sources?.length && !rules.sources) {
        await db.update(suppliers).set({ rulesJson: JSON.stringify({ ...rules, sources: s.rules.sources }) }).where(eq(suppliers.id, found[0].id));
      }
      continue;
    }
    await db.insert(suppliers).values({
      slug: s.slug,
      name: s.name,
      category: s.category,
      priorityRank: s.priorityRank,
      boxShareId: null,
      isActiveMandate: s.isActiveMandate,
      rulesJson: JSON.stringify(s.rules),
      notes: s.notes,
      updatedAt: now
    });
  }

  // Mandator portal, created inactive: the administrator sets name, address and connector from Settings
  if (!sqlite.prepare('SELECT id FROM portals LIMIT 1').get()) {
    sqlite
      .prepare("INSERT INTO portals (slug, name, base_url, adapter, config_json, active, created_at, updated_at) VALUES ('portale', 'Portale mandante', 'https://', 'filament-report', '{}', 0, ?, ?)")
      .run(now, now);
  }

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
      process.exit(0);
    })
    .catch((err) => {
      console.error('Database init error:', err);
      process.exit(1);
    });
}
