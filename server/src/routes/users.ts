import { styled, styledField } from '../db/text-case.js';
import { Router, type NextFunction, type Request, type Response } from 'express';
import { z } from 'zod';
import { inTransaction, sqlite } from '../db/connection.js';
import { hashPassword } from '../db/init.js';
import { activeAssignee, type AuthUser, can, canAccessAll, HttpError, requireAuth, requirePermission } from '../middleware/auth.js';
import { recordFilesOf, setAsideFiles } from '../services/files/removed-files.js';
import { visiblePortal } from '../services/modules/module-scope.js';
import { transferPortfolio } from '../services/clients/portfolio.js';
import { loginTaken, usernameRule } from '../services/system/logins.js';
import { isValidTaxCode } from '../services/clients/client-identity.js';
import {
  AGENT_FIGURES,
  COMPANY_KINDS,
  INCARICATO_MODES,
  MANDATE_SCOPES,
  missingProfileFields,
  parseWorkMethods,
  profileCfMismatches,
  SUBJECT_TYPES,
  TAX_REGIMES,
  WORK_METHOD_CODES,
  type AgentProfileData
} from '../../../shared/src/agent-profile.js';
import { formatATECO, parseDateFlexible, validateATECO, validateIBAN, validatePhone, validatePIVA, validateProv, validateSDI } from '../../../shared/src/validators.js';
import {
  activeAdminsExcept,
  ALL_PERMISSIONS,
  baseProfileOfRole,
  isAdminRole,
  isPermission,
  listRoles,
  PERMISSIONS,
  permissionsOfRole,
  roleIdBySlug,
  syncBaseProfiles
} from '../services/system/permissions.js';
import { evaluateAgentStatus } from '../services/system/agent-rules.js';

export const usersRouter = Router();
export const rolesRouter = Router();

usersRouter.use(requireAuth);
rolesRouter.use(requireAuth);

/**
 * Scheda utente (Fase 32): ogni dato identificativo ha il suo campo. Il nome mostrato (full_name) si calcola da
 * nome + cognome, o dalla ragione sociale; i codici agente non stanno qui ma nei mandati (nessuno, uno o più).
 */
const PROFILE_COLS: Record<string, string> = {
  nome: 'nome',
  cognome: 'cognome',
  ragioneSociale: 'ragione_sociale',
  codiceFiscale: 'codice_fiscale',
  vatNumber: 'vat_number',
  email: 'email',
  pec: 'pec',
  phone: 'phone',
  cellulare: 'cellulare',
  birthDate: 'birth_date',
  birthPlace: 'birth_place',
  birthProv: 'birth_prov',
  indirizzoVia: 'indirizzo_via',
  indirizzoCiv: 'indirizzo_civ',
  indirizzoCap: 'indirizzo_cap',
  indirizzoComune: 'indirizzo_comune',
  indirizzoProv: 'indirizzo_prov',
  iban: 'iban',
  enasarco: 'enasarco',
  notes: 'notes',
  agentFigure: 'agent_figure',
  subjectType: 'subject_type',
  hasVat: 'has_vat',
  taxRegime: 'tax_regime',
  sdi: 'sdi',
  ateco: 'ateco',
  mandateScope: 'mandate_scope',
  reaNumber: 'rea_number',
  reaProv: 'rea_prov',
  sciaDate: 'scia_date',
  hasCollaborators: 'has_collaborators',
  legalForm: 'legal_form',
  legalRep: 'legal_rep',
  companyKind: 'company_kind',
  incaricoDate: 'incarico_date',
  badgeNumber: 'badge_number',
  badgeExpiry: 'badge_expiry',
  incaricatoMode: 'incaricato_mode',
  workMethods: 'work_methods_json'
};

