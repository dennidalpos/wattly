import { blob, index, integer, primaryKey, real, sqliteTable, text, uniqueIndex, type AnySQLiteColumn } from 'drizzle-orm/sqlite-core';

export const users = sqliteTable('users', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  email: text('email').unique(), // facoltativa: l'accesso avviene con lo username
  username: text('username'),
  mustChangePassword: integer('must_change_password', { mode: 'boolean' }).notNull().default(false),
  passwordHash: text('password_hash').notNull(),
  fullName: text('full_name').notNull(), // calcolato da nome + cognome (o ragione sociale) quando presenti
  // Profilo base, tenuto allineato al ruolo (role_id): 'admin' = ruolo Amministratore, 'backoffice' = ruolo che vede
  // tutti i clienti, 'agent' = gli altri. I permessi veri sono quelli del ruolo (tabella role_permissions).
  role: text('role').notNull().default('agent'),
  vatNumber: text('vat_number'),
  phone: text('phone'),
  active: integer('active', { mode: 'boolean' }).notNull().default(true),
  createdAt: text('created_at').notNull(),
  // colonne aggiunte dalla migrazione 8 (Fase 32): ruolo e dati anagrafici separati
  roleId: integer('role_id'),
  nome: text('nome'),
  cognome: text('cognome'),
  ragioneSociale: text('ragione_sociale'),
  codiceFiscale: text('codice_fiscale'),
  pec: text('pec'),
  cellulare: text('cellulare'),
  birthDate: text('birth_date'),
  birthPlace: text('birth_place'),
  birthProv: text('birth_prov'),
  indirizzoVia: text('indirizzo_via'),
  indirizzoCiv: text('indirizzo_civ'),
  indirizzoCap: text('indirizzo_cap'),
  indirizzoComune: text('indirizzo_comune'),
  indirizzoProv: text('indirizzo_prov'),
  iban: text('iban'),
  enasarco: text('enasarco'),
  notes: text('notes'),
  ownClients: integer('own_clients', { mode: 'boolean' }).notNull().default(false), // segue clienti propri, anche da Amministratore
  // colonne aggiunte dalla migrazione 29 (#228): inquadramento fiscale e metodo di lavoro
  agentFigure: text('agent_figure'),
  subjectType: text('subject_type'),
  hasVat: integer('has_vat', { mode: 'boolean' }),
  taxRegime: text('tax_regime'),
  sdi: text('sdi'),
  ateco: text('ateco'),
  mandateScope: text('mandate_scope'),
  reaNumber: text('rea_number'),
  reaProv: text('rea_prov'),
  sciaDate: text('scia_date'),
  hasCollaborators: integer('has_collaborators', { mode: 'boolean' }),
  legalForm: text('legal_form'),
  legalRep: text('legal_rep'),
  companyKind: text('company_kind'),
  incaricoDate: text('incarico_date'),
  badgeNumber: text('badge_number'),
  badgeExpiry: text('badge_expiry'),
  incaricatoMode: text('incaricato_mode'),
  workMethodsJson: text('work_methods_json'),
  // colonne aggiunte dalla migrazione 30 (#229): tolleranza e sblocco dell'amministratore
  profileGraceUntil: text('profile_grace_until'),
  profileUnlocked: integer('profile_unlocked', { mode: 'boolean' }).notNull().default(false)
});

// Ruoli e permessi (RBAC, migrazione 8): i ruoli di sistema non si eliminano; l'Amministratore ha sempre tutti i permessi
export const roles = sqliteTable('roles', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  slug: text('slug').notNull().unique(),
  name: text('name').notNull(),
  description: text('description'),
  isSystem: integer('is_system', { mode: 'boolean' }).notNull().default(false),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull()
});

export const rolePermissions = sqliteTable(
  'role_permissions',
  {
    roleId: integer('role_id').notNull().references(() => roles.id, { onDelete: 'cascade' }),
    permission: text('permission').notNull()
  },
  (t) => [primaryKey({ columns: [t.roleId, t.permission] })]
);

