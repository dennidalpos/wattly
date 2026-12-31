// Initial Wattly database schema. Every later change is a numbered migration in versions.ts
// (and is also described in schema.ts). The roles and activity log tables are created by their own modules.
export const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  email TEXT UNIQUE,
  username TEXT,
  must_change_password INTEGER NOT NULL DEFAULT 0,
  password_hash TEXT NOT NULL,
  full_name TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'agent' CHECK (role IN ('admin','backoffice','agent')),
  vat_number TEXT,
  phone TEXT,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  role_id INTEGER REFERENCES roles(id),
  nome TEXT,
  cognome TEXT,
  ragione_sociale TEXT,
  codice_fiscale TEXT,
  pec TEXT,
  cellulare TEXT,
  birth_date TEXT,
  birth_place TEXT,
  birth_prov TEXT,
  indirizzo_via TEXT,
  indirizzo_civ TEXT,
  indirizzo_cap TEXT,
  indirizzo_comune TEXT,
  indirizzo_prov TEXT,
  iban TEXT,
  enasarco TEXT,
  notes TEXT
);

CREATE TABLE IF NOT EXISTS sessions (
  token TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  ua_hash TEXT,
  last_seen_at TEXT,
  locked_at TEXT,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS clients (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  assigned_agent_id INTEGER NOT NULL REFERENCES users(id),
  client_type TEXT NOT NULL DEFAULT 'PRIVATE',
  display_name TEXT NOT NULL,
  cognome TEXT,
  nome TEXT,
  sesso TEXT,
  birth_date TEXT,
  birth_place TEXT,
  birth_prov TEXT,
  codice_fiscale TEXT,
  cittadinanza TEXT,
  permesso_soggiorno_num TEXT,
  permesso_soggiorno_scad TEXT,
  tessera_sanitaria_flag INTEGER NOT NULL DEFAULT 0,
  vulnerabile_flag INTEGER NOT NULL DEFAULT 0,
  vulnerabile_motivo TEXT,
  bonus_sociale_flag INTEGER NOT NULL DEFAULT 0,
  ragione_sociale TEXT,
  forma_giuridica TEXT,
  partita_iva TEXT,
  cf_azienda TEXT,
  ateco TEXT,
  sdi TEXT,
  pec TEXT,
  email_amm TEXT,
  tel_aziendale TEXT,
  referente_operativo TEXT,
  referente_in_visura INTEGER NOT NULL DEFAULT 0,
  regime_iva TEXT DEFAULT 'ORDINARIA_22',
  accise_agevolate INTEGER NOT NULL DEFAULT 0,
  timbro_disponibile INTEGER NOT NULL DEFAULT 0,
  visura_date TEXT,
  rea_number TEXT,
  condominio_con_amm INTEGER NOT NULL DEFAULT 0,
  studio_amm_nome TEXT,
  studio_amm_piva TEXT,
  studio_amm_contatti TEXT,
  num_unita_immobiliari INTEGER,
  rapp_cognome TEXT,
  rapp_nome TEXT,
  rapp_sesso TEXT,
  rapp_qualifica TEXT,
  rapp_birth_date TEXT,
  rapp_birth_place TEXT,
  rapp_birth_prov TEXT,
  rapp_cf TEXT,
  rapp_cellulare TEXT,
  rapp_doc_tipo TEXT,
  rapp_doc_numero TEXT,
  rapp_doc_emesso_da TEXT,
  rapp_doc_rilascio TEXT,
  rapp_doc_scadenza TEXT,
  email TEXT,
  cellulare TEXT,
  telefono_fisso TEXT,
  doc_tipo TEXT,
  doc_numero TEXT,
  doc_emesso_da TEXT,
  doc_rilascio TEXT,
  doc_scadenza TEXT,
  delegato_flag INTEGER NOT NULL DEFAULT 0,
  delegato_nome TEXT,
  delegato_cf TEXT,
  delegato_relazione TEXT,
  delegato_doc_num TEXT,
  residenza_via TEXT,
  residenza_civ TEXT,
  residenza_cap TEXT,
  residenza_comune TEXT,
  residenza_prov TEXT,
  fatturazione_diversa INTEGER NOT NULL DEFAULT 0,
  fatturazione_via TEXT,
  fatturazione_civ TEXT,
  fatturazione_cap TEXT,
  fatturazione_comune TEXT,
  fatturazione_prov TEXT,
  modalita_pagamento TEXT DEFAULT 'SDD',
  bolletta_modalita TEXT DEFAULT 'WEB',
  iban TEXT,
  cc_intestatario_tipo TEXT DEFAULT 'STESSO',
  cc_intestatario_nome TEXT,
  cc_intestatario_cf TEXT,
  cc_intestatario_relazione TEXT,
  cc_intestatario_via TEXT,
  cc_intestatario_civico TEXT,
  cc_intestatario_cap TEXT,
  cc_intestatario_comune TEXT,
  cc_intestatario_prov TEXT,
  cc_intestatario_doc_tipo TEXT,
  cc_intestatario_doc_num TEXT,
  cc_intestatario_doc_emesso_da TEXT,
  cc_intestatario_doc_scadenza TEXT,
  cc_secondo_intestatario_nome TEXT,
  cc_secondo_intestatario_cf TEXT,
  fascia_oraria_qc TEXT,
  modalita_contatto TEXT,
  consenso_privacy INTEGER NOT NULL DEFAULT 0,
  consenso_marketing INTEGER NOT NULL DEFAULT 0,
  consenso_profilazione INTEGER NOT NULL DEFAULT 0,
  rinuncia_ripensamento INTEGER NOT NULL DEFAULT 0,
  tags TEXT,
  notes TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  consenso_terzi INTEGER NOT NULL DEFAULT 0,
  settore_merceologico TEXT,
  tipo_abitazione TEXT,
  import_ref TEXT,
  consenso_marketing_data TEXT,
  consenso_marketing_origine TEXT,
  consenso_marketing_fornitore_id INTEGER REFERENCES suppliers(id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS supply_points (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  client_id INTEGER NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  commodity TEXT NOT NULL,
  code TEXT,
  indirizzo_uguale_principale INTEGER NOT NULL DEFAULT 1,
  via TEXT,
  civico TEXT,
  scala_interno TEXT,
  cap TEXT,
  comune TEXT,
  provincia TEXT,
  titolo_immobile TEXT,
  catasto_foglio TEXT,
  catasto_particella TEXT,
  catasto_subalterno TEXT,
  tipologia_cliente TEXT,
  mercato_attuale TEXT,
  fornitore_attuale TEXT,
  distributore TEXT,
  potenza_impegnata_kw REAL,
  potenza_disponibile_kw REAL,
  tensione TEXT,
  fasi TEXT,
  consumo_annuo REAL,
  spesa_annua REAL,
  gas_usi_json TEXT,
  gas_matricola TEXT,
  gas_classe_calibro TEXT,
  gas_remi TEXT,
  gas_profilo_prelievo TEXT,
  gas_lettura TEXT,
  notes TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  opzione_tariffaria TEXT,
  codice_uso TEXT
);

CREATE TABLE IF NOT EXISTS suppliers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  slug TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'MANDATE_AVAILABLE',
  priority_rank INTEGER NOT NULL DEFAULT 99,
  box_share_id TEXT,
  is_active_mandate INTEGER NOT NULL DEFAULT 1,
  rules_json TEXT NOT NULL,
  notes TEXT,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS contracts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  client_id INTEGER NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  supply_point_id INTEGER REFERENCES supply_points(id) ON DELETE SET NULL,
  assigned_agent_id INTEGER NOT NULL REFERENCES users(id),
  supplier_id INTEGER REFERENCES suppliers(id) ON DELETE SET NULL,
  supplier_name TEXT NOT NULL,
  mandate_channel TEXT DEFAULT 'Senza mandato',
  commodity TEXT NOT NULL,
  operation_type TEXT NOT NULL DEFAULT 'SWITCH',
  offer_name TEXT,
  cte_code TEXT,
  price_type TEXT DEFAULT 'FIX',
  status TEXT NOT NULL DEFAULT 'FIRMATO',
  sign_date TEXT,
  portal_upload_date TEXT,
  activation_date TEXT,
  duration_months INTEGER,
  expiry_date TEXT,
  is_indefinite INTEGER NOT NULL DEFAULT 0,
  crm_contract_code TEXT,
  partner_outcome TEXT,
  ko_reason TEXT,
  rid_flag INTEGER NOT NULL DEFAULT 0,
  web_flag INTEGER NOT NULL DEFAULT 0,
  commission_expected REAL,
  commission_paid REAL,
  payment_date TEXT,
  prev_holder_name TEXT,
  prev_holder_cf_piva TEXT,
  source_section TEXT DEFAULT 'MANUAL',
  notes TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  portal_status TEXT,
  portal_synced_at TEXT,
  mandate_id INTEGER REFERENCES agent_mandates(id) ON DELETE SET NULL,
  import_ref TEXT,
  file_updated_at TEXT,
  commission_reversed REAL,
  reversal_date TEXT,
  contact_type TEXT,
  early_execution INTEGER,
  summary_sheet_date TEXT,
  contract_copy_date TEXT,
  cte_modulistica_id INTEGER REFERENCES modulistica_items(id) ON DELETE SET NULL,
  has_penalties INTEGER,
  penalties_notes TEXT,
  status_changed_at TEXT
);

CREATE TABLE IF NOT EXISTS timeline_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  client_id INTEGER NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  supply_point_id INTEGER REFERENCES supply_points(id) ON DELETE SET NULL,
  contract_id INTEGER REFERENCES contracts(id) ON DELETE SET NULL,
  event_date TEXT NOT NULL,
  event_type TEXT NOT NULL,
  supplier_name TEXT,
  offer_cte TEXT,
  title TEXT NOT NULL,
  description TEXT,
  document_ref TEXT,
  outcome TEXT,
  created_by_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS media_files (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  client_id INTEGER NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  supply_point_id INTEGER REFERENCES supply_points(id) ON DELETE SET NULL,
  contract_id INTEGER REFERENCES contracts(id) ON DELETE SET NULL,
  category TEXT NOT NULL DEFAULT 'ALTRO',
  original_name TEXT NOT NULL,
  stored_path TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  size_bytes INTEGER NOT NULL DEFAULT 0,
  issue_date TEXT,
  expiry_date TEXT,
  notes TEXT,
  uploaded_by_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS pdf_template_settings (
  id INTEGER PRIMARY KEY,
  agency_name TEXT NOT NULL,
  subtitle TEXT NOT NULL,
  version_label TEXT NOT NULL,
  default_footer_note TEXT NOT NULL,
  privati_updated_at TEXT,
  business_updated_at TEXT
);

CREATE TABLE IF NOT EXISTS territorial_rules (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  supplier_slug TEXT NOT NULL,
  rule_kind TEXT NOT NULL,
  comune_norm TEXT,
  comune_display TEXT,
  provincia TEXT,
  regione TEXT,
  cap TEXT,
  belfiore TEXT,
  remi_code TEXT,
  servizio_ee INTEGER,
  societa_ee TEXT,
  servizio_gas INTEGER,
  societa_gas TEXT,
  stato_zona TEXT,
  distributore TEXT,
  source_file TEXT,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS modulistica_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  supplier_label TEXT NOT NULL,
  supplier_slug TEXT,
  folder_path TEXT NOT NULL,
  file_name TEXT NOT NULL,
  category TEXT NOT NULL,
  file_type TEXT,
  size_kb INTEGER NOT NULL DEFAULT 0,
  updated_date TEXT,
  created_date TEXT,
  expiry_date TEXT,
  offer_status TEXT NOT NULL DEFAULT 'ND',
  is_local INTEGER NOT NULL DEFAULT 0,
  local_path TEXT,
  box_url TEXT,
  synced_at TEXT NOT NULL,
  remote_file_id TEXT,
  removed_at TEXT,
  portal_id INTEGER
);

CREATE TABLE IF NOT EXISTS app_settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS portals (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  slug TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  base_url TEXT NOT NULL,
  adapter TEXT NOT NULL DEFAULT '',
  config_json TEXT NOT NULL DEFAULT '{}',
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS portal_accounts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  portal_id INTEGER NOT NULL REFERENCES portals(id) ON DELETE CASCADE,
  username TEXT NOT NULL,
  secret_enc TEXT,
  auto_sync INTEGER NOT NULL DEFAULT 1,
  portal_display_name TEXT,
  last_login_at TEXT,
  last_sync_at TEXT,
  last_sync_status TEXT,
  last_error TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(user_id, portal_id)
);

CREATE TABLE IF NOT EXISTS portal_contracts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  portal_id INTEGER NOT NULL REFERENCES portals(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  line_key TEXT NOT NULL,
  source_page TEXT,
  contract_code TEXT,
  data_contratto TEXT,
  data_inserimento TEXT,
  ragione_sociale TEXT,
  cf_piva TEXT,
  gestore TEXT,
  profilo TEXT,
  tipologia TEXT,
  offerta TEXT,
  pod_pdr TEXT,
  potenza TEXT,
  stato TEXT,
  note TEXT,
  esito_partner TEXT,
  provvigione REAL,
  data_pagamento TEXT,
  contract_id INTEGER REFERENCES contracts(id) ON DELETE SET NULL,
  client_id INTEGER REFERENCES clients(id) ON DELETE SET NULL,
  first_seen_at TEXT NOT NULL,
  last_seen_at TEXT NOT NULL,
  status_changed_at TEXT,
  previous_stato TEXT,
  check_contract_id INTEGER REFERENCES contracts(id) ON DELETE SET NULL,
  checked_at TEXT,
  paid_before_reversal REAL,
  UNIQUE(portal_id, user_id, line_key)
);

CREATE TABLE IF NOT EXISTS commission_plans (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  portal_id INTEGER NOT NULL REFERENCES portals(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  gestore TEXT NOT NULL,
  profilo TEXT,
  tipologia TEXT,
  offerta TEXT,
  livello TEXT,
  importo REAL,
  importo_text TEXT,
  pdf_path TEXT,
  synced_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS portal_sync_runs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  portal_id INTEGER NOT NULL,
  user_id INTEGER NOT NULL,
  trigger_kind TEXT NOT NULL,
  status TEXT NOT NULL,
  started_at TEXT NOT NULL,
  finished_at TEXT,
  summary_json TEXT,
  log_text TEXT
);

CREATE TABLE IF NOT EXISTS user_preferences (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  pref_key TEXT NOT NULL,
  value_json TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (user_id, pref_key)
);

CREATE TABLE IF NOT EXISTS agencies (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  partita_iva TEXT,
  referente TEXT,
  email TEXT,
  telefono TEXT,
  portal_id INTEGER REFERENCES portals(id) ON DELETE SET NULL,
  notes TEXT,
  created_by_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS agency_suppliers (
  agency_id INTEGER NOT NULL REFERENCES agencies(id) ON DELETE CASCADE,
  supplier_id INTEGER NOT NULL REFERENCES suppliers(id) ON DELETE CASCADE,
  PRIMARY KEY (agency_id, supplier_id)
);

CREATE TABLE IF NOT EXISTS agent_mandates (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  supplier_id INTEGER REFERENCES suppliers(id) ON DELETE SET NULL,
  agency_id INTEGER REFERENCES agencies(id) ON DELETE SET NULL,
  agent_code TEXT,
  start_date TEXT,
  end_date TEXT,
  status TEXT NOT NULL DEFAULT 'ATTIVO',
  notes TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS mandate_plans (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  mandate_id INTEGER NOT NULL REFERENCES agent_mandates(id) ON DELETE CASCADE,
  supplier_id INTEGER NOT NULL REFERENCES suppliers(id) ON DELETE CASCADE,
  client_type TEXT,
  commodity TEXT,
  offer_name TEXT,
  amount REAL NOT NULL,
  valid_from TEXT,
  valid_to TEXT,
  notes TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS mandate_codes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  mandate_id INTEGER NOT NULL REFERENCES agent_mandates(id) ON DELETE CASCADE,
  supplier_id INTEGER REFERENCES suppliers(id) ON DELETE SET NULL,
  code TEXT NOT NULL,
  notes TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_clients_agent ON clients(assigned_agent_id);

CREATE INDEX IF NOT EXISTS idx_clients_name ON clients(display_name);

CREATE INDEX IF NOT EXISTS idx_sp_client ON supply_points(client_id);

CREATE INDEX IF NOT EXISTS idx_sp_code ON supply_points(code);

CREATE INDEX IF NOT EXISTS idx_contracts_client ON contracts(client_id);

CREATE INDEX IF NOT EXISTS idx_contracts_agent ON contracts(assigned_agent_id);

CREATE INDEX IF NOT EXISTS idx_contracts_expiry ON contracts(expiry_date);

CREATE INDEX IF NOT EXISTS idx_contracts_status ON contracts(status);

CREATE INDEX IF NOT EXISTS idx_timeline_client ON timeline_events(client_id, event_date);

CREATE INDEX IF NOT EXISTS idx_media_client ON media_files(client_id);

CREATE INDEX IF NOT EXISTS idx_terr_sup_comune ON territorial_rules(supplier_slug, comune_norm);

CREATE INDEX IF NOT EXISTS idx_terr_sup_remi ON territorial_rules(supplier_slug, remi_code);

CREATE INDEX IF NOT EXISTS idx_terr_sup_cap ON territorial_rules(supplier_slug, cap);

CREATE INDEX IF NOT EXISTS idx_mod_sup ON modulistica_items(supplier_slug);

CREATE INDEX IF NOT EXISTS idx_mod_cat ON modulistica_items(category);

CREATE INDEX IF NOT EXISTS idx_mod_exp ON modulistica_items(expiry_date);

CREATE INDEX IF NOT EXISTS idx_pc_user ON portal_contracts(user_id, portal_id);

CREATE INDEX IF NOT EXISTS idx_pc_pod ON portal_contracts(pod_pdr);
CREATE INDEX IF NOT EXISTS idx_pc_contract ON portal_contracts(contract_id);

CREATE INDEX IF NOT EXISTS idx_pc_stato ON portal_contracts(stato);

CREATE INDEX IF NOT EXISTS idx_cp_user ON commission_plans(user_id, portal_id, gestore);

CREATE UNIQUE INDEX IF NOT EXISTS idx_users_username ON users(username);

CREATE INDEX IF NOT EXISTS idx_mod_remote ON modulistica_items(remote_file_id);

CREATE INDEX IF NOT EXISTS idx_mandates_user ON agent_mandates(user_id, status);

CREATE INDEX IF NOT EXISTS idx_clients_import_ref ON clients(import_ref);

CREATE INDEX IF NOT EXISTS idx_mandate_plans_mandate ON mandate_plans(mandate_id, supplier_id);

CREATE INDEX IF NOT EXISTS idx_mandate_codes_mandate ON mandate_codes(mandate_id);
`;