const USER_SQL = `
  SELECT u.id, u.email, u.username, u.full_name as fullName, u.role, u.role_id as roleId, r.name as roleName,
         u.nome, u.cognome, u.ragione_sociale as ragioneSociale, u.codice_fiscale as codiceFiscale, u.vat_number as vatNumber,
         u.pec, u.phone, u.cellulare, u.birth_date as birthDate, u.birth_place as birthPlace, u.birth_prov as birthProv,
         u.indirizzo_via as indirizzoVia, u.indirizzo_civ as indirizzoCiv, u.indirizzo_cap as indirizzoCap,
         u.indirizzo_comune as indirizzoComune, u.indirizzo_prov as indirizzoProv, u.iban, u.enasarco, u.notes,
         u.agent_figure as agentFigure, u.subject_type as subjectType, u.has_vat as hasVat, u.tax_regime as taxRegime,
         u.sdi, u.ateco, u.mandate_scope as mandateScope, u.rea_number as reaNumber, u.rea_prov as reaProv,
         u.scia_date as sciaDate, u.has_collaborators as hasCollaborators, u.legal_form as legalForm,
         u.legal_rep as legalRep, u.company_kind as companyKind, u.incarico_date as incaricoDate,
         u.badge_number as badgeNumber, u.badge_expiry as badgeExpiry, u.incaricato_mode as incaricatoMode,
         u.work_methods_json as workMethodsJson,
         u.profile_grace_until as profileGraceUntil, u.profile_unlocked as profileUnlocked,
         u.active, u.own_clients as ownClients, u.must_change_password as mustChangePassword, u.created_at as createdAt,
         (SELECT COUNT(*) FROM clients c WHERE c.assigned_agent_id = u.id) as clients,
         (SELECT COUNT(*) FROM contracts k WHERE k.assigned_agent_id = u.id) as contracts,
         (SELECT MAX(last_sync_at) FROM portal_accounts pa JOIN portals p ON p.id = pa.portal_id WHERE pa.user_id = u.id AND ${visiblePortal('p')}) as lastPortalSync,
         (SELECT COUNT(*) FROM portal_accounts pa JOIN portals p ON p.id = pa.portal_id WHERE pa.user_id = u.id AND ${visiblePortal('p')}) as portalAccounts
  FROM users u LEFT JOIN roles r ON r.id = u.role_id`;

type Row = Record<string, unknown>;

/** Codici agente dell'utente, presi dai suoi mandati: un elenco vuoto è normale. */
function agentCodesOf(userId: number): Array<{ mandateId: number; mandate: string; status: string; code: string; supplierName: string | null }> {
  return (sqlite
    .prepare(
      `SELECT m.id as mandateId, CASE WHEN m.kind = 'DIRETTO' THEN 'Diretto ' || IFNULL(ms.name, 'fornitore') ELSE IFNULL(a.name, 'Agenzia') END as mandate,
              m.status, c.code, s.name as supplierName
       FROM mandate_codes c JOIN agent_mandates m ON m.id = c.mandate_id
       LEFT JOIN suppliers s ON s.id = c.supplier_id LEFT JOIN suppliers ms ON ms.id = m.supplier_id LEFT JOIN agencies a ON a.id = m.agency_id
       WHERE m.user_id = ? ORDER BY m.status, mandate, s.name`
    )
    .all(userId) as unknown as Array<{ mandateId: number; mandate: string; status: string; code: string; supplierName: string | null }>);
}

function mandatesCount(userId: number): number {
  return Number((sqlite.prepare("SELECT COUNT(*) as n FROM agent_mandates WHERE user_id = ? AND status <> 'CESSATO'").get(userId) as { n: number }).n);
}

const triBool = (v: unknown): boolean | null => (v === null || v === undefined ? null : Boolean(Number(v)));

function profileChecks(p: AgentProfileData) {
  return {
    missingFields: missingProfileFields(p),
    cfMismatches: profileCfMismatches(p)
  };
}

function decorate(r: Row) {
  const id = Number(r.id);
  const { workMethodsJson, ...rest } = r;
  const profile: Row = {
    ...rest,
    hasVat: triBool(r.hasVat),
    hasCollaborators: triBool(r.hasCollaborators),
    workMethods: parseWorkMethods(workMethodsJson)
  };
  return {
    ...profile,
    ...profileChecks(profile as AgentProfileData),
    id,
    active: Boolean(r.active),
    ownClients: Boolean(r.ownClients),
    profileGraceUntil: r.profileGraceUntil ? String(r.profileGraceUntil) : null,
    profileUnlocked: Boolean(r.profileUnlocked),
    mustChangePassword: Boolean(r.mustChangePassword),
    clients: Number(r.clients || 0),
    contracts: Number(r.contracts || 0),
    portalAccounts: Number(r.portalAccounts || 0),
    mandates: mandatesCount(id),
    agentCodes: agentCodesOf(id)
  };
}

function getUser(id: number) {
  const r = sqlite.prepare(`${USER_SQL} WHERE u.id = ?`).get(id) as Row | undefined;
  return r ? decorate(r) : null;
}

function portfolioSize(id: number): number {
  return Number((sqlite.prepare('SELECT COUNT(*) as n FROM clients WHERE assigned_agent_id = ?').get(id) as { n: number }).n);
}