export const sessions = sqliteTable('sessions', {
  token: text('token').primaryKey(), // SHA-256 del token: quello vero è solo nel cookie
  userId: integer('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  uaHash: text('ua_hash'),
  lastSeenAt: text('last_seen_at'),
  /** Bloccata per inattività: finché non arriva la password, `requireAuth` rifiuta tutto */
  lockedAt: text('locked_at'),
  expiresAt: text('expires_at').notNull(),
  createdAt: text('created_at').notNull()
});

export const clients = sqliteTable('clients', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  assignedAgentId: integer('assigned_agent_id').notNull().references(() => users.id),
  clientType: text('client_type').notNull().default('PRIVATE'), // 'PRIVATE' | 'BUSINESS' | 'CONDOMINIUM'
  displayName: text('display_name').notNull(),

  // Privato
  cognome: text('cognome'),
  nome: text('nome'),
  sesso: text('sesso'), // 'M' | 'F'
  birthDate: text('birth_date'),
  birthPlace: text('birth_place'),
  birthProv: text('birth_prov'),
  codiceFiscale: text('codice_fiscale'),
  cittadinanza: text('cittadinanza'),
  permessoSoggiornoNum: text('permesso_soggiorno_num'),
  permessoSoggiornoScad: text('permesso_soggiorno_scad'),
  tesseraSanitariaFlag: integer('tessera_sanitaria_flag', { mode: 'boolean' }).notNull().default(false),
  vulnerabileFlag: integer('vulnerabile_flag', { mode: 'boolean' }).notNull().default(false),
  vulnerabileMotivo: text('vulnerabile_motivo'),
  bonusSocialeFlag: integer('bonus_sociale_flag', { mode: 'boolean' }).notNull().default(false),

  // Azienda / Condominio
  ragioneSociale: text('ragione_sociale'),
  formaGiuridica: text('forma_giuridica'),
  partitaIva: text('partita_iva'),
  cfAzienda: text('cf_azienda'),
  ateco: text('ateco'),
  sdi: text('sdi'),
  pec: text('pec'),
  emailAmm: text('email_amm'),
  telAziendale: text('tel_aziendale'),
  referenteOperativo: text('referente_operativo'),
  referenteInVisura: integer('referente_in_visura', { mode: 'boolean' }).notNull().default(false),
  regimeIva: text('regime_iva').default('ORDINARIA_22'), // 'ORDINARIA_22' | 'AGEVOLATA_10' | 'ESENTE'
  acciseAgevolate: integer('accise_agevolate', { mode: 'boolean' }).notNull().default(false),
  timbroDisponibile: integer('timbro_disponibile', { mode: 'boolean' }).notNull().default(false),
  visuraDate: text('visura_date'),
  reaNumber: text('rea_number'),
  condominioConAmm: integer('condominio_con_amm', { mode: 'boolean' }).notNull().default(false),
  studioAmmNome: text('studio_amm_nome'),
  studioAmmPiva: text('studio_amm_piva'),
  studioAmmContatti: text('studio_amm_contatti'),
  numUnitaImmobiliari: integer('num_unita_immobiliari'),

  // Legale Rappresentante (Business / Condominio)
  rappCognome: text('rapp_cognome'),
  rappNome: text('rapp_nome'),
  rappSesso: text('rapp_sesso'),
  rappQualifica: text('rapp_qualifica'),
  rappBirthDate: text('rapp_birth_date'),
  rappBirthPlace: text('rapp_birth_place'),
  rappBirthProv: text('rapp_birth_prov'),
  rappCf: text('rapp_cf'),
  rappCellulare: text('rapp_cellulare'),
  rappResVia: text('rapp_res_via'),
  rappResCiv: text('rapp_res_civ'),
  rappResCap: text('rapp_res_cap'),
  rappResComune: text('rapp_res_comune'),
  rappResProv: text('rapp_res_prov'),
  rappDocTipo: text('rapp_doc_tipo'), // 'CI' | 'PATENTE' | 'PASSAPORTO'
  rappDocNumero: text('rapp_doc_numero'),
  rappDocEmessoDa: text('rapp_doc_emesso_da'),
  rappDocRilascio: text('rapp_doc_rilascio'),
  rappDocScadenza: text('rapp_doc_scadenza'),

  // Contatti & Documento Privato
  email: text('email'),
  cellulare: text('cellulare'),
  telefonoFisso: text('telefono_fisso'),
  docTipo: text('doc_tipo'), // 'CI' | 'PATENTE' | 'PASSAPORTO'
  docNumero: text('doc_numero'),
  docEmessoDa: text('doc_emesso_da'),
  docRilascio: text('doc_rilascio'),
  docScadenza: text('doc_scadenza'),

  // Delegato / Tutore
  delegatoFlag: integer('delegato_flag', { mode: 'boolean' }).notNull().default(false),
  delegatoNome: text('delegato_nome'),
  delegatoCf: text('delegato_cf'),
  delegatoRelazione: text('delegato_relazione'),
  delegatoDocNum: text('delegato_doc_num'),

  // Indirizzi
  residenzaVia: text('residenza_via'),
  residenzaCiv: text('residenza_civ'),
  residenzaCap: text('residenza_cap'),
  residenzaComune: text('residenza_comune'),
  residenzaProv: text('residenza_prov'),
  fatturazioneDiversa: integer('fatturazione_diversa', { mode: 'boolean' }).notNull().default(false),
  fatturazioneVia: text('fatturazione_via'),
  fatturazioneCiv: text('fatturazione_civ'),
  fatturazioneCap: text('fatturazione_cap'),
  fatturazioneComune: text('fatturazione_comune'),
  fatturazioneProv: text('fatturazione_prov'),

  // Pagamento & Bolletta
  modalitaPagamento: text('modalita_pagamento').default('SDD'), // 'SDD' | 'BOLLETTINO'
  bollettaModalita: text('bolletta_modalita').default('WEB'), // 'WEB' | 'CARTACEA' | 'SOLO_SDI'
  iban: text('iban'),
  ccIntestatarioTipo: text('cc_intestatario_tipo').default('STESSO'), // 'STESSO' | 'DIVERSO' | 'COINTESTATO' | 'DITTA_PF'
  ccIntestatarioNome: text('cc_intestatario_nome'),
  ccIntestatarioCf: text('cc_intestatario_cf'),
  ccIntestatarioRelazione: text('cc_intestatario_relazione'),
  ccIntestatarioVia: text('cc_intestatario_via'),
  ccIntestatarioCivico: text('cc_intestatario_civico'),
  ccIntestatarioCap: text('cc_intestatario_cap'),
  ccIntestatarioComune: text('cc_intestatario_comune'),
  ccIntestatarioProv: text('cc_intestatario_prov'),
  ccIntestatarioDocTipo: text('cc_intestatario_doc_tipo'),
  ccIntestatarioDocNum: text('cc_intestatario_doc_num'),
  ccIntestatarioDocEmessoDa: text('cc_intestatario_doc_emesso_da'),
  ccIntestatarioDocScadenza: text('cc_intestatario_doc_scadenza'),
  ccSecondoIntestatarioNome: text('cc_secondo_intestatario_nome'),
  ccSecondoIntestatarioCf: text('cc_secondo_intestatario_cf'),

  // Quality Call & Consensi
  fasciaOrariaQc: text('fascia_oraria_qc'),
  modalitaContatto: text('modalita_contatto'), // 'APPUNTAMENTO' | 'PORTA_A_PORTA' | 'CONTATTO_CLIENTE': proposta per le pratiche nuove
  // Il consenso si dichiara, non si presume: nel database il valore di base storico è 1, chi inserisce lo scrive sempre
  consensoPrivacy: integer('consenso_privacy', { mode: 'boolean' }).notNull().default(false),
  consensoMarketing: integer('consenso_marketing', { mode: 'boolean' }).notNull().default(false),
  consensoProfilazione: integer('consenso_profilazione', { mode: 'boolean' }).notNull().default(false),
  // Richiesta di esecuzione anticipata (non toglie il ripensamento): proposta per le pratiche nuove, il nome è quello storico
  rinunciaRipensamento: integer('rinuncia_ripensamento', { mode: 'boolean' }).notNull().default(false),
  // Prova del consenso marketing: quando, come e per quale fornitore. Vuoti sui consensi presi prima
  consensoMarketingData: text('consenso_marketing_data'),
  consensoMarketingOrigine: text('consenso_marketing_origine'), // CONSENT_ORIGINS
  consensoMarketingFornitoreId: integer('consenso_marketing_fornitore_id').references((): AnySQLiteColumn => suppliers.id, { onDelete: 'set null' }),
  // dati richiesti dalle PDA
  consensoTerzi: integer('consenso_terzi', { mode: 'boolean' }).notNull().default(false),
  settoreMerceologico: text('settore_merceologico'),
  tipoAbitazione: text('tipo_abitazione'), // 'CONDOMINIO' | 'CASA_INDIPENDENTE'

  tags: text('tags'),
  notes: text('notes'),
  importRef: text('import_ref'), // origine dati pregressi
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull()
});

