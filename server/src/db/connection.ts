import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { getTableColumns, type SQL } from 'drizzle-orm';
import type { SQLiteTable } from 'drizzle-orm/sqlite-core';
import { drizzle } from 'drizzle-orm/sqlite-proxy';
import { APP_ROOT, DATA_DIR } from './paths.js';
import * as schema from './schema.js';
import { isKnownPortalState, isPayRow, portalGroup } from '../../../shared/src/portal-rows.js';

export { APP_ROOT, DATA_DIR };
export const UPLOADS_DIR = path.join(DATA_DIR, 'uploads');
export const MODULISTICA_DIR = path.join(DATA_DIR, 'modulistica');
export const TEMPLATES_DIR = path.join(DATA_DIR, 'templates');
export const PORTAL_FILES_DIR = path.join(DATA_DIR, 'portale');
/** Moduli copiati a mano, uno per cartella: vedi plugins/loader.ts */
export const MODULES_DIR = path.join(DATA_DIR, 'moduli');
export const DB_PATH = path.join(DATA_DIR, 'wattly.db');

// Ripristino interrotto tra i due scambi finali: creare qui una cartella vuota farebbe credere persi i dati, e lo script non riprenderebbe più.
// Stesso controllo in scripts/tieni-acceso.mjs, per chi lo dice prima. Un ripristino chiesto dalla pagina lo ha già finito restore-exchange.ts
if (!fs.existsSync(DATA_DIR) && ['pronto', 'in_corso'].some((s) => fs.existsSync(`${DATA_DIR}_ripristino_${s}`))) {
  console.error('Un ripristino si è interrotto e la cartella dei dati manca: Wattly non parte per non crearne una vuota. I dati non sono persi.');
  console.error('Rilanciare lo stesso comando di ripristino (scripts\\windows\\ripristina_backup.ps1 -Backup "<cartella delle copie>"), poi avviare Wattly.');
  process.exit(1);
}
fs.mkdirSync(DATA_DIR, { recursive: true });
fs.mkdirSync(PORTAL_FILES_DIR, { recursive: true });

fs.mkdirSync(UPLOADS_DIR, { recursive: true });
fs.mkdirSync(MODULISTICA_DIR, { recursive: true });
fs.mkdirSync(TEMPLATES_DIR, { recursive: true });

export const sqlite = new DatabaseSync(DB_PATH);
// La modalità WAL si imposta in initDatabase: scrive nel file, e prima si controlla che i dati non siano di una versione più nuova
sqlite.exec('PRAGMA busy_timeout = 5000;');
sqlite.exec('PRAGMA foreign_keys = ON;');
// Stato e tipo delle righe del portale: le query usano le stesse regole del resto del programma
sqlite.function('portal_group', { deterministic: true }, (state) => portalGroup(state === null ? null : String(state)));
sqlite.function('portal_known', { deterministic: true }, (state) => (isKnownPortalState(state === null ? null : String(state)) ? 1 : 0));
sqlite.function('portal_is_pay', { deterministic: true }, (type) => (isPayRow(type === null ? null : String(type)) ? 1 : 0));

/** Tutto o niente: le scritture di `fn` si confermano insieme; con un errore non ne resta nessuna. */
export function inTransaction<T>(fn: () => T): T {
  sqlite.exec('BEGIN IMMEDIATE');
  try {
    const out = fn();
    sqlite.exec('COMMIT');
    return out;
  } catch (e) {
    sqlite.exec('ROLLBACK');
    throw e;
  }
}

const sqlValues = (params: unknown[]) => (params || []).map((p) => {
  if (p === undefined) return null;
  if (typeof p === 'boolean') return p ? 1 : 0;
  return p;
}) as SQLInputValue[];

/** Esegue subito una scrittura preparata con `db`, che è asincrono: dentro `inTransaction` non si può aspettare. Restituisce l'id della riga aggiunta. */
export function runNow(query: { toSQL(): { sql: string; params: unknown[] } }): number {
  const { sql, params } = query.toSQL();
  return Number(sqlite.prepare(sql).run(...sqlValues(params)).lastInsertRowid);
}

/** Righe intere di una tabella lette subito, come `runNow`: stessi campi e tipi di `db.select().from(table)`. */
export function rowsNow<T extends SQLiteTable>(table: T, where: SQL): T['$inferSelect'][] {
  const { sql, params } = db.select().from(table).where(where).toSQL();
  const columns = Object.entries(getTableColumns(table));
  return (sqlite.prepare(sql).all(...sqlValues(params)) as Record<string, unknown>[]).map((r) =>
    Object.fromEntries(columns.map(([k, c]) => [k, r[c.name] === null ? null : c.mapFromDriverValue(r[c.name])])) as T['$inferSelect']);
}

export const db = drizzle(
  async (sql, params, method) => {
    const stmt = sqlite.prepare(sql);
    const cleanParams = sqlValues(params);

    if (method === 'run') {
      const info = stmt.run(...cleanParams);
      return { rows: [], changes: Number(info.changes), lastInsertRowid: Number(info.lastInsertRowid) } as unknown as { rows: unknown[] };
    }
    if (method === 'get') {
      const row = stmt.get(...cleanParams) as Record<string, unknown> | undefined;
      return { rows: row ? Object.values(row) : undefined } as unknown as { rows: unknown[] };
    }
    if (method === 'values') {
      const rows = stmt.all(...cleanParams) as Array<Record<string, unknown>>;
      return { rows: rows.map((r) => Object.values(r)) };
    }
    // method === 'all'
    const rows = stmt.all(...cleanParams) as Array<Record<string, unknown>>;
    return { rows: rows.map((r) => Object.values(r)) };
  },
  { schema }
);