const STRING_PROFILE_KEYS = [
  'nome', 'cognome', 'ragioneSociale', 'codiceFiscale', 'vatNumber', 'email', 'pec', 'phone', 'cellulare',
  'birthDate', 'birthPlace', 'birthProv', 'indirizzoVia', 'indirizzoCiv', 'indirizzoCap', 'indirizzoComune', 'indirizzoProv',
  'iban', 'enasarco', 'notes',
  'agentFigure', 'subjectType', 'taxRegime', 'sdi', 'ateco', 'mandateScope', 'reaNumber', 'reaProv', 'sciaDate',
  'legalForm', 'legalRep', 'companyKind', 'incaricoDate', 'badgeNumber', 'badgeExpiry', 'incaricatoMode'
] as const;

const opt = z.string().optional().nullable();
const boolOpt = z.union([z.boolean(), z.literal(0), z.literal(1), z.literal(''), z.literal('true'), z.literal('false')]).optional().nullable();
const profileSchema = z.object({
  ...(Object.fromEntries(STRING_PROFILE_KEYS.map((k) => [k, opt])) as Record<string, typeof opt>),
  hasVat: boolOpt,
  hasCollaborators: boolOpt,
  workMethods: z.array(z.string()).optional().nullable()
});

const ENUM_CHECKS: Array<[string, readonly string[], string]> = [
  ['agentFigure', AGENT_FIGURES, 'Inquadramento non valido'],
  ['subjectType', SUBJECT_TYPES, 'Forma del soggetto non valida'],
  ['taxRegime', TAX_REGIMES, 'Regime fiscale non valido'],
  ['mandateScope', MANDATE_SCOPES, 'Scelta mono/plurimandatario non valida'],
  ['companyKind', COMPANY_KINDS, 'Tipo di società non valido'],
  ['incaricatoMode', INCARICATO_MODES, 'Modalità incaricato non valida']
];

const parseTriBool = (v: unknown): number | null => {
  if (v === null || v === '') return null;
  if (v === true || v === 1 || v === 'true') return 1;
  if (v === false || v === 0 || v === 'false') return 0;
  return null;
};

/** Dati anagrafici e fiscali puliti e controllati solo nella forma (solo i campi presenti nel body). */
function profileFrom(body: Row, field: (name: string, msg: string) => never): Record<string, string | number | null> {
  const parsed = profileSchema.safeParse(body);
  if (!parsed.success) field('', 'Dati anagrafici non validi');
  const out: Record<string, string | number | null> = {};
  const data = parsed.data as Record<string, unknown>;
  for (const k of STRING_PROFILE_KEYS) {
    const v = data[k];
    if (v === undefined) continue;
    let s = v === null ? '' : String(v).trim();
    if (['codiceFiscale', 'iban', 'sdi'].includes(k)) s = s.replace(/\s+/g, '');
    if (k === 'vatNumber') s = s.toUpperCase().replace(/\s+/g, '').replace(/^IT/, '');
    if (k === 'ateco' && s) s = formatATECO(s);
    // L'email serve per entrare: resta in minuscolo. Il resto segue l'impostazione (db/text-case.ts)
    s = k === 'email' ? s.toLowerCase() : styledField('users', k, s);
    if (['nome', 'cognome', 'ragioneSociale', 'notes', 'indirizzoVia', 'indirizzoComune', 'birthPlace', 'legalForm', 'legalRep'].includes(k) && s.length > 200) field(k, 'Testo troppo lungo');
    if (['enasarco', 'badgeNumber'].includes(k) && s.length > 40) field(k, 'Massimo 40 caratteri');
    out[k] = s === '' ? null : s;
  }
  for (const bk of ['hasVat', 'hasCollaborators'] as const) {
    if (data[bk] !== undefined) out[bk] = parseTriBool(data[bk]);
  }
  if (data.workMethods !== undefined) {
    if (data.workMethods === null) {
      out.workMethods = null;
    } else {
      const allowed = new Set<string>(WORK_METHOD_CODES);
      const list = data.workMethods as string[];
      if (list.some((x) => !allowed.has(x))) field('workMethods', 'Metodo di lavoro non valido');
      const unique = [...new Set(list)];
      out.workMethods = unique.length ? JSON.stringify(unique) : null;
    }
  }
  for (const [key, allowed, msg] of ENUM_CHECKS) {
    if (typeof out[key] === 'string' && !allowed.includes(out[key] as string)) field(key, msg);
  }
  if (typeof out.codiceFiscale === 'string' && !isValidTaxCode(out.codiceFiscale)) field('codiceFiscale', 'Codice fiscale non valido');
  if (typeof out.vatNumber === 'string' && !validatePIVA(out.vatNumber).ok) field('vatNumber', 'Partita IVA non valida');
  if (typeof out.iban === 'string' && !validateIBAN(out.iban).ok) field('iban', 'IBAN non valido');
  if (typeof out.sdi === 'string' && !validateSDI(out.sdi)) field('sdi', 'Codice destinatario SDI non valido (6 o 7 caratteri)');
  if (typeof out.ateco === 'string' && !validateATECO(out.ateco)) field('ateco', 'Codice ATECO non valido (es. 46.18.96)');
  if (typeof out.reaNumber === 'string' && !/^[A-Z0-9\-\s/]{1,30}$/i.test(out.reaNumber)) field('reaNumber', 'Numero REA non valido');
  for (const k of ['email', 'pec']) if (typeof out[k] === 'string' && !z.string().email().safeParse(out[k]).success) field(k, k === 'pec' ? 'PEC non valida' : 'Email non valida');
  for (const k of ['cellulare', 'phone']) if (typeof out[k] === 'string' && !validatePhone(out[k] as string)) field(k, k === 'cellulare' ? 'Numero di cellulare non valido' : 'Numero di telefono non valido');
  const dateLabels: Array<[string, string]> = [
    ['birthDate', 'Data di nascita non valida'],
    ['sciaDate', 'Data SCIA non valida'],
    ['incaricoDate', 'Data dell\'incarico non valida'],
    ['badgeExpiry', 'Scadenza tesserino non valida']
  ];
  for (const [k, msg] of dateLabels) {
    if (typeof out[k] === 'string' && parseDateFlexible(out[k] as string)?.iso !== out[k]) field(k, msg);
  }
  for (const k of ['birthProv', 'indirizzoProv', 'reaProv']) if (typeof out[k] === 'string' && !validateProv(out[k] as string)) field(k, 'Provincia: due lettere (es. MN)');
  if (typeof out.indirizzoCap === 'string' && !/^\d{5}$/.test(out.indirizzoCap)) field('indirizzoCap', 'CAP di 5 cifre');
  return out;
}