export const supplyPoints = sqliteTable('supply_points', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  clientId: integer('client_id').notNull().references(() => clients.id, { onDelete: 'cascade' }),
  commodity: text('commodity').notNull(), // 'LUCE' | 'GAS'
  code: text('code'), // POD or PDR
  indirizzoUgualePrincipale: integer('indirizzo_uguale_principale', { mode: 'boolean' }).notNull().default(true),
  via: text('via'),
  civico: text('civico'),
  scalaInterno: text('scala_interno'),
  cap: text('cap'),
  comune: text('comune'),
  provincia: text('provincia'),
  titoloImmobile: text('titolo_immobile'), // 'PROPRIETARIO' | 'AFFITTO' | 'COMODATO' | 'USUFRUTTO' | 'ALTRO'
  catastoFoglio: text('catasto_foglio'),
  catastoParticella: text('catasto_particella'),
  catastoSubalterno: text('catasto_subalterno'),
  tipologiaCliente: text('tipologia_cliente'), // 'dom_res' | 'non_res' | 'pertinenza' | 'bta' | 'condominio' | 'comm' | 'ind'
  mercatoAttuale: text('mercato_attuale'), // 'LIBERO' | 'TUTELA' | 'STG' | 'VULNERABILE' | 'SALVAGUARDIA'
  fornitoreAttuale: text('fornitore_attuale'),
  distributore: text('distributore'),
  potenzaImpegnataKw: real('potenza_impegnata_kw'),
  potenzaDisponibileKw: real('potenza_disponibile_kw'),
  tensione: text('tensione'), // 'BT_230' | 'BT_400' | 'MT'
  fasi: text('fasi'), // 'MONOFASE' | 'TRIFASE'
  consumoAnnuo: real('consumo_annuo'),
  spesaAnnua: real('spesa_annua'),
  gasUsiJson: text('gas_usi_json'), // JSON string: { risc, cottura, acqua, tec, proc }
  gasMatricola: text('gas_matricola'),
  gasClasseCalibro: text('gas_classe_calibro'),
  gasRemi: text('gas_remi'),
  gasProfiloPrelievo: text('gas_profilo_prelievo'),
  gasLettura: text('gas_lettura'),
  // dati richiesti dalle PDA
  opzioneTariffaria: text('opzione_tariffaria'), // luce: 'MONORARIA' | 'BIORARIA' | 'MULTIORARIA'
  codiceUso: text('codice_uso'), // codice/categoria d'uso indicato in bolletta
  notes: text('notes'),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull()
});

export const suppliers = sqliteTable('suppliers', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  slug: text('slug').notNull().unique(),
  name: text('name').notNull(),
  category: text('category').notNull().default('MANDATE_AVAILABLE'), // 'MANDATE_TO_CONFIGURE' (initial catalog) | 'MANDATE_AVAILABLE'
  priorityRank: integer('priority_rank').notNull().default(99),
  boxShareId: text('box_share_id'),
  isActiveMandate: integer('is_active_mandate', { mode: 'boolean' }).notNull().default(true),
  rulesJson: text('rules_json').notNull(),
  notes: text('notes'),
  partitaIva: text('partita_iva'),
  referente: text('referente'),
  email: text('email'),
  pec: text('pec'),
  telefono: text('telefono'),
  legalName: text('legal_name'),
  website: text('website'),
  address: text('address'),
  customerContacts: text('customer_contacts'),
  commodities: text('commodities'), // 'POWER' | 'GAS' | 'DUAL' | null
  isActive: integer('is_active', { mode: 'boolean' }).notNull().default(true),
  moduleId: text('module_id'), // module that brought it; null = added by hand
  updatedAt: text('updated_at').notNull()
});

