/**
 * Migration helper for the earnings register and quarterly commission statements (#230).
 * Kept in its own file so it can be renumbered cleanly when integrating alongside other migrations.
 */
import { sqlite } from './connection.js';

export function createEarningsTables(): void {
  sqlite.exec(`CREATE TABLE IF NOT EXISTS earnings_entries (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    mandate_id INTEGER REFERENCES agent_mandates(id) ON DELETE SET NULL,
    principal_name TEXT NOT NULL,
    doc_type TEXT NOT NULL DEFAULT 'FATTURA',
    doc_number TEXT,
    doc_date TEXT,
    period_from TEXT,
    period_to TEXT,
    taxable_amount REAL NOT NULL DEFAULT 0,
    vat_amount REAL NOT NULL DEFAULT 0,
    withholding_amount REAL NOT NULL DEFAULT 0,
    enasarco_amount REAL NOT NULL DEFAULT 0,
    other_deductions REAL NOT NULL DEFAULT 0,
    reversals_amount REAL NOT NULL DEFAULT 0,
    net_amount REAL NOT NULL DEFAULT 0,
    collection_date TEXT,
    status TEXT NOT NULL DEFAULT 'PROPOSTA',
    attachment_name TEXT,
    attachment_path TEXT,
    attachment_mime TEXT,
    attachment_size INTEGER,
    source_key TEXT,
    notes TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_earnings_user_collection ON earnings_entries(user_id, collection_date);
  CREATE TABLE IF NOT EXISTS commission_statements (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    mandate_id INTEGER NOT NULL REFERENCES agent_mandates(id) ON DELETE CASCADE,
    year INTEGER NOT NULL,
    quarter INTEGER NOT NULL CHECK (quarter BETWEEN 1 AND 4),
    statement_amount REAL NOT NULL,
    statement_date TEXT,
    payment_due_date TEXT,
    notes TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    UNIQUE(user_id, mandate_id, year, quarter)
  );`);
}