function fieldError(name: string, msg: string): never {
  throw new HttpError(400, msg, name ? { field: name } : undefined);
}

/** Nome mostrato: "Nome Cognome", altrimenti la ragione sociale, altrimenti il nome scritto a mano. */
function displayName(nome: unknown, cognome: unknown, ragione: unknown, typed: unknown): string {
  const person = [nome, cognome].map((v) => String(v ?? '').trim()).filter(Boolean).join(' ');
  return styled('NOME', person || String(ragione ?? '').trim() || String(typed ?? '').trim());
}

/** Colonne da aggiornare con i dati anagrafici del body, nome mostrato compreso. */
function profileChanges(b: Row, target: Row): Record<string, unknown> {
  const profile = profileFrom(b, fieldError);
  if (typeof profile.email === 'string' && loginTaken(profile.email, Number(target.id))) throw new HttpError(409, 'Esiste già un utente con questa email', { field: 'email' });
  const set: Record<string, unknown> = Object.fromEntries(Object.entries(profile).map(([k, v]) => [PROFILE_COLS[k], v]));
  const now = { ...target, ...set };
  const name = displayName(now.nome, now.cognome, now.ragione_sociale, b.fullName ?? target.full_name);
  if (name.length < 2) fieldError('nome', 'Scrivi nome e cognome (o la ragione sociale)');
  return { ...set, full_name: name };
}

function updateUser(id: number, set: Record<string, unknown>) {
  const keys = Object.keys(set);
  if (keys.length) sqlite.prepare(`UPDATE users SET ${keys.map((k) => `${k} = ?`).join(', ')} WHERE id = ?`).run(...(Object.values(set) as Array<string | number | null>), id);
}

function resolveRole(body: Row): number | undefined {
  if (body.roleId !== undefined && body.roleId !== null && body.roleId !== '') {
    const id = Number(body.roleId);
    if (!sqlite.prepare('SELECT 1 FROM roles WHERE id = ?').get(id)) throw new HttpError(400, 'Ruolo inesistente', { field: 'roleId' });
    return id;
  }
  return undefined;
}

/**
 * Regola «non più di quanto si ha»: chi gestisce gli utenti senza essere Amministratore tocca solo utenti, e assegna solo
 * ruoli, senza permessi che a lui mancano; mai il ruolo Amministratore. Un utente senza ruolo non ha permessi.
 */
function canHandleRole(actor: AuthUser, roleId: number | null): boolean {
  if (isAdminRole(actor.roleId)) return true;
  return !isAdminRole(roleId) && permissionsOfRole(roleId).every((p) => can(actor, p));
}

function assertManageable(actor: AuthUser, targetRoleId: unknown): void {
  if (!canHandleRole(actor, Number(targetRoleId) || null)) {
    throw new HttpError(403, 'Non puoi gestire questo utente: è un Amministratore o ha permessi che il tuo ruolo non ha');
  }
}