export const contracts = sqliteTable('contracts', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  clientId: integer('client_id').notNull().references(() => clients.id, { onDelete: 'cascade' }),
  supplyPointId: integer('supply_point_id').references(() => supplyPoints.id, { onDelete: 'set null' }),
  assignedAgentId: integer('assigned_agent_id').notNull().references(() => users.id),
  supplierId: integer('supplier_id').references(() => suppliers.id, { onDelete: 'set null' }),
  supplierName: text('supplier_name').notNull(),
  mandateChannel: text('mandate_channel').default('Senza mandato'),
  commodity: text('commodity').notNull(), // 'LUCE' | 'GAS' | 'DUAL'
  operationType: text('operation_type').notNull().default('SWITCH'),
  offerName: text('offer_name'),
  cteCode: text('cte_code'),
  priceType: text('price_type').default('FIX'), // 'FIX' | 'VAR' | 'MISTA' | 'TUTELA' | 'STG'
  status: text('status').notNull().default('FIRMATO'),
  signDate: text('sign_date'),
  portalUploadDate: text('portal_upload_date'),
  activationDate: text('activation_date'),
  durationMonths: integer('duration_months'),
  expiryDate: text('expiry_date'),
  isIndefinite: integer('is_indefinite', { mode: 'boolean' }).notNull().default(false),
  crmContractCode: text('crm_contract_code'),
  partnerOutcome: text('partner_outcome'),
  koReason: text('ko_reason'),
  portalKoReason: text('portal_ko_reason'), // ultimo motivo scritto dal portale: se è diverso da ko_reason, quello è scritto a mano
  ridFlag: integer('rid_flag', { mode: 'boolean' }).notNull().default(false),
  webFlag: integer('web_flag', { mode: 'boolean' }).notNull().default(false),
  commissionExpected: real('commission_expected'),
  commissionPaid: real('commission_paid'),
  paymentDate: text('payment_date'),
  commissionReversed: real('commission_reversed'),
  reversalDate: text('reversal_date'),
  contactType: text('contact_type'), // CONTACT_TYPE_CODES; vuoto = da confermare
  earlyExecution: integer('early_execution', { mode: 'boolean' }), // richiesta di esecuzione anticipata; vuoto = vale la scheda cliente
  summarySheetDate: text('summary_sheet_date'), // Scheda sintetica consegnata il
  contractCopyDate: text('contract_copy_date'), // copia del contratto firmato consegnata il
  cteModulisticaId: integer('cte_modulistica_id'), // → modulistica_items.id (riferimento origine)
  hasPenalties: integer('has_penalties', { mode: 'boolean' }), // NULL=da verificare, 0=no, 1=sì
  penaltiesNotes: text('penalties_notes'),
  /** Giorno da cui la pratica è nel suo stato: lo scrive il database (triggers.mjs), non chi salva. */
  statusChangedAt: text('status_changed_at'),
  prevHolderName: text('prev_holder_name'),
  prevHolderCfPiva: text('prev_holder_cf_piva'),
  sourceSection: text('source_section').default('MANUAL'),
  notes: text('notes'),
  mandateId: integer('mandate_id'), // → agent_mandates.id
  importRef: text('import_ref'), // origine dati pregressi
  portalStatus: text('portal_status'),
  portalSyncedAt: text('portal_synced_at'),
  fileUpdatedAt: text('file_updated_at'), // stato, importi o pagamento cambiati da file
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull()
});

export const timelineEvents = sqliteTable('timeline_events', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  clientId: integer('client_id').notNull().references(() => clients.id, { onDelete: 'cascade' }),
  supplyPointId: integer('supply_point_id').references(() => supplyPoints.id, { onDelete: 'set null' }),
  contractId: integer('contract_id').references(() => contracts.id, { onDelete: 'set null' }),
  eventDate: text('event_date').notNull(),
  eventType: text('event_type').notNull(),
  supplierName: text('supplier_name'),
  offerCte: text('offer_cte'),
  title: text('title').notNull(),
  description: text('description'),
  documentRef: text('document_ref'),
  outcome: text('outcome'), // esito di un contatto: codici in shared/src/callbacks.ts
  createdByUserId: integer('created_by_user_id').references(() => users.id, { onDelete: 'set null' }),
  createdAt: text('created_at').notNull()
});

/** Richiami di un cliente (versions.ts, versione 35): `eventId` è il contatto da cui nasce, `doneAt` vuoto = ancora da fare. */
export const callbacks = sqliteTable('callbacks', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  clientId: integer('client_id').notNull().references(() => clients.id, { onDelete: 'cascade' }),
  contractId: integer('contract_id').references(() => contracts.id, { onDelete: 'set null' }),
  eventId: integer('event_id').references(() => timelineEvents.id, { onDelete: 'set null' }),
  dueDate: text('due_date').notNull(),
  createdBy: integer('created_by').references(() => users.id, { onDelete: 'set null' }),
  createdAt: text('created_at').notNull(),
  doneAt: text('done_at'),
  doneBy: integer('done_by').references(() => users.id, { onDelete: 'set null' })
});

export const mediaFiles = sqliteTable('media_files', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  clientId: integer('client_id').notNull().references(() => clients.id, { onDelete: 'cascade' }),
  supplyPointId: integer('supply_point_id').references(() => supplyPoints.id, { onDelete: 'set null' }),
  contractId: integer('contract_id').references(() => contracts.id, { onDelete: 'set null' }),
  category: text('category').notNull().default('ALTRO'),
  originalName: text('original_name').notNull(),
  storedPath: text('stored_path').notNull(),
  mimeType: text('mime_type').notNull(),
  sizeBytes: integer('size_bytes').notNull().default(0),
  issueDate: text('issue_date'),
  expiryDate: text('expiry_date'),
  notes: text('notes'),
  uploadedByUserId: integer('uploaded_by_user_id').references(() => users.id, { onDelete: 'set null' }),
  createdAt: text('created_at').notNull()
});

