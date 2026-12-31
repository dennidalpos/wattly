/**
 * Database version and schema check.
 *
 * - `db_version` records the numbered migrations applied. Version 1 is the initial schema (schema-sql.ts); every later
 *   change is appended to MIGRATIONS with the next number and runs once.
 * - `checkSchema()` compares the tables described in `schema.ts` (Drizzle) with the real database: a described column
 *   that is missing is reported at startup instead of failing while the app is in use.
 */
import { createEarningsTables } from './earnings-migration.js';
import { splitRuleLevels } from './rule-levels.js';
import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { getTableConfig, type SQLiteTable } from 'drizzle-orm/sqlite-core';
import { localDay } from '../../../shared/src/local-day.js';
import { DB_PATH, sqlite } from './connection.js';
import * as schema from './schema.js';
// @ts-expect-error ESM mjs module
import { statusStart, TRIGGERS } from './triggers.mjs';

interface Migration { version: number; name: string; up: () => void }

const BASELINE = { version: 1, name: 'Initial schema' };

/** Numbered migrations after the initial schema, e.g. { version: 2, name: '…', up: () => { sqlite.exec('ALTER TABLE …'); } } */
const MIGRATIONS: Migration[] = [
  {
    version: 2,
    name: 'Representative residence address',
    up: () => {
      const have = new Set((sqlite.prepare('PRAGMA table_info(clients)').all() as Array<{ name: string }>).map((c) => c.name));
      for (const c of ['rapp_res_via', 'rapp_res_civ', 'rapp_res_cap', 'rapp_res_comune', 'rapp_res_prov']) {
        if (!have.has(c)) sqlite.exec(`ALTER TABLE clients ADD COLUMN ${c} TEXT`);
      }
    }
  },
  {
    version: 3,
    name: 'Expiry notices already sent by email',
    up: () => {
      sqlite.exec(`CREATE TABLE IF NOT EXISTS deadline_notices (
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        kind TEXT NOT NULL,
        ref_id INTEGER NOT NULL,
        expiry_date TEXT NOT NULL,
        stage INTEGER NOT NULL,
        sent_at TEXT NOT NULL,
        PRIMARY KEY (user_id, kind, ref_id, expiry_date, stage)
      )`);
    }
  },
  {
    version: 4,
    name: 'Commission levels of the mandates',
    up: () => {
      if (!(sqlite.prepare('PRAGMA table_info(mandate_plans)').all() as Array<{ name: string }>).some((c) => c.name === 'level')) {
        sqlite.exec('ALTER TABLE mandate_plans ADD COLUMN level TEXT');
      }
      sqlite.exec(`CREATE TABLE IF NOT EXISTS mandate_levels (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        mandate_id INTEGER NOT NULL REFERENCES agent_mandates(id) ON DELETE CASCADE,
        supplier_id INTEGER REFERENCES suppliers(id) ON DELETE CASCADE,
        level TEXT NOT NULL,
        valid_from TEXT,
        created_at TEXT NOT NULL
      )`);
      sqlite.exec('CREATE INDEX IF NOT EXISTS idx_mandate_levels_mandate ON mandate_levels(mandate_id)');
    }
  },
  {
    version: 5,
    name: 'Supplier logos',
    up: () => {
      sqlite.exec(`CREATE TABLE IF NOT EXISTS supplier_logos (
        slug TEXT PRIMARY KEY,
        type TEXT NOT NULL,
        data BLOB,
        version TEXT NOT NULL,
        origin TEXT NOT NULL,
        updated_at TEXT NOT NULL
      )`);
    }
  },
  {
    version: 6,
    name: 'One supplier logo per origin, accepted issues, address positions',
    up: () => {
      sqlite.exec(`CREATE TABLE supplier_logos_v6 (
        slug TEXT NOT NULL,
        type TEXT NOT NULL,
        data BLOB,
        version TEXT NOT NULL,
        origin TEXT NOT NULL,
        source TEXT,
        updated_at TEXT NOT NULL,
        PRIMARY KEY (slug, origin)
      );
      INSERT INTO supplier_logos_v6 (slug, type, data, version, origin, updated_at) SELECT slug, type, data, version, origin, updated_at FROM supplier_logos;
      DROP TABLE supplier_logos;
      ALTER TABLE supplier_logos_v6 RENAME TO supplier_logos;
      CREATE TABLE IF NOT EXISTS accepted_issues (
        client_id INTEGER NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
        issue_key TEXT NOT NULL,
        user_id INTEGER,
        accepted_at TEXT NOT NULL,
        PRIMARY KEY (client_id, issue_key)
      );
      CREATE TABLE IF NOT EXISTS address_positions (
        address_key TEXT PRIMARY KEY,
        lat REAL,
        lon REAL,
        approx INTEGER NOT NULL DEFAULT 0,
        updated_at TEXT NOT NULL
      )`);
    }
  },
  {
    version: 7,
    name: 'Address positions: house number, street or town only',
    up: () => {
      const cols = sqlite.prepare('PRAGMA table_info(address_positions)').all() as Array<{ name: string }>;
      if (!cols.some((c) => c.name === 'approx')) return;
      // Dei punti già trovati si sa solo se valgono per il comune: gli altri restano senza precisione finché non si cercano di nuovo
      sqlite.exec(`ALTER TABLE address_positions ADD COLUMN precision TEXT;
      UPDATE address_positions SET precision = 'comune' WHERE approx = 1 AND lat IS NOT NULL;
      ALTER TABLE address_positions DROP COLUMN approx`);
    }
  },
  {
    version: 8,
    name: 'Look up again addresses with a double house number found only on the street',
    up: () => {
      const rows = sqlite.prepare("SELECT address_key AS k FROM address_positions WHERE precision = 'via'").all() as Array<{ k: string }>;
      const reset = sqlite.prepare('UPDATE address_positions SET precision = NULL WHERE address_key = ?');
      // Nella chiave le barre sono spazi: "345 7", "24 C", "80E"
      for (const { k } of rows) if (/\d(?:\s+\d{1,3}|\s*(?:[A-Z]|BIS|TER|QUATER))$/.test(k.split('|')[0])) reset.run(k);
    }
  },
  {
    version: 9,
    name: 'Address positions: found by the service or placed by hand',
    up: () => {
      const cols = sqlite.prepare('PRAGMA table_info(address_positions)').all() as Array<{ name: string }>;
      if (!cols.some((c) => c.name === 'source')) sqlite.exec("ALTER TABLE address_positions ADD COLUMN source TEXT NOT NULL DEFAULT 'servizio'");
    }
  },
  {
    version: 10,
    name: 'Supplier contacts, documents of mandates, agencies and suppliers, catalog suppliers deleted by the user',
    up: () => {
      const have = new Set((sqlite.prepare('PRAGMA table_info(suppliers)').all() as Array<{ name: string }>).map((c) => c.name));
      for (const c of ['partita_iva', 'referente', 'email', 'pec', 'telefono']) {
        if (!have.has(c)) sqlite.exec(`ALTER TABLE suppliers ADD COLUMN ${c} TEXT`);
      }
      sqlite.exec(`CREATE TABLE IF NOT EXISTS record_files (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        mandate_id INTEGER REFERENCES agent_mandates(id) ON DELETE CASCADE,
        agency_id INTEGER REFERENCES agencies(id) ON DELETE CASCADE,
        supplier_id INTEGER REFERENCES suppliers(id) ON DELETE CASCADE,
        category TEXT NOT NULL DEFAULT 'ALTRO',
        original_name TEXT NOT NULL,
        stored_path TEXT NOT NULL,
        mime_type TEXT NOT NULL,
        size_bytes INTEGER NOT NULL DEFAULT 0,
        expiry_date TEXT,
        notes TEXT,
        uploaded_by_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
        created_at TEXT NOT NULL,
        CHECK ((mandate_id IS NOT NULL) + (agency_id IS NOT NULL) + (supplier_id IS NOT NULL) = 1)
      );
      CREATE INDEX IF NOT EXISTS idx_record_files_mandate ON record_files(mandate_id);
      CREATE INDEX IF NOT EXISTS idx_record_files_agency ON record_files(agency_id);
      CREATE INDEX IF NOT EXISTS idx_record_files_supplier ON record_files(supplier_id);
      CREATE TABLE IF NOT EXISTS removed_suppliers (
        slug TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        removed_at TEXT NOT NULL
      )`);
    }
  },
  {
    version: 11,
    name: 'Supplier categories of the first installations',
    up: () => {
      // L'esito del mandato si legge dai mandati: delle categorie conta solo quella del catalogo iniziale
      sqlite.exec("UPDATE suppliers SET category = 'MANDATE_AVAILABLE' WHERE category IN ('MANDATE_ACTIVE', 'HISTORIC_OUTGOING')");
    }
  },
  {
    version: 12,
    name: 'Sessions store only the hash of the token',
    up: () => {
      // Le sessioni di prima contengono il token in chiaro: si tolgono, anche da una copia ripristinata, e ognuno accede di nuovo
      sqlite.exec('DELETE FROM sessions');
    }
  },
  {
    version: 13,
    name: 'Supplier rules and zones per affiliation',
    up: () => {
      // Regole e zone già presenti restano quelle generali: qui non cambia nessun valore
      sqlite.exec(`CREATE TABLE IF NOT EXISTS affiliation_supplier_rules (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        agency_id INTEGER REFERENCES agencies(id) ON DELETE CASCADE,
        supplier_id INTEGER NOT NULL REFERENCES suppliers(id) ON DELETE CASCADE,
        rules_json TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE UNIQUE INDEX IF NOT EXISTS idx_affiliation_rules ON affiliation_supplier_rules(COALESCE(agency_id, 0), supplier_id)`);
      const have = new Set((sqlite.prepare('PRAGMA table_info(territorial_rules)').all() as Array<{ name: string }>).map((c) => c.name));
      if (!have.has('agency_id')) sqlite.exec('ALTER TABLE territorial_rules ADD COLUMN agency_id INTEGER REFERENCES agencies(id) ON DELETE CASCADE');
      if (!have.has('direct')) sqlite.exec('ALTER TABLE territorial_rules ADD COLUMN direct INTEGER NOT NULL DEFAULT 0');
    }
  },
  {
    version: 14,
    name: 'Empty portal of the first start removed, if never used',
    up: () => {
      // Le versioni di prima ne creavano uno pronto da completare: si toglie solo se è ancora identico e nessuna riga lo usa
      const portal = sqlite.prepare(`SELECT id FROM portals WHERE slug = 'portale' AND name = 'Portale mandante' AND base_url = 'https://'
        AND adapter = 'filament-report' AND config_json = '{}' AND active = 0 AND updated_at = created_at`).get() as { id: number } | undefined;
      if (!portal) return;
      // Ogni tabella con un portale, anche senza chiave esterna (documenti e aggiornamenti non ne hanno)
      const tables = sqlite.prepare("SELECT t.name FROM sqlite_master t JOIN pragma_table_info(t.name) c WHERE t.type = 'table' AND c.name = 'portal_id'").all() as Array<{ name: string }>;
      if (tables.some((t) => sqlite.prepare(`SELECT 1 FROM "${t.name}" WHERE portal_id = ? LIMIT 1`).get(portal.id))) return;
      sqlite.prepare('DELETE FROM portals WHERE id = ?').run(portal.id);
    }
  },
  {
    version: 15,
    name: 'KO reason written by the portal, apart from the one written by hand',
    up: () => {
      if (!(sqlite.prepare('PRAGMA table_info(contracts)').all() as Array<{ name: string }>).some((c) => c.name === 'portal_ko_reason')) {
        sqlite.exec('ALTER TABLE contracts ADD COLUMN portal_ko_reason TEXT');
      }
      // Il portale scriveva «stato – esito»: ciò che ricalca uno stato e un esito ancora in archivio è suo. Tutto il resto vale come scritto a mano e resta
      sqlite.exec(`WITH states(id, stato) AS (
          SELECT id, portal_status FROM contracts
          UNION SELECT contract_id, stato FROM portal_contracts UNION SELECT contract_id, previous_stato FROM portal_contracts),
        outcomes(id, esito) AS (
          SELECT id, '' FROM contracts
          UNION SELECT id, partner_outcome FROM contracts UNION SELECT contract_id, esito_partner FROM portal_contracts)
        UPDATE contracts SET portal_ko_reason = ko_reason
        WHERE ko_reason <> '' AND portal_ko_reason IS NULL AND ko_reason IN (
          SELECT s.stato || CASE WHEN COALESCE(o.esito, '') = '' THEN '' ELSE ' – ' || o.esito END
          FROM states s JOIN outcomes o ON o.id = s.id WHERE s.id = contracts.id)`);
    }
  },
  {
    version: 16,
    name: 'Modules turned on, origin of the supplier rules they bring',
    up: () => {
      // Le regole in vigore restano in suppliers: l'origine si scrive quando un modulo si accende (services/suppliers/module-rules.ts)
      sqlite.exec(`CREATE TABLE IF NOT EXISTS modules (
          id TEXT PRIMARY KEY,
          enabled INTEGER NOT NULL DEFAULT 0,
          enabled_at TEXT,
          loading_at TEXT,
          started_at TEXT,
          confirmed_version TEXT,
          bad_starts INTEGER NOT NULL DEFAULT 0,
          name TEXT NOT NULL,
          version TEXT NOT NULL,
          contents_json TEXT,
          error TEXT
        );
        CREATE TABLE IF NOT EXISTS supplier_module_rules (
          supplier_id INTEGER PRIMARY KEY REFERENCES suppliers(id) ON DELETE CASCADE,
          module_id TEXT NOT NULL,
          rules_json TEXT NOT NULL,
          hand_json TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );`);
    }
  },
  {
    version: 17,
    name: 'Columns and statuses of the status files, remembered per affiliation',
    up: () => {
      // Nasce vuota: si riempie con il primo file di ogni affiliazione. Pratiche e mandati non cambiano
      sqlite.exec(`CREATE TABLE IF NOT EXISTS status_import_mappings (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        agency_id INTEGER REFERENCES agencies(id) ON DELETE CASCADE,
        columns_json TEXT NOT NULL,
        states_json TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE UNIQUE INDEX IF NOT EXISTS idx_status_import_mappings ON status_import_mappings(COALESCE(agency_id, 0))`);
    }
  },
  {
    version: 18,
    name: 'When a status file last changed status or amounts of a contract',
    up: () => {
      // Vuota sulle pratiche già in archivio: non si sa quali un file abbia cambiato, e le cifre restano quelle di prima
      if (!(sqlite.prepare('PRAGMA table_info(contracts)').all() as Array<{ name: string }>).some((c) => c.name === 'file_updated_at')) {
        sqlite.exec('ALTER TABLE contracts ADD COLUMN file_updated_at TEXT');
      }
    }
  },
  {
    version: 19,
    name: 'Reversed commissions: amount and date, recorded when a paid contract becomes KO',
    up: () => {
      // Vuote sulle pratiche già KO: non si sa quali fossero state pagate. Le riempie il database, chiunque scriva la pratica
      // (modifica, file degli stati, moduli che scrivono da sé). Pagata vuol dire come in Provvigioni: un importo pagato,
      // oppure stato PAGATO con la sola provvigione attesa
      const have = new Set((sqlite.prepare('PRAGMA table_info(contracts)').all() as Array<{ name: string }>).map((c) => c.name));
      if (!have.has('commission_reversed')) sqlite.exec('ALTER TABLE contracts ADD COLUMN commission_reversed REAL');
      if (!have.has('reversal_date')) sqlite.exec('ALTER TABLE contracts ADD COLUMN reversal_date TEXT');
      for (const t of TRIGGERS) if (t.since === 19) sqlite.exec(t.sql);
    }
  },
  {
    version: 20,
    name: 'Portal rows to check: the contract they may be, after a change of agent, and when the user answered',
    up: () => {
      // Vuote sulle righe già lette: le segna il modulo del portale alla prossima lettura, solo se la riga non ha una pratica
      const have = new Set((sqlite.prepare('PRAGMA table_info(portal_contracts)').all() as Array<{ name: string }>).map((c) => c.name));
      if (!have.has('check_contract_id')) sqlite.exec('ALTER TABLE portal_contracts ADD COLUMN check_contract_id INTEGER REFERENCES contracts(id) ON DELETE SET NULL');
      if (!have.has('checked_at')) sqlite.exec('ALTER TABLE portal_contracts ADD COLUMN checked_at TEXT');
      // I totali delle provvigioni cercano le righe di ogni pratica: senza, con qualche migliaio di pratiche serve quasi un secondo
      sqlite.exec('CREATE INDEX IF NOT EXISTS idx_pc_contract ON portal_contracts(contract_id)');
    }
  },
  {
    version: 21,
    name: 'Expiry warning from 120 days: installations in use keep theirs, deadlines already inside are not emailed at the new step',
    up: () => {
      // Base nuova (ancora senza utenti): vale il nuovo predefinito e non c'è niente da segnare
      if (!sqlite.prepare('SELECT 1 FROM users LIMIT 1').get()) return;
      const now = new Date().toISOString();
      // Chi non l'ha mai salvato usava 60: si scrive, così non cambia da solo
      sqlite.prepare("INSERT OR IGNORE INTO app_settings (key, value, updated_at) VALUES ('expiryWarningDays', '60', ?)").run(now);
      // Le scadenze già entro 120 giorni risultano segnalate a 120: al primo avvio non partono tutte insieme. Restano i passi a 60 e 30.
      // Documenti di mandati, agenzie e fornitori: per tutti gli utenti, una riga in più non manda nulla
      const doc = "CASE WHEN cl.client_type = 'PRIVATE' THEN cl.doc_scadenza ELSE COALESCE(cl.rapp_doc_scadenza, cl.doc_scadenza) END";
      const range = [localDay(), localDay(120)];
      for (const select of [
        "SELECT cl.assigned_agent_id, 'CONTRACT', c.id, c.expiry_date, 120, ? FROM contracts c JOIN clients cl ON cl.id = c.client_id JOIN users u ON u.id = cl.assigned_agent_id WHERE c.status IN ('ATTIVO','SCADUTO') AND c.expiry_date BETWEEN ? AND ?",
        `SELECT cl.assigned_agent_id, 'DOC', cl.id, ${doc}, 120, ? FROM clients cl JOIN users u ON u.id = cl.assigned_agent_id WHERE ${doc} BETWEEN ? AND ?`,
        "SELECT m.user_id, 'MANDATE', m.id, m.end_date, 120, ? FROM agent_mandates m JOIN users u ON u.id = m.user_id WHERE m.end_date BETWEEN ? AND ?",
        "SELECT u.id, 'FILE', f.id, f.expiry_date, 120, ? FROM record_files f CROSS JOIN users u WHERE f.expiry_date BETWEEN ? AND ?"
      ]) {
        sqlite.prepare(`INSERT OR IGNORE INTO deadline_notices (user_id, kind, ref_id, expiry_date, stage, sent_at) ${select}`).run(now, ...range);
      }
    }
  },
  {
    version: 22,
    name: 'Contact type and early execution request on each contract, taken from the client',
    up: () => {
      const have = new Set((sqlite.prepare('PRAGMA table_info(contracts)').all() as Array<{ name: string }>).map((c) => c.name));
      // Con «Appuntamento» o senza valore non si sa chi ha chiesto la visita: resta vuoto, da confermare. La scheda cliente non cambia
      if (!have.has('contact_type')) {
        sqlite.exec(`ALTER TABLE contracts ADD COLUMN contact_type TEXT;
          UPDATE contracts SET contact_type = (SELECT CASE cl.modalita_contatto WHEN 'PORTA_A_PORTA' THEN 'VISITA_NON_RICHIESTA' WHEN 'CONTATTO_CLIENTE' THEN 'VISITA_RICHIESTA' END
            FROM clients cl WHERE cl.id = contracts.client_id)`);
      }
      // Nella scheda cliente 0 vuol dire anche «mai chiesto»: si copia solo il sì, altrimenti resta vuoto e vale la scheda cliente
      if (!have.has('early_execution')) {
        sqlite.exec(`ALTER TABLE contracts ADD COLUMN early_execution INTEGER;
          UPDATE contracts SET early_execution = (SELECT NULLIF(cl.rinuncia_ripensamento, 0) FROM clients cl WHERE cl.id = contracts.client_id)`);
      }
    }
  },
  {
    version: 23,
    name: 'Delivery dates of the Scheda sintetica and of the copy of the signed contract',
    up: () => {
      const have = new Set((sqlite.prepare('PRAGMA table_info(contracts)').all() as Array<{ name: string }>).map((c) => c.name));
      // Vuote: della consegna di prima non si sa niente
      for (const column of ['summary_sheet_date', 'contract_copy_date']) if (!have.has(column)) sqlite.exec(`ALTER TABLE contracts ADD COLUMN ${column} TEXT`);
    }
  },
  {
    version: 24,
    name: 'Date, origin and supplier of the marketing consent',
    up: () => {
      const have = new Set((sqlite.prepare('PRAGMA table_info(clients)').all() as Array<{ name: string }>).map((c) => c.name));
      // I consensi di prima restano validi, con questi campi vuoti
      for (const column of ['consenso_marketing_data TEXT', 'consenso_marketing_origine TEXT', 'consenso_marketing_fornitore_id INTEGER REFERENCES suppliers(id) ON DELETE SET NULL']) {
        if (!have.has(column.split(' ')[0])) sqlite.exec(`ALTER TABLE clients ADD COLUMN ${column}`);
      }
    }
  },
  {
    version: 25,
    name: 'Partial reversals: what a portal row paid before its reversal; expected commissions that were the amount of a reversal row',
    up: () => {
      const have = new Set((sqlite.prepare('PRAGMA table_info(portal_contracts)').all() as Array<{ name: string }>).map((c) => c.name));
      // Vuota sulle righe già stornate: quanto pagavano prima non è scritto sulla riga
      if (!have.has('paid_before_reversal')) sqlite.exec('ALTER TABLE portal_contracts ADD COLUMN paid_before_reversal REAL');
      // Prima il modulo del portale scriveva come attesa l'importo di uno storno. Si toglie solo se è negativa e uguale a quello di una riga stornata
      // della stessa pratica, che lo conserva: ogni altra negativa può averla scritta una persona (la pagina lo permette) e resta
      sqlite.exec(`UPDATE contracts SET commission_expected = NULL WHERE commission_expected < 0 AND EXISTS (SELECT 1 FROM portal_contracts pc
        WHERE pc.contract_id = contracts.id AND portal_group(pc.stato) = 'storno' AND ROUND(pc.provvigione, 2) = ROUND(contracts.commission_expected, 2))`);
      for (const t of TRIGGERS) if (t.since === 25) sqlite.exec(t.sql);
    }
  },
  {
    version: 26,
    name: 'Site of the agencies, module of portals and suppliers, start pages at their new addresses',
    up: () => {
      for (const [table, column] of [['agencies', 'website'], ['suppliers', 'module_id'], ['portals', 'module_id']]) {
        if (!(sqlite.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>).some((c) => c.name === column)) sqlite.exec(`ALTER TABLE ${table} ADD COLUMN ${column} TEXT`);
      }
      // Il tipo di portale lo dice sempre il modulo: via il valore già scritto. SQLite non cambia il predefinito di una colonna, e rifare la tabella
      // cancellerebbe gli accessi collegati. Si fa anche su una base nuova: le colonne restano nello stesso ordine
      sqlite.exec(`ALTER TABLE portals ADD COLUMN adapter_new TEXT NOT NULL DEFAULT '';
        UPDATE portals SET adapter_new = adapter;
        ALTER TABLE portals DROP COLUMN adapter;
        ALTER TABLE portals RENAME COLUMN adapter_new TO adapter`);
      // Vuoto = inserito a mano. I fornitori del vecchio catalogo non dicono da dove vengono: si riconoscono alla prima accensione (module-rules.ts)
      sqlite.exec(`UPDATE suppliers SET module_id = (SELECT o.module_id FROM supplier_module_rules o WHERE o.supplier_id = suppliers.id) WHERE module_id IS NULL;
        UPDATE portals SET module_id = (SELECT m.id FROM modules m WHERE json_extract(m.contents_json, '$.portal') = portals.adapter ORDER BY m.enabled DESC, m.enabled_at LIMIT 1) WHERE module_id IS NULL`);
      // Un portale di solo collegamento era il sito dell'agenzia: l'indirizzo passa lì e il portale resta, senza agenzia. Se ha righe lette quando era
      // un portale vero l'agenzia non si stacca: quelle righe si contano sotto di lei
      sqlite.exec(`UPDATE agencies SET website = (SELECT p.base_url FROM portals p WHERE p.id = agencies.portal_id AND p.base_url LIKE 'http%://_%')
          WHERE website IS NULL AND portal_id IN (SELECT id FROM portals WHERE adapter = 'solo-link');
        UPDATE agencies SET portal_id = NULL WHERE portal_id IN (SELECT id FROM portals WHERE adapter = 'solo-link')
          AND NOT EXISTS (SELECT 1 FROM portal_contracts pc WHERE pc.portal_id = agencies.portal_id)
          AND NOT EXISTS (SELECT 1 FROM commission_plans cp WHERE cp.portal_id = agencies.portal_id)
          AND NOT EXISTS (SELECT 1 FROM modulistica_items d WHERE d.portal_id = agencies.portal_id)`);
      // Testi scritti dal programma, non dalle persone: senza un modulo acceso la parola «portale» non si deve leggere
      for (const [table, column, before, after] of [
        ['agencies', 'notes', 'Creata al collegamento del portale: completare ragione sociale e fornitori.', 'Creata al primo accesso: completare ragione sociale e fornitori.'],
        ['agent_mandates', 'notes', "Creato al collegamento dell'account portale", 'Creato al primo accesso'],
        ['roles', 'description', 'Vede e gestisce solo i propri clienti, mandati e collegamenti al portale.', 'Vede e gestisce solo i propri clienti e mandati.']
      ]) sqlite.prepare(`UPDATE ${table} SET ${column} = ? WHERE ${column} = ?`).run(after, before);
      const move = sqlite.prepare("UPDATE user_preferences SET value_json = ? WHERE pref_key = 'ui.startPage' AND value_json = ?");
      for (const [before, after] of [
        ['/affiliazioni', '/fornitori/agenzie'], ['/da-sanare', '/clienti/da-sistemare'], ['/pratiche/contratti', '/pratiche'], ['/pratiche/riepilogo', '/provvigioni/riepilogo'],
        ['/provvigioni/importi', '/provvigioni'], ['/offerte/modulistica', '/offerte']
      ]) move.run(JSON.stringify(after), JSON.stringify(before));
    }
  },
  {
    version: 27,
    name: 'Users who follow clients of their own',
    up: () => {
      if (!(sqlite.prepare('PRAGMA table_info(users)').all() as Array<{ name: string }>).some((c) => c.name === 'own_clients')) sqlite.exec('ALTER TABLE users ADD COLUMN own_clients INTEGER NOT NULL DEFAULT 0');
      // Anche chi non è più Agente ma ha già mandati o clienti suoi
      sqlite.exec(`UPDATE users SET own_clients = 1 WHERE role = 'agent' OR EXISTS (SELECT 1 FROM agent_mandates m WHERE m.user_id = users.id)
        OR EXISTS (SELECT 1 FROM clients c WHERE c.assigned_agent_id = users.id)`);
    }
  },
  { version: 28, name: 'Supplier rules on three levels: supplier, agency with its module, changes by hand; official list of sellers', up: () => {
    splitRuleLevels();
    sqlite.exec(`CREATE TABLE IF NOT EXISTS supplier_catalog (
      commodity TEXT NOT NULL,
      vat_number TEXT NOT NULL,
      name TEXT NOT NULL,
      address TEXT,
      site TEXT,
      contacts TEXT,
      source_file TEXT NOT NULL,
      source_date TEXT,
      loaded_at TEXT NOT NULL,
      PRIMARY KEY (commodity, vat_number)
    );`);
  } },
  {
    version: 29,
    name: 'Agent fiscal profile: figure, tax regime, company/registration fields and work methods',
    up: () => {
      const have = new Set((sqlite.prepare('PRAGMA table_info(users)').all() as Array<{ name: string }>).map((c) => c.name));
      const cols: Array<[string, string]> = [
        ['agent_figure', 'TEXT'],
        ['subject_type', 'TEXT'],
        ['has_vat', 'INTEGER'],
        ['tax_regime', 'TEXT'],
        ['sdi', 'TEXT'],
        ['ateco', 'TEXT'],
        ['mandate_scope', 'TEXT'],
        ['rea_number', 'TEXT'],
        ['rea_prov', 'TEXT'],
        ['scia_date', 'TEXT'],
        ['has_collaborators', 'INTEGER'],
        ['legal_form', 'TEXT'],
        ['legal_rep', 'TEXT'],
        ['company_kind', 'TEXT'],
        ['incarico_date', 'TEXT'],
        ['badge_number', 'TEXT'],
        ['badge_expiry', 'TEXT'],
        ['incaricato_mode', 'TEXT'],
        ['work_methods_json', 'TEXT']
      ];
      // Gli utenti già presenti restano senza inquadramento e non perdono alcun dato
      for (const [name, type] of cols) if (!have.has(name)) sqlite.exec(`ALTER TABLE users ADD COLUMN ${name} ${type}`);
    }
  },
  {
    version: 30,
    name: 'Agent profile grace period and admin unlock',
    up: () => {
      const have = new Set((sqlite.prepare('PRAGMA table_info(users)').all() as Array<{ name: string }>).map((c) => c.name));
      if (!have.has('profile_grace_until')) {
        sqlite.exec('ALTER TABLE users ADD COLUMN profile_grace_until TEXT');
        sqlite.prepare('UPDATE users SET profile_grace_until = ?').run(localDay(30));
      }
      if (!have.has('profile_unlocked')) sqlite.exec('ALTER TABLE users ADD COLUMN profile_unlocked INTEGER NOT NULL DEFAULT 0');
    }
  },
  {
    version: 31,
    name: 'Earnings register and quarterly commission statements',
    up: () => {
      createEarningsTables();
    }
  },
  {
    version: 32,
    name: 'Contracts without a mandate say so, unused column removed',
    up: () => {
      // Solo le pratiche davvero senza mandato: le altre portano l'etichetta del proprio
      sqlite.exec("UPDATE contracts SET mandate_channel = 'Senza mandato' WHERE mandate_id IS NULL AND mandate_channel = 'Portale mandante'");
      const cols = sqlite.prepare('PRAGMA table_info(contracts)').all() as Array<{ name: string }>;
      if (cols.some((c) => c.name === 'legacy_file_ref')) sqlite.exec('ALTER TABLE contracts DROP COLUMN legacy_file_ref');
    }
  },
  {
    version: 33,
    name: 'Full different bank account holder fields, contract CTE link and penalties',
    up: () => {
      const clientCols = new Set((sqlite.prepare('PRAGMA table_info(clients)').all() as Array<{ name: string }>).map((c) => c.name));
      const newClientCols: Array<[string, string]> = [
        ['cc_intestatario_relazione', 'TEXT'],
        ['cc_intestatario_via', 'TEXT'],
        ['cc_intestatario_civico', 'TEXT'],
        ['cc_intestatario_cap', 'TEXT'],
        ['cc_intestatario_comune', 'TEXT'],
        ['cc_intestatario_prov', 'TEXT'],
        ['cc_intestatario_doc_tipo', 'TEXT'],
        ['cc_intestatario_doc_num', 'TEXT'],
        ['cc_intestatario_doc_emesso_da', 'TEXT'],
        ['cc_intestatario_doc_scadenza', 'TEXT']
      ];
      for (const [name, type] of newClientCols) {
        if (!clientCols.has(name)) sqlite.exec(`ALTER TABLE clients ADD COLUMN ${name} ${type}`);
      }
      const contractCols = new Set((sqlite.prepare('PRAGMA table_info(contracts)').all() as Array<{ name: string }>).map((c) => c.name));
      const newContractCols: Array<[string, string]> = [
        ['cte_modulistica_id', 'INTEGER REFERENCES modulistica_items(id) ON DELETE SET NULL'],
        ['has_penalties', 'INTEGER'],
        ['penalties_notes', 'TEXT']
      ];
      for (const [name, type] of newContractCols) {
        if (!contractCols.has(name)) sqlite.exec(`ALTER TABLE contracts ADD COLUMN ${name} ${type}`);
      }
    }
  },
  {
    version: 34,
    name: 'Sessions locked after inactivity until the password is typed again',
    up: () => {
      const have = (sqlite.prepare('PRAGMA table_info(sessions)').all() as Array<{ name: string }>).some((c) => c.name === 'locked_at');
      if (!have) sqlite.exec('ALTER TABLE sessions ADD COLUMN locked_at TEXT');
    }
  },
  {
    version: 35,
    name: 'Contact outcomes, callbacks and date of the contract status',
    up: () => {
      const newCols: Array<[table: string, column: string, type: string]> = [
        ['timeline_events', 'outcome', 'TEXT'],
        ['contracts', 'status_changed_at', 'TEXT']
      ];
      for (const [table, column, type] of newCols) {
        const have = (sqlite.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>).some((c) => c.name === column);
        if (!have) sqlite.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${type}`);
      }
      // L'indice unico tiene un solo richiamo aperto per cliente, e trova quelli aperti
      sqlite.exec(`CREATE TABLE IF NOT EXISTS callbacks (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        client_id INTEGER NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
        contract_id INTEGER REFERENCES contracts(id) ON DELETE SET NULL,
        event_id INTEGER REFERENCES timeline_events(id) ON DELETE SET NULL,
        due_date TEXT NOT NULL,
        created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
        created_at TEXT NOT NULL,
        done_at TEXT,
        done_by INTEGER REFERENCES users(id) ON DELETE SET NULL
      );
      CREATE UNIQUE INDEX IF NOT EXISTS idx_callbacks_open ON callbacks(client_id) WHERE done_at IS NULL;
      CREATE INDEX IF NOT EXISTS idx_callbacks_client ON callbacks(client_id)`);
      // Da quando le pratiche già in archivio sono nel loro stato non è scritto da nessuna parte: si parte dalla firma
      sqlite.exec(`UPDATE contracts SET status_changed_at = ${statusStart('contracts')} WHERE status_changed_at IS NULL`);
      for (const t of TRIGGERS) if (t.since === 35) sqlite.exec(t.sql);
    }
  },
  {
    version: 36,
    name: 'Authoritative supplier catalog multi-source, supplier active state, extended fields and divergence acks',
    up: () => {
      const supCols = new Set((sqlite.prepare('PRAGMA table_info(suppliers)').all() as Array<{ name: string }>).map((c) => c.name));
      const newSupCols: Array<[string, string]> = [
        ['legal_name', 'TEXT'],
        ['website', 'TEXT'],
        ['address', 'TEXT'],
        ['customer_contacts', 'TEXT'],
        ['commodities', 'TEXT'],
        ['is_active', 'INTEGER NOT NULL DEFAULT 1']
      ];
      for (const [name, type] of newSupCols) {
        if (!supCols.has(name)) sqlite.exec(`ALTER TABLE suppliers ADD COLUMN ${name} ${type}`);
      }
      const catCols = new Set((sqlite.prepare('PRAGMA table_info(supplier_catalog)').all() as Array<{ name: string }>).map((c) => c.name));
      if (!catCols.has('source')) sqlite.exec("ALTER TABLE supplier_catalog ADD COLUMN source TEXT NOT NULL DEFAULT 'ARERA'");
      if (!catCols.has('first_seen_at')) sqlite.exec('ALTER TABLE supplier_catalog ADD COLUMN first_seen_at TEXT');
      sqlite.exec('UPDATE supplier_catalog SET first_seen_at = loaded_at WHERE first_seen_at IS NULL');
      sqlite.exec(`CREATE TABLE IF NOT EXISTS supplier_catalog_runs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        source TEXT NOT NULL DEFAULT 'ARERA',
        trigger TEXT NOT NULL DEFAULT 'MANUAL',
        run_at TEXT NOT NULL,
        power_rows INTEGER NOT NULL DEFAULT 0,
        gas_rows INTEGER NOT NULL DEFAULT 0,
        added_vats INTEGER NOT NULL DEFAULT 0,
        removed_vats INTEGER NOT NULL DEFAULT 0,
        changed_vats INTEGER NOT NULL DEFAULT 0,
        status TEXT NOT NULL DEFAULT 'OK',
        error TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_supplier_catalog_runs_at ON supplier_catalog_runs(run_at DESC);
      CREATE TABLE IF NOT EXISTS supplier_catalog_acks (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        supplier_id INTEGER NOT NULL REFERENCES suppliers(id) ON DELETE CASCADE,
        kind TEXT NOT NULL,
        fingerprint TEXT NOT NULL,
        acknowledged_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
        acknowledged_at TEXT NOT NULL,
        note TEXT,
        UNIQUE(supplier_id, kind)
      );
      CREATE INDEX IF NOT EXISTS idx_supplier_catalog_acks_supplier ON supplier_catalog_acks(supplier_id)`);
    }
  },
  {
    version: 37,
    name: 'Sellers with active offers from the Portale Offerte open data',
    up: () => {
      sqlite.exec(`CREATE TABLE IF NOT EXISTS supplier_offers (
        vat_number TEXT PRIMARY KEY,
        power_offers INTEGER NOT NULL DEFAULT 0,
        gas_offers INTEGER NOT NULL DEFAULT 0,
        dual_offers INTEGER NOT NULL DEFAULT 0,
        site TEXT,
        phone TEXT,
        source_date TEXT,
        loaded_at TEXT NOT NULL
      )`);
    }
  }
];

/** Version of the database this program works with. */
export const LATEST_VERSION = Math.max(...MIGRATIONS.map((m) => m.version));

/** Motivo spiegato all'utente per cui Wattly non parte: all'avvio se ne mostra solo il testo. */
export class StartupStop extends Error {}

/**
 * Versione del database (0 se è vuoto) e se ha dati da aggiornare, letti prima di ogni scrittura e con una connessione propria: con un file
 * -wal lasciato da una chiusura improvvisa si apre in sola lettura, altrimenti chiudendo SQLite lo riverserebbe nel database.
 */
export function readDatabaseState(file = DB_PATH): { version: number; pending: boolean } {
  const db = new DatabaseSync(file, { readOnly: (fs.statSync(`${file}-wal`, { throwIfNoEntry: false })?.size ?? 0) > 0 });
  try {
    db.exec('PRAGMA busy_timeout = 5000;');
    const tables = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map((t) => t.name);
    if (!tables.length) return { version: 0, pending: false };
    const done = new Set(tables.includes('db_version') ? db.prepare('SELECT version FROM db_version').all().map((r) => Number(r.version)) : []);
    // Senza utenti è un primo avvio interrotto: non c'è niente da salvare
    const used = tables.includes('users') && Boolean(db.prepare('SELECT 1 FROM users LIMIT 1').get());
    return { version: Math.max(BASELINE.version, ...done), pending: used && MIGRATIONS.some((m) => !done.has(m.version)) };
  } finally {
    db.close();
  }
}

/**
 * Porta il database alla versione di oggi in una transazione sola: `prepare` (schema e ruoli) e tutte le migrazioni in sospeso.
 * Con un errore non ne resta nulla. Dentro non si possono aprire altre transazioni.
 */
export function applyVersionedMigrations(prepare?: () => void): number {
  sqlite.exec('BEGIN IMMEDIATE');
  try {
    prepare?.();
    sqlite.exec(`CREATE TABLE IF NOT EXISTS db_version (
      version INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      applied_at TEXT NOT NULL
    );`);
    const ins = sqlite.prepare('INSERT INTO db_version (version, name, applied_at) VALUES (?, ?, ?)');
    if (currentVersion() === 0) ins.run(BASELINE.version, BASELINE.name, new Date().toISOString());
    const done = new Set((sqlite.prepare('SELECT version FROM db_version').all() as Array<{ version: number }>).map((r) => Number(r.version)));
    for (const m of MIGRATIONS) {
      if (done.has(m.version)) continue;
      try {
        m.up();
        ins.run(m.version, m.name, new Date().toISOString());
      } catch (e) {
        throw new Error(`Migration ${m.version} (${m.name}) failed: ${(e as Error).message}`, { cause: e });
      }
    }
    sqlite.exec('COMMIT');
  } catch (e) {
    // Con certi errori (disco pieno) SQLite ha già annullato da sé
    try { sqlite.exec('ROLLBACK'); } catch { /* niente da annullare */ }
    throw e;
  }
  return currentVersion();
}

export function currentVersion(): number {
  const r = sqlite.prepare('SELECT MAX(version) as v FROM db_version').get() as { v: number | null };
  return Number(r?.v || 0);
}

interface SchemaIssue { table: string; column?: string; problem: 'TABELLA_MANCANTE' | 'COLONNA_MANCANTE' }

/** Columns described in schema.ts but missing from the database (extra columns in the database are allowed). */
export function checkSchema(): SchemaIssue[] {
  const issues: SchemaIssue[] = [];
  for (const value of Object.values(schema)) {
    let cfg: ReturnType<typeof getTableConfig> | null = null;
    try { cfg = getTableConfig(value as SQLiteTable); } catch { continue; }
    if (!cfg?.name || !Array.isArray(cfg.columns)) continue;
    const cols = sqlite.prepare(`PRAGMA table_info(${cfg.name})`).all() as Array<{ name: string }>;
    if (cols.length === 0) { issues.push({ table: cfg.name, problem: 'TABELLA_MANCANTE' }); continue; }
    const have = new Set(cols.map((c) => c.name));
    for (const c of cfg.columns) if (!have.has(c.name)) issues.push({ table: cfg.name, column: c.name, problem: 'COLONNA_MANCANTE' });
  }
  return issues;
}