function assertAssignable(actor: AuthUser, roleId: number): void {
  if (!canHandleRole(actor, roleId)) {
    throw new HttpError(403, 'Non puoi assegnare questo ruolo: è Amministratore o ha permessi che il tuo ruolo non ha', { field: 'roleId' });
  }
}

/** I ruoli decidono i permessi di tutti: li cambia solo l'Amministratore. */
function requireAdmin(req: Request, _res: Response, next: NextFunction): void {
  if (!isAdminRole(req.user!.roleId)) throw new HttpError(403, 'Solo un Amministratore può creare, modificare o eliminare i ruoli');
  next();
}

// Elenco minimo degli utenti attivi a cui assegnare clienti
usersRouter.get('/assignable', requirePermission('clients.all', 'clients.assign', 'users.manage'), (_req, res) => {
  const rows = sqlite.prepare('SELECT id, full_name as fullName, role FROM users WHERE active = 1 ORDER BY full_name').all();
  res.json({ users: rows });
});

// Elenco utenti con riepilogo portafoglio, mandati, codici e collegamento portale
// I dati della scheda (contatti, codice fiscale, IBAN, note…) sono solo per chi gestisce gli utenti
usersRouter.get('/', requirePermission('clients.all', 'clients.assign', 'users.manage'), (req, res) => {
  const users = (sqlite.prepare(`${USER_SQL} ORDER BY u.active DESC, u.full_name`).all() as Row[]).map(decorate);
  const summary = (u: Row) => Object.fromEntries(['id', 'fullName', 'active', 'role', 'clients', 'contracts', 'mandates', 'portalAccounts'].map((k) => [k, u[k]]));
  res.json({ users: can(req.user, 'users.manage') ? users : users.map(summary) });
});

/** I propri dati anagrafici e fiscali: chiunque vede e cambia solo i suoi, mai nome utente, ruolo, stato o note dell'amministratore. */
const OWN_KEYS = Object.keys(PROFILE_COLS).filter((k) => k !== 'notes');
const ownProfile = (id: number) => {
  const r = sqlite.prepare('SELECT * FROM users WHERE id = ?').get(id) as Row;
  const profile: Record<string, unknown> = {};
  for (const k of OWN_KEYS) {
    const raw = r[PROFILE_COLS[k]];
    if (k === 'workMethods') profile[k] = parseWorkMethods(raw);
    else if (k === 'hasVat' || k === 'hasCollaborators') profile[k] = triBool(raw);
    else profile[k] = raw ?? null;
  }
  return { profile, ...profileChecks(profile as AgentProfileData) };
};
usersRouter.get('/me', requireAuth, (req, res) => { res.json(ownProfile(req.user!.id)); });
usersRouter.get('/me/status', requireAuth, (req, res) => { res.json(evaluateAgentStatus(req.user!.id)); });
usersRouter.patch('/me', requireAuth, (req, res) => {
  const id = req.user!.id, body = (req.body || {}) as Row;
  const own = Object.fromEntries(OWN_KEYS.filter((k) => k in body).map((k) => [k, body[k]]));
  updateUser(id, profileChanges(own, sqlite.prepare('SELECT * FROM users WHERE id = ?').get(id) as Row));
  res.json(ownProfile(id));
});

usersRouter.get('/:id', requirePermission('users.manage'), (req, res) => {
  const u = getUser(Number(req.params.id));
  if (!u) throw new HttpError(404, 'Utente non trovato');
  res.json({ user: u });
});

usersRouter.post('/', requirePermission('users.manage'), (req, res) => {
  const b = (req.body || {}) as Row;
  const username = usernameRule.safeParse(b.username);
  if (!username.success) fieldError('username', username.error.issues[0]?.message || 'Nome utente non valido');
  const password = String(b.password || '');
  if (password.length < 8) fieldError('password', 'Password provvisoria di almeno 8 caratteri');
  const profile = profileFrom(b, fieldError);
  const fullName = displayName(profile.nome, profile.cognome, profile.ragioneSociale, b.fullName);
  if (fullName.length < 2) fieldError('nome', 'Scrivi nome e cognome (o la ragione sociale)');
  if (loginTaken(username.data)) throw new HttpError(409, 'Nome utente già in uso', { field: 'username' });
  if (typeof profile.email === 'string' && loginTaken(profile.email)) throw new HttpError(409, 'Esiste già un utente con questa email', { field: 'email' });
  const roleId = resolveRole(b) ?? roleIdBySlug('agent')!;
  assertAssignable(req.user!, roleId);
  const profileOfRole = baseProfileOfRole(roleId);
  if (b.profileUnlocked !== undefined && !isAdminRole(req.user!.roleId)) {
    throw new HttpError(403, 'Solo un Amministratore può sbloccare o bloccare la deroga profilo incompleto', { field: 'profileUnlocked' });
  }
  const profileUnlocked = b.profileUnlocked !== undefined ? (b.profileUnlocked ? 1 : 0) : 0;
  const cols = Object.keys(profile).map((k) => PROFILE_COLS[k]);
  const info = sqlite
    .prepare(
      `INSERT INTO users (username, password_hash, must_change_password, full_name, role, role_id, own_clients, profile_unlocked, active, created_at${cols.map((c) => ', ' + c).join('')})
       VALUES (?, ?, 1, ?, ?, ?, ?, ?, 1, ?${cols.map(() => ', ?').join('')})`
    )
    .run(username.data, hashPassword(password), fullName, profileOfRole, roleId, Number(typeof b.ownClients === 'boolean' ? b.ownClients : profileOfRole === 'agent'), profileUnlocked, new Date().toISOString(), ...Object.values(profile));
  res.status(201).json({ user: getUser(Number(info.lastInsertRowid)) });
});