/** Documenti di un mandato, di un'agenzia o di un fornitore (uno solo dei tre): lettere d'incarico, listini, condizioni. */
export const recordFiles = sqliteTable('record_files', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  mandateId: integer('mandate_id'),
  agencyId: integer('agency_id'),
  supplierId: integer('supplier_id'),
  category: text('category').notNull().default('ALTRO'),
  originalName: text('original_name').notNull(),
  storedPath: text('stored_path').notNull(),
  mimeType: text('mime_type').notNull(),
  sizeBytes: integer('size_bytes').notNull().default(0),
  expiryDate: text('expiry_date'),
  notes: text('notes'),
  uploadedByUserId: integer('uploaded_by_user_id').references(() => users.id, { onDelete: 'set null' }),
  createdAt: text('created_at').notNull()
});

/** Fornitori del catalogo iniziale eliminati dall'utente: all'avvio non si rimettono. */
export const removedSuppliers = sqliteTable('removed_suppliers', {
  slug: text('slug').primaryKey(),
  name: text('name').notNull(),
  removedAt: text('removed_at').notNull()
});

/** Moduli accesi almeno una volta (cartella data/moduli/<id>): scelta dell'utente e ultimo caricamento. Vedi plugins/loader.ts */
export const modules = sqliteTable('modules', {
  id: text('id').primaryKey(),
  enabled: integer('enabled', { mode: 'boolean' }).notNull().default(false),
  enabledAt: text('enabled_at'), // il primo acceso viene prima
  loadingAt: text('loading_at'), // scritto mentre si carica
  startedAt: text('started_at'), // scritto prima di eseguirlo, tolto quando l'avvio è confermato o Wattly si chiude in ordine: vedi plugins/start-guard.ts
  confirmedVersion: text('confirmed_version'), // ultima versione con un avvio confermato
  badStarts: integer('bad_starts').notNull().default(0), // avvii di fila finiti male
  name: text('name').notNull(),
  version: text('version').notNull(),
  contentsJson: text('contents_json'),
  error: text('error') // perché l'ha spento Wattly
});

/** Regole che un modulo porta per un fornitore, con le loro fonti: valgono per le agenzie del suo portale. Vedi services/suppliers/affiliations.ts */
export const supplierModuleRules = sqliteTable('supplier_module_rules', {
  supplierId: integer('supplier_id').notNull().references(() => suppliers.id, { onDelete: 'cascade' }),
  moduleId: text('module_id').notNull(),
  rulesJson: text('rules_json').notNull(),
  updatedAt: text('updated_at').notNull()
}, (t) => [primaryKey({ columns: [t.supplierId, t.moduleId] })]);

/** Elenco ufficiale dei venditori di luce e gas (ARERA e fonti future), per sceglierne i propri fornitori. Vedi services/suppliers/supplier-catalog.ts */
export const supplierCatalog = sqliteTable('supplier_catalog', {
  commodity: text('commodity').notNull(), // 'POWER' | 'GAS'
  vatNumber: text('vat_number').notNull(),
  name: text('name').notNull(),
  address: text('address'),
  site: text('site'),
  contacts: text('contacts'),
  sourceFile: text('source_file').notNull(),
  sourceDate: text('source_date'),
  loadedAt: text('loaded_at').notNull(),
  source: text('source').notNull().default('ARERA'),
  firstSeenAt: text('first_seen_at')
}, (t) => [primaryKey({ columns: [t.commodity, t.vatNumber] })]);

/** Registro degli aggiornamenti dell'elenco ufficiale dei venditori. */
export const supplierCatalogRuns = sqliteTable('supplier_catalog_runs', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  source: text('source').notNull().default('ARERA'),
  trigger: text('trigger').notNull().default('MANUAL'), // 'MANUAL' | 'AUTO' | 'UPLOAD'
  runAt: text('run_at').notNull(),
  powerRows: integer('power_rows').notNull().default(0),
  gasRows: integer('gas_rows').notNull().default(0),
  addedVats: integer('added_vats').notNull().default(0),
  removedVats: integer('removed_vats').notNull().default(0),
  changedVats: integer('changed_vats').notNull().default(0),
  status: text('status').notNull().default('OK'), // 'OK' | 'ERROR'
  error: text('error')
});

/** Avvisi di divergenza spenti (acknowledged) per fornitore e tipologia, legati all'impronta del conflitto. */
export const supplierCatalogAcks = sqliteTable('supplier_catalog_acks', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  supplierId: integer('supplier_id').notNull().references(() => suppliers.id, { onDelete: 'cascade' }),
  kind: text('kind').notNull(), // 'MISSING_IN_CATALOG' | 'UNLINKED_VAT' | 'DATA_DIFF' | 'COMMODITY_MISMATCH'
  fingerprint: text('fingerprint').notNull(),
  acknowledgedBy: integer('acknowledged_by').references(() => users.id, { onDelete: 'set null' }),
  acknowledgedAt: text('acknowledged_at').notNull(),
  note: text('note')
});

/** Venditori con offerte attive nei dati aperti del Portale Offerte, per partita IVA. Vedi services/suppliers/portal-offers.ts */
export const supplierOffers = sqliteTable('supplier_offers', {
  vatNumber: text('vat_number').primaryKey(),
  powerOffers: integer('power_offers').notNull().default(0),
  gasOffers: integer('gas_offers').notNull().default(0),
  dualOffers: integer('dual_offers').notNull().default(0),
  site: text('site'),
  phone: text('phone'),
  sourceDate: text('source_date'),
  loadedAt: text('loaded_at').notNull()
});

