/** Primi passi: raccoglie i dati per le regole di shared/src/first-steps.ts. */
import { adminSteps, agentSteps, stepsCompleted, type FirstStep } from '../../../../shared/src/first-steps.js';
import { sqlite } from '../../db/connection.js';
import { can, type AuthUser } from '../../middleware/auth.js';
import { supplyAddressParts } from '../clients/address.js';
import { visiblePortal, visibleSupplier } from '../modules/module-scope.js';
import { agencySupplierList, listMandates } from '../suppliers/mandates.js';
import { evaluateAgentStatus } from './agent-rules.js';
import { isAdminRole } from './permissions.js';
import { getSettings } from './settings.js';
import { localDay } from '../../../../shared/src/local-day.js';

type Row = Record<string, any>;
const camel = (row: Row): Row => Object.fromEntries(Object.entries(row).map(([k, v]) => [k.replace(/_([a-z0-9])/g, (_, x: string) => x.toUpperCase()), v]));
const rows = (sql: string, ...args: number[]) => (sqlite.prepare(sql).all(...args) as Row[]).map(camel);
const count = (sql: string) => Number((sqlite.prepare(sql).get() as { n: number }).n);

/** Chi segue clienti propri, qualunque ruolo abbia: lo dice la sua scheda, o un mandato a suo nome. */
const followsClients = (u: string) => `(${u}.own_clients = 1 OR EXISTS (SELECT 1 FROM agent_mandates am WHERE am.user_id = ${u}.id))`;

/** Basta una riga valida: si guardano le più recenti, così Oggi resta veloce anche con molti clienti. */
const RECENT = 'ORDER BY 1 DESC LIMIT 200';

function stepsOfAgent(userId: number, needsMandate: boolean, allClients: boolean): FirstStep[] {
  // Numero intero già verificato: si può scrivere nell'SQL
  const mine = allClients ? '' : ` AND cl.assigned_agent_id = ${Number(userId)}`;
  const supplies = rows(`SELECT sp.*, cl.residenza_via, cl.residenza_civ, cl.residenza_cap, cl.residenza_comune, cl.residenza_prov
    FROM supply_points sp JOIN clients cl ON cl.id = sp.client_id WHERE 1=1${mine} ${RECENT}`);
  const status = evaluateAgentStatus(userId);
  return agentSteps({
    blockedBy: status.blockedForNewWork ? status.blocking.map((m) => m.field) : [],
    // Senza le note, che sono dell'amministratore
    profile: rows('SELECT nome, cognome, ragione_sociale, codice_fiscale, vat_number, cellulare, email FROM users WHERE id = ?', userId)[0] ?? {},
    needsMandate,
    mandates: listMandates({ userId }).map((m) => ({
      status: m.status, startDate: m.startDate, endDate: m.endDate,
      suppliers: m.kind === 'DIRETTO' ? Number(Boolean(m.supplierId)) : agencySupplierList(Number(m.agencyId)).length, codes: m.codes.length
    })),
    clients: rows(`SELECT cl.* FROM clients cl WHERE 1=1${mine} ${RECENT}`),
    supplies: supplies.map((s) => {
      const main = { via: s.residenzaVia, civico: s.residenzaCiv, cap: s.residenzaCap, comune: s.residenzaComune, provincia: s.residenzaProv };
      return { supply: s, client: s, followsMain: supplyAddressParts({ sameAsMain: s.indirizzoUgualePrincipale, via: s.via, civico: s.civico, cap: s.cap, comune: s.comune, provincia: s.provincia }, main) === main };
    }),
    contracts: rows(`SELECT c.id, c.client_id, c.mandate_id, c.supply_point_id, c.commodity FROM contracts c JOIN clients cl ON cl.id = c.client_id
      WHERE c.operation_type <> 'STORICO_BOLLETTA'${mine} ${RECENT}`)
  }, localDay());
}

/** Completamento salvato: la preparazione vale per tutta l'installazione, la prima pratica per ogni utente. */
const SETUP_DONE = '_primiPassiCompletati';
const USER_DONE = 'primiPassi.completati';
/** «Nascondi» in Oggi, scritto dalla pagina con le preferenze dell'utente. */
const USER_HIDDEN = 'primiPassi.nascosti';

const userFlag = (userId: number, key: string) =>
  (sqlite.prepare('SELECT value_json AS v FROM user_preferences WHERE user_id = ? AND pref_key = ?').get(userId, key) as { v: string } | undefined)?.v === 'true';

function setupCompleted(steps: FirstStep[], hasBase: boolean): boolean {
  const saved = Boolean(sqlite.prepare('SELECT 1 FROM app_settings WHERE key = ?').get(SETUP_DONE));
  const now = stepsCompleted(saved, steps, hasBase);
  if (now && !saved) sqlite.prepare('INSERT OR IGNORE INTO app_settings (key, value, updated_at) VALUES (?, ?, ?)').run(SETUP_DONE, 'true', new Date().toISOString());
  if (!now && saved) {
    sqlite.prepare('DELETE FROM app_settings WHERE key = ?').run(SETUP_DONE);
    // Gestionale svuotato: la guida torna a tutti, anche a chi l'aveva nascosta
    sqlite.prepare('DELETE FROM user_preferences WHERE pref_key = ?').run(USER_HIDDEN);
  }
  return now;
}