usersRouter.patch('/:id', requirePermission('users.manage'), (req, res) => {
  const id = parseInt(String(req.params.id), 10);
  if (isNaN(id)) throw new HttpError(400, 'ID non valido');
  const b = (req.body || {}) as Row;
  const target = sqlite.prepare('SELECT * FROM users WHERE id = ?').get(id) as Row | undefined;
  if (!target) throw new HttpError(404, 'Utente non trovato');
  assertManageable(req.user!, target.role_id);
  // Con la password di un altro si entra al suo posto e si vedono i suoi clienti
  // La propria si cambia da Cambia password, che chiede quella attuale: su un PC lasciato aperto chiunque potrebbe sostituirla
  if (b.newPassword !== undefined && id === req.user!.id) {
    throw new HttpError(400, 'La tua password si cambia da Cambia password, dove si scrive anche quella attuale', { field: 'newPassword' });
  }
  if (b.newPassword !== undefined && !canAccessAll(req.user!)) {
    throw new HttpError(403, 'Per dare una nuova password a un altro utente serve il permesso di vedere tutti i clienti', { field: 'newPassword' });
  }

  const set: Record<string, unknown> = {};
  if (b.username !== undefined) {
    const u = usernameRule.safeParse(b.username);
    if (!u.success) fieldError('username', u.error.issues[0]?.message || 'Nome utente non valido');
    if (loginTaken(u.data, id)) throw new HttpError(409, 'Nome utente già in uso', { field: 'username' });
    set.username = u.data;
  }
  Object.assign(set, profileChanges(b, target));

  const newRole = resolveRole(b);
  if (newRole !== undefined) assertAssignable(req.user!, newRole);
  const active = typeof b.active === 'boolean' ? b.active : undefined;
  const me = req.user!.id;
  const wasAdmin = isAdminRole(Number(target.role_id)) && Boolean(target.active);
  const losesAdmin = wasAdmin && (active === false || (newRole !== undefined && !isAdminRole(newRole)));
  if (id === me && (active === false || losesAdmin)) throw new HttpError(400, 'Non puoi disattivare il tuo account o togliergli il ruolo Amministratore');
  if (losesAdmin && activeAdminsExcept(id) === 0) throw new HttpError(400, 'Deve restare almeno un amministratore attivo');
  if (newRole !== undefined) { set.role_id = newRole; set.role = baseProfileOfRole(newRole); }
  // Resta com'è cambiando ruolo: un agente che diventa Amministratore continua a seguire i suoi clienti
  if (b.profileUnlocked !== undefined) {
    if (!isAdminRole(req.user!.roleId)) {
      throw new HttpError(403, 'Solo un Amministratore può sbloccare o bloccare la deroga profilo incompleto', { field: 'profileUnlocked' });
    }
    set.profile_unlocked = b.profileUnlocked ? 1 : 0;
  }
  if (typeof b.ownClients === 'boolean') set.own_clients = b.ownClients ? 1 : 0;
  else if (set.role === 'agent' && target.role !== 'agent') set.own_clients = 1;
  if (active !== undefined) set.active = active ? 1 : 0;
  if (b.newPassword !== undefined) {
    const p = String(b.newPassword || '');
    if (p.length < 8) fieldError('newPassword', 'Password provvisoria di almeno 8 caratteri');
    // Password provvisoria: l'utente dovrà cambiarla al prossimo accesso
    set.password_hash = hashPassword(p);
    set.must_change_password = 1;
  }
  updateUser(id, set);
  // Nuova password, disattivazione o cambio ruolo: le sessioni aperte vengono chiuse (nuovo accesso con i nuovi permessi)
  if (b.newPassword !== undefined || active === false || (newRole !== undefined && newRole !== Number(target.role_id))) {
    sqlite.prepare('DELETE FROM sessions WHERE user_id = ?').run(id);
  }
  // Avviso: un utente disattivato con clienti assegnati lascia un portafoglio "orfano" da trasferire
  const orphanClients = active === false ? portfolioSize(id) : 0;
  res.json({ user: getUser(id), orphanClients });
});