export const pdfTemplateSettings = sqliteTable('pdf_template_settings', {
  id: integer('id').primaryKey(),
  agencyName: text('agency_name').notNull(),
  subtitle: text('subtitle').notNull(),
  versionLabel: text('version_label').notNull(),
  defaultFooterNote: text('default_footer_note').notNull(),
  privatiUpdatedAt: text('privati_updated_at'),
  businessUpdatedAt: text('business_updated_at')
});

export const territorialRules = sqliteTable('territorial_rules', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  supplierSlug: text('supplier_slug').notNull(),
  ruleKind: text('rule_kind').notNull(), // tipo di regola, definito dai moduli che la usano
  comuneNorm: text('comune_norm'),
  comuneDisplay: text('comune_display'),
  provincia: text('provincia'),
  regione: text('regione'),
  cap: text('cap'),
  belfiore: text('belfiore'),
  remiCode: text('remi_code'),
  servizioEe: integer('servizio_ee'),
  societaEe: text('societa_ee'),
  servizioGas: integer('servizio_gas'),
  societaGas: text('societa_gas'),
  statoZona: text('stato_zona'),
  distributore: text('distributore'),
  sourceFile: text('source_file'),
  /** Affiliazione per cui vale la riga: un'agenzia, i fornitori diretti (`direct`) o, senza nessuna delle due, tutte. */
  agencyId: integer('agency_id'),
  direct: integer('direct', { mode: 'boolean' }).notNull().default(false),
  /** Modulo che le porta: valgono per le agenzie del suo portale */
  moduleId: text('module_id'),
  updatedAt: text('updated_at').notNull()
});

/** Modifiche a mano alle regole di un fornitore, rispetto al livello sopra (`rulesLevel` in services/suppliers/affiliations.ts), per un'agenzia o, senza agenzia, per i fornitori diretti. */
export const affiliationSupplierRules = sqliteTable('affiliation_supplier_rules', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  agencyId: integer('agency_id'),
  supplierId: integer('supplier_id').notNull().references(() => suppliers.id, { onDelete: 'cascade' }),
  rulesJson: text('rules_json').notNull(), // solo le voci fissate; null = voce vuota anche se la generale ha un valore
  updatedAt: text('updated_at').notNull()
});

/** Abbinamento di colonne e stati dei file di «Aggiorna stati da file», ricordato per un'agenzia o, senza agenzia, per i fornitori diretti. */
export const statusImportMappings = sqliteTable('status_import_mappings', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  agencyId: integer('agency_id'),
  columnsJson: text('columns_json').notNull(), // intestazione → campi abbinati; un elenco vuoto = colonna da ignorare
  statesJson: text('states_json').notNull(), // stato scritto nel file → stato della pratica
  updatedAt: text('updated_at').notNull()
});

export const modulisticaItems = sqliteTable('modulistica_items', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  supplierLabel: text('supplier_label').notNull(),
  supplierSlug: text('supplier_slug'),
  folderPath: text('folder_path').notNull(),
  fileName: text('file_name').notNull(),
  category: text('category').notNull(), // 'CTE' | 'PDA' | 'VADEMECUM' | 'QUALITY_CALL' | 'MODULISTICA' | 'PIANO_PROVVIGIONALE' | 'ESEMPI' | 'ALTRO'
  fileType: text('file_type'),
  sizeKb: integer('size_kb').notNull().default(0),
  updatedDate: text('updated_date'),
  createdDate: text('created_date'),
  expiryDate: text('expiry_date'),
  offerStatus: text('offer_status').notNull().default('ND'),
  isLocal: integer('is_local', { mode: 'boolean' }).notNull().default(false),
  localPath: text('local_path'),
  boxUrl: text('box_url'),
  remoteFileId: text('remote_file_id'),
  removedAt: text('removed_at'),
  portalId: integer('portal_id'),
  syncedAt: text('synced_at').notNull()
});


// ---------------------------------------------------------------------------
// Tabelle create con SQL diretto (server/src/db/schema-sql.ts).
// Le definizioni qui sotto le descrivono per Drizzle e per la futura migrazione a PostgreSQL:
// se si modifica una colonna, aggiornare entrambi i punti.

export const appSettings = sqliteTable('app_settings', {
  key: text('key').primaryKey(),
  value: text('value').notNull(),
  updatedAt: text('updated_at').notNull()
});

/** Scadenze già avvisate per email (versions.ts, versione 3): `kind` CONTRACT o DOC, `stage` 120, 60 o 30 giorni. */
export const deadlineNotices = sqliteTable(
  'deadline_notices',
  {
    userId: integer('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    kind: text('kind').notNull(),
    refId: integer('ref_id').notNull(),
    expiryDate: text('expiry_date').notNull(),
    stage: integer('stage').notNull(),
    sentAt: text('sent_at').notNull()
  },
  (t) => [primaryKey({ columns: [t.userId, t.kind, t.refId, t.expiryDate, t.stage] })]
);

export const portals = sqliteTable('portals', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  slug: text('slug').notNull().unique(),
  name: text('name').notNull(),
  baseUrl: text('base_url').notNull(),
  adapter: text('adapter').notNull().default(''),
  configJson: text('config_json').notNull().default('{}'),
  active: integer('active', { mode: 'boolean' }).notNull().default(true),
  moduleId: text('module_id'), // module that reads it
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull()
});

export const portalAccounts = sqliteTable(
  'portal_accounts',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    userId: integer('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    portalId: integer('portal_id').notNull().references(() => portals.id, { onDelete: 'cascade' }),
    username: text('username').notNull(),
    secretEnc: text('secret_enc'), // AES-256-GCM, chiave in data/.secret.key
    autoSync: integer('auto_sync', { mode: 'boolean' }).notNull().default(true),
    portalDisplayName: text('portal_display_name'),
    lastLoginAt: text('last_login_at'),
    lastSyncAt: text('last_sync_at'),
    lastSyncStatus: text('last_sync_status'),
    lastError: text('last_error'),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull()
  },
  (t) => [uniqueIndex('portal_accounts_user_portal').on(t.userId, t.portalId)]
);