function userCompleted(userId: number, steps: FirstStep[], hasBase: boolean): boolean {
  const saved = userFlag(userId, USER_DONE);
  const now = stepsCompleted(saved, steps, hasBase);
  if (now && !saved) {
    sqlite.prepare(`INSERT INTO user_preferences (user_id, pref_key, value_json, updated_at) VALUES (?, ?, 'true', ?)
      ON CONFLICT(user_id, pref_key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at`).run(userId, USER_DONE, new Date().toISOString());
  }
  if (!now && saved) sqlite.prepare('DELETE FROM user_preferences WHERE user_id = ? AND pref_key IN (?, ?)').run(userId, USER_DONE, USER_HIDDEN);
  return now;
}

interface AgentProgress { id: number; name: string; username: string | null; passwordChanged: boolean; steps: FirstStep[] }
export interface FirstSteps {
  /** Passi dell'amministratore; assente per gli altri. */
  admin?: FirstStep[];
  /** Passi di chi lavora con i clienti; assente per l'amministratore che non segue clienti propri. */
  agent?: FirstStep[];
  /** Già completati una volta: non si ripropongono in Oggi. */
  adminCompleted: boolean;
  agentCompleted: boolean;
  /** L'utente li ha nascosti da Oggi. */
  hidden: boolean;
  worksAlone: boolean;
  agents: AgentProgress[];
}

export function firstSteps(user: AuthUser): FirstSteps {
  const settings = getSettings();
  const isAdmin = can(user, 'settings.manage');
  const portals = count(`SELECT COUNT(*) AS n FROM portals p WHERE p.active = 1 AND ${visiblePortal('p')}`);
  const agents = can(user, 'users.manage')
    ? (rows(`SELECT u.id, u.full_name, u.username, u.must_change_password FROM users u WHERE u.active = 1 AND ${followsClients('u')} ORDER BY u.full_name`) as Array<{ id: number; fullName: string; username: string | null; mustChangePassword: number }>)
    : [];
  const hasMandate = rows('SELECT id FROM agent_mandates WHERE user_id = ? LIMIT 1', user.id).length > 0;
  const ownWork = !isAdmin || settings.worksAlone || rows(`SELECT u.id FROM users u WHERE u.id = ? AND ${followsClients('u')}`, user.id).length > 0;
  const suppliers = count(`SELECT COUNT(*) AS n FROM suppliers s WHERE ${visibleSupplier('s')}`);
  const admin = isAdmin ? adminSteps({
    agencyName: settings.agencyName, backupDir: settings.backupDir, worksAlone: settings.worksAlone, portals, suppliers,
    mandates: count("SELECT (SELECT COUNT(*) FROM agency_suppliers) + (SELECT COUNT(*) FROM agent_mandates WHERE kind = 'DIRETTO' AND supplier_id IS NOT NULL) AS n"),
    modules: count('SELECT COUNT(*) AS n FROM modules WHERE enabled = 1'),
    linkedPortals: count(`SELECT COUNT(DISTINCT a.portal_id) AS n FROM agencies a JOIN portals p ON p.id = a.portal_id AND ${visiblePortal('p')}`),
    agents: count(`SELECT COUNT(*) AS n FROM users u WHERE u.active = 1 AND ${followsClients('u')}`)
  }) : undefined;
  // Il backoffice vede tutti i clienti e di solito non ha mandati propri
  const all = can(user, 'clients.all');
  const agent = ownWork ? stepsOfAgent(user.id, isAdmin || !all, all) : undefined;
  const hasWork = hasMandate || rows(`SELECT id FROM clients${all ? '' : ` WHERE assigned_agent_id = ${Number(user.id)}`} LIMIT 1`).length > 0;
  const adminCompleted = admin ? setupCompleted(admin, suppliers > 0 || settings.agencyName.trim() !== '') : false;
  const agentCompleted = agent ? userCompleted(user.id, agent, hasWork) : false;
  return {
    // La cartella delle copie la sceglie solo l'Amministratore: agli altri quel passo non si propone
    ...(admin ? { admin: isAdminRole(user.roleId) ? admin : admin.filter((s) => s.key !== 'copie' || s.state === 'fatto') } : {}),
    ...(agent ? { agent } : {}),
    adminCompleted, agentCompleted, hidden: userFlag(user.id, USER_HIDDEN),
    worksAlone: settings.worksAlone,
    agents: agents.map((a) => ({ id: a.id, name: a.fullName, username: a.username, passwordChanged: !a.mustChangePassword, steps: stepsOfAgent(a.id, true, false) }))
  };
}