/** Elimina un utente senza clienti: mandati, accessi ai portali e preferenze se ne vanno con lui. */
usersRouter.delete('/:id', requirePermission('users.manage'), (req, res) => {
  const id = Number(req.params.id);
  const target = sqlite.prepare('SELECT id, role_id FROM users WHERE id = ?').get(id) as { id: number; role_id: number } | undefined;
  if (!target) throw new HttpError(404, 'Utente non trovato');
  assertManageable(req.user!, target.role_id);
  if (id === req.user!.id) throw new HttpError(400, 'Non puoi eliminare il tuo account');
  if (isAdminRole(Number(target.role_id)) && activeAdminsExcept(id) === 0) throw new HttpError(400, 'Deve restare almeno un amministratore attivo');
  const used = sqlite.prepare(`SELECT (SELECT COUNT(*) FROM clients WHERE assigned_agent_id = ?) as clients,
    (SELECT COUNT(*) FROM contracts WHERE assigned_agent_id = ? OR mandate_id IN (SELECT id FROM agent_mandates WHERE user_id = ?)) as contracts`).get(id, id, id) as { clients: number; contracts: number };
  if (used.clients > 0) {
    // Come il collegamento nella pagina Utenti: a Passaggio clienti si manda solo chi lì può spostare i clienti di un altro
    throw new HttpError(409, can(req.user, 'clients.assign') && canAccessAll(req.user!)
      ? `L'utente ha ${used.clients} clienti: passali a un altro utente in Passaggio clienti, poi eliminalo`
      : `L'utente ha ${used.clients} clienti: chiedi a chi può riassegnarli di passarli a un altro utente, poi eliminalo`);
  }
  if (used.contracts > 0) throw new HttpError(409, `L'utente ha ${used.contracts} pratiche legate ai suoi mandati: passa clienti e mandati a un altro utente, poi eliminalo`);
  // Il database li toglierebbe insieme all'utente: sono dati contabili, si perdono solo se qualcuno li elimina uno a uno
  const books = sqlite.prepare(`SELECT (SELECT COUNT(*) FROM earnings_entries WHERE user_id = ?) as earnings,
    (SELECT COUNT(*) FROM commission_statements WHERE user_id = ? OR mandate_id IN (SELECT id FROM agent_mandates WHERE user_id = ?)) as statements`).get(id, id, id) as { earnings: number; statements: number };
  if (books.earnings + books.statements > 0) {
    throw new HttpError(409, `L'utente ha dati contabili registrati (compensi: ${books.earnings}, estratti conto trimestrali: ${books.statements}), che andrebbero persi: disattivalo invece di eliminarlo`);
  }
  const files = (sqlite.prepare('SELECT id FROM agent_mandates WHERE user_id = ?').all(id) as Array<{ id: number }>).flatMap((m) => recordFilesOf('mandate', m.id));
  sqlite.prepare('DELETE FROM users WHERE id = ?').run(id);
  setAsideFiles(files);
  res.json({ ok: true });
});

// Trasferisce l'intero portafoglio (clienti, pratiche; a richiesta anche mandati e portale) da un utente a un altro.
// Chi non vede tutti i clienti può cedere solo il proprio
usersRouter.post('/:id/transfer-portfolio', requirePermission('clients.assign'), (req, res) => {
  const toId = parseInt(String(req.params.id), 10);
  const fromId = Number(req.body?.fromUserId);
  if (isNaN(toId) || !fromId || fromId === toId) throw new HttpError(400, 'Seleziona un utente di origine diverso dal destinatario');
  if (!canAccessAll(req.user!) && fromId !== req.user!.id) {
    throw new HttpError(403, 'Puoi trasferire solo il tuo portafoglio: per quello di altri serve il permesso di vedere tutti i clienti');
  }
  const from = sqlite.prepare('SELECT id FROM users WHERE id = ?').get(fromId);
  if (!from) throw new HttpError(404, 'Utente di origine inesistente');
  activeAssignee(toId);
  const r = transferPortfolio(fromId, toId, req.user!.id, { includeMandates: req.body?.includeMandates === true });
  res.json({ ok: true, ...r });
});