export const portalContracts = sqliteTable(
  'portal_contracts',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    portalId: integer('portal_id').notNull().references(() => portals.id, { onDelete: 'cascade' }),
    userId: integer('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    lineKey: text('line_key').notNull(),
    sourcePage: text('source_page'),
    contractCode: text('contract_code'),
    dataContratto: text('data_contratto'),
    dataInserimento: text('data_inserimento'),
    ragioneSociale: text('ragione_sociale'),
    cfPiva: text('cf_piva'),
    gestore: text('gestore'),
    profilo: text('profilo'),
    tipologia: text('tipologia'),
    offerta: text('offerta'),
    podPdr: text('pod_pdr'),
    potenza: text('potenza'),
    stato: text('stato'),
    note: text('note'),
    esitoPartner: text('esito_partner'),
    provvigione: real('provvigione'),
    dataPagamento: text('data_pagamento'),
    contractId: integer('contract_id').references(() => contracts.id, { onDelete: 'set null' }),
    clientId: integer('client_id').references(() => clients.id, { onDelete: 'set null' }),
    firstSeenAt: text('first_seen_at').notNull(),
    lastSeenAt: text('last_seen_at').notNull(),
    statusChangedAt: text('status_changed_at'),
    previousStato: text('previous_stato'),
    checkContractId: integer('check_contract_id').references(() => contracts.id, { onDelete: 'set null' }), // da controllare: pratica con un altro codice che può essere la stessa
    checkedAt: text('checked_at'), // l'utente ha risposto: la riga non si segnala più
    paidBeforeReversal: real('paid_before_reversal') // quanto pagava la riga prima di diventare uno storno: se ne riprende solo una parte, il resto è pagato
  },
  (t) => [
    uniqueIndex('portal_contracts_line').on(t.portalId, t.userId, t.lineKey),
    index('idx_pc_user').on(t.userId, t.portalId),
    index('idx_pc_pod').on(t.podPdr),
    index('idx_pc_stato').on(t.stato)
  ]
);

export const commissionPlans = sqliteTable(
  'commission_plans',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    portalId: integer('portal_id').notNull().references(() => portals.id, { onDelete: 'cascade' }),
    userId: integer('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    gestore: text('gestore').notNull(),
    profilo: text('profilo'),
    tipologia: text('tipologia'),
    offerta: text('offerta'),
    livello: text('livello'),
    importo: real('importo'),
    importoText: text('importo_text'),
    pdfPath: text('pdf_path'),
    syncedAt: text('synced_at').notNull()
  },
  (t) => [index('idx_cp_user').on(t.userId, t.portalId, t.gestore)]
);

// Mandati degli agenti (lotto v7): agenzie/terzisti condivisi e rapporti per agente
export const agencies = sqliteTable('agencies', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  name: text('name').notNull(),
  partitaIva: text('partita_iva'),
  referente: text('referente'),
  email: text('email'),
  telefono: text('telefono'),
  website: text('website'),
  portalId: integer('portal_id').references(() => portals.id, { onDelete: 'set null' }),
  notes: text('notes'),
  createdByUserId: integer('created_by_user_id').references(() => users.id, { onDelete: 'set null' }),
  active: integer('active', { mode: 'boolean' }).notNull().default(true),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull()
});

export const agencySuppliers = sqliteTable(
  'agency_suppliers',
  {
    agencyId: integer('agency_id').notNull().references(() => agencies.id, { onDelete: 'cascade' }),
    supplierId: integer('supplier_id').notNull().references(() => suppliers.id, { onDelete: 'cascade' })
  },
  (t) => [primaryKey({ columns: [t.agencyId, t.supplierId] })]
);

export const agentMandates = sqliteTable(
  'agent_mandates',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    userId: integer('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    kind: text('kind').notNull(), // 'DIRETTO' | 'AGENZIA'
    supplierId: integer('supplier_id').references(() => suppliers.id, { onDelete: 'set null' }),
    agencyId: integer('agency_id').references(() => agencies.id, { onDelete: 'set null' }),
    agentCode: text('agent_code'),
    startDate: text('start_date'),
    endDate: text('end_date'),
    status: text('status').notNull().default('ATTIVO'), // 'ATTIVO' | 'SOSPESO' | 'CESSATO'
    notes: text('notes'),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull()
  },
  (t) => [index('idx_mandates_user').on(t.userId, t.status)]
);

// Codici agente di un mandato (migrazione 8): nessuno, uno o più; supplier_id vuoto = codice valido per tutto il mandato
export const mandateCodes = sqliteTable(
  'mandate_codes',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    mandateId: integer('mandate_id').notNull().references(() => agentMandates.id, { onDelete: 'cascade' }),
    supplierId: integer('supplier_id').references(() => suppliers.id, { onDelete: 'set null' }),
    code: text('code').notNull(),
    notes: text('notes'),
    createdAt: text('created_at').notNull()
  },
  (t) => [index('idx_mandate_codes_mandate').on(t.mandateId)]
);

// Livello provvigionale dell'agente in un mandato (versione 4): supplier_id vuoto = per tutto il mandato, valid_from vuoto = da sempre
export const mandateLevels = sqliteTable(
  'mandate_levels',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    mandateId: integer('mandate_id').notNull().references(() => agentMandates.id, { onDelete: 'cascade' }),
    supplierId: integer('supplier_id').references(() => suppliers.id, { onDelete: 'cascade' }),
    level: text('level').notNull(),
    validFrom: text('valid_from'),
    createdAt: text('created_at').notNull()
  },
  (t) => [index('idx_mandate_levels_mandate').on(t.mandateId)]
);