// ---------- Ruoli e permessi ----------

// `assignable` e `canEdit` dicono all'interfaccia cosa offrire a chi chiede
rolesRouter.get('/', requirePermission('users.manage'), (req, res) => {
  const roles = listRoles().map((r) => ({ ...r, assignable: canHandleRole(req.user!, r.id) }));
  res.json({ roles, permissions: PERMISSIONS, canEdit: isAdminRole(req.user!.roleId) });
});

function roleBody(b: Row, current?: { name: string }) {
  const name = String(b.name ?? current?.name ?? '').trim();
  if (name.length < 2 || name.length > 60) fieldError('name', 'Nome del ruolo: da 2 a 60 caratteri');
  const description = b.description === undefined ? undefined : String(b.description || '').trim() || null;
  let permissions: string[] | undefined;
  if (b.permissions !== undefined) {
    if (!Array.isArray(b.permissions)) fieldError('permissions', 'Permessi non validi');
    permissions = [...new Set((b.permissions as unknown[]).filter(isPermission))];
  }
  return { name, description, permissions };
}

function nameTaken(name: string, exceptId?: number): boolean {
  const r = sqlite.prepare('SELECT id FROM roles WHERE LOWER(name) = LOWER(?)').get(name) as { id: number } | undefined;
  return Boolean(r && Number(r.id) !== exceptId);
}

function writePermissions(roleId: number, permissions: string[]) {
  sqlite.prepare('DELETE FROM role_permissions WHERE role_id = ?').run(roleId);
  const ins = sqlite.prepare('INSERT INTO role_permissions (role_id, permission) VALUES (?, ?)');
  for (const p of permissions) ins.run(roleId, p);
}

rolesRouter.post('/', requireAdmin, (req, res) => {
  const f = roleBody(req.body || {});
  if (nameTaken(f.name)) throw new HttpError(409, 'Esiste già un ruolo con questo nome', { field: 'name' });
  const now = new Date().toISOString();
  const slug = `ruolo-${Date.now().toString(36)}`;
  // Ruolo e permessi insieme, o nessuno dei due
  const id = inTransaction(() => {
    const info = sqlite.prepare('INSERT INTO roles (slug, name, description, is_system, created_at, updated_at) VALUES (?, ?, ?, 0, ?, ?)').run(slug, f.name, f.description ?? null, now, now);
    writePermissions(Number(info.lastInsertRowid), f.permissions || []);
    return Number(info.lastInsertRowid);
  });
  res.status(201).json({ role: listRoles().find((r) => r.id === id) });
});

rolesRouter.put('/:id', requireAdmin, (req, res) => {
  const id = Number(req.params.id);
  const role = sqlite.prepare('SELECT id, slug, name, is_system FROM roles WHERE id = ?').get(id) as { id: number; slug: string; name: string; is_system: number } | undefined;
  if (!role) throw new HttpError(404, 'Ruolo non trovato');
  const f = roleBody(req.body || {}, role);
  if (nameTaken(f.name, id)) throw new HttpError(409, 'Esiste già un ruolo con questo nome', { field: 'name' });
  const isAdmin = role.slug === 'admin' && role.is_system;
  if (isAdmin && f.permissions && f.permissions.length !== ALL_PERMISSIONS.length) {
    throw new HttpError(400, "L'Amministratore ha sempre tutti i permessi: per limitarli crea un altro ruolo");
  }
  inTransaction(() => {
    sqlite.prepare('UPDATE roles SET name = ?, description = COALESCE(?, description), updated_at = ? WHERE id = ?').run(f.name, f.description ?? null, new Date().toISOString(), id);
    if (f.permissions && !isAdmin) {
      writePermissions(id, f.permissions);
      syncBaseProfiles(id);
    }
  });
  res.json({ role: listRoles().find((r) => r.id === id) });
});

rolesRouter.delete('/:id', requireAdmin, (req, res) => {
  const id = Number(req.params.id);
  const role = sqlite.prepare('SELECT id, is_system FROM roles WHERE id = ?').get(id) as { id: number; is_system: number } | undefined;
  if (!role) throw new HttpError(404, 'Ruolo non trovato');
  if (role.is_system) throw new HttpError(400, 'I ruoli di sistema non si eliminano');
  const n = Number((sqlite.prepare('SELECT COUNT(*) as n FROM users WHERE role_id = ?').get(id) as { n: number }).n);
  if (n > 0) throw new HttpError(409, `Il ruolo è assegnato a ${n} utenti: assegna loro un altro ruolo prima di eliminarlo`);
  sqlite.prepare('DELETE FROM roles WHERE id = ?').run(id);
  res.json({ ok: true });
});