// Piani provvigionali inseriti a mano per i mandati senza portale (D5, migrazione 7)
export const mandatePlans = sqliteTable(
  'mandate_plans',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    mandateId: integer('mandate_id').notNull().references(() => agentMandates.id, { onDelete: 'cascade' }),
    supplierId: integer('supplier_id').notNull().references(() => suppliers.id, { onDelete: 'cascade' }),
    clientType: text('client_type'), // 'PRIVATE' | 'BUSINESS' | 'CONDOMINIUM', vuoto = tutti
    commodity: text('commodity'), // 'LUCE' | 'GAS' | 'DUAL', vuoto = tutte
    offerName: text('offer_name'), // vuoto = tutte le offerte
    level: text('level'), // livello provvigionale dell'agente, vuoto = tutti
    amount: real('amount').notNull(),
    validFrom: text('valid_from'),
    validTo: text('valid_to'),
    notes: text('notes'),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull()
  },
  (t) => [index('idx_mandate_plans_mandate').on(t.mandateId, t.supplierId)]
);

/** Loghi dei fornitori, uno per origine: data NULL = logo del portale tolto a mano, da non riscaricare. */
export const supplierLogos = sqliteTable(
  'supplier_logos',
  {
    slug: text('slug').notNull(),
    type: text('type').notNull(),
    data: blob('data', { mode: 'buffer' }),
    version: text('version').notNull(),
    origin: text('origin').notNull(), // PORTALE | SITO | MANUALE
    source: text('source'), // sito da cui è stato preso
    updatedAt: text('updated_at').notNull()
  },
  (t) => [primaryKey({ columns: [t.slug, t.origin] })]
);

/** Segnalazioni di "Da completare" che l'utente ha segnato con «Ignora avviso». */
export const acceptedIssues = sqliteTable(
  'accepted_issues',
  {
    clientId: integer('client_id').notNull().references(() => clients.id, { onDelete: 'cascade' }),
    issueKey: text('issue_key').notNull(),
    userId: integer('user_id'),
    acceptedAt: text('accepted_at').notNull()
  },
  (t) => [primaryKey({ columns: [t.clientId, t.issueKey] })]
);

/** Posizione degli indirizzi già cercati: lat NULL = non trovato; precision NULL = cercato prima che si distinguesse. */
export const addressPositions = sqliteTable('address_positions', {
  addressKey: text('address_key').primaryKey(),
  lat: real('lat'),
  lon: real('lon'),
  precision: text('precision'), // civico | via | comune
  source: text('source').notNull().default('servizio'), // servizio | manuale
  updatedAt: text('updated_at').notNull()
});

export const portalSyncRuns = sqliteTable('portal_sync_runs', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  portalId: integer('portal_id').notNull(),
  userId: integer('user_id').notNull(),
  triggerKind: text('trigger_kind').notNull(),
  status: text('status').notNull(),
  startedAt: text('started_at').notNull(),
  finishedAt: text('finished_at'),
  summaryJson: text('summary_json'),
  logText: text('log_text')
});

// Registro compensi ed estratti conto trimestrali (#230, #226)
export const earningsEntries = sqliteTable(
  'earnings_entries',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    userId: integer('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    mandateId: integer('mandate_id').references(() => agentMandates.id, { onDelete: 'set null' }),
    principalName: text('principal_name').notNull(),
    docType: text('doc_type').notNull().default('FATTURA'),
    docNumber: text('doc_number'),
    docDate: text('doc_date'),
    periodFrom: text('period_from'),
    periodTo: text('period_to'),
    taxableAmount: real('taxable_amount').notNull().default(0),
    vatAmount: real('vat_amount').notNull().default(0),
    withholdingAmount: real('withholding_amount').notNull().default(0),
    enasarcoAmount: real('enasarco_amount').notNull().default(0),
    otherDeductions: real('other_deductions').notNull().default(0),
    reversalsAmount: real('reversals_amount').notNull().default(0),
    netAmount: real('net_amount').notNull().default(0),
    collectionDate: text('collection_date'),
    status: text('status').notNull().default('PROPOSTA'),
    attachmentName: text('attachment_name'),
    attachmentPath: text('attachment_path'),
    attachmentMime: text('attachment_mime'),
    attachmentSize: integer('attachment_size'),
    sourceKey: text('source_key'),
    notes: text('notes'),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull()
  },
  (t) => [index('idx_earnings_user_collection').on(t.userId, t.collectionDate)]
);

export const commissionStatements = sqliteTable(
  'commission_statements',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    userId: integer('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    mandateId: integer('mandate_id').notNull().references(() => agentMandates.id, { onDelete: 'cascade' }),
    year: integer('year').notNull(),
    quarter: integer('quarter').notNull(),
    statementAmount: real('statement_amount').notNull(),
    statementDate: text('statement_date'),
    paymentDueDate: text('payment_due_date'),
    notes: text('notes'),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull()
  },
  (t) => [uniqueIndex('commission_statements_user_mandate_period').on(t.userId, t.mandateId, t.year, t.quarter)]
);

export const userPreferences = sqliteTable(
  'user_preferences',
  {
    userId: integer('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    prefKey: text('pref_key').notNull(), // es. columns.<pagina>, sort.<pagina>
    valueJson: text('value_json').notNull(),
    updatedAt: text('updated_at').notNull()
  },
  (t) => [primaryKey({ columns: [t.userId, t.prefKey] })]
);

// Possibili doppioni che l'utente ha deciso di lasciare separati (lotto v10, migrazione 6)
