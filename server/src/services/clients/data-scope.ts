/**
 * Selettore di portali e mandati: unico punto che traduce la scelta in SQL. Ogni pratica e ogni riga di portale ha una
 * sola provenienza, così la somma delle voci è sempre uguale a "Tutti". Si aggiunge ai permessi dell'agente, non li sostituisce.
 *   a:<id> agenzia (con il suo portale) · diretti tutti i mandati diretti · p:<id> portale senza agenzia · none senza mandato
 * Le prime due sono le affiliazioni (services/suppliers/affiliations.ts), con le stesse chiavi.
 * La scelta arriva nell'intestazione X-Wattly-Scope; i clienti non si filtrano, perché possono avere pratiche con più mandati.
 */
import type { Request } from 'express';
import { sqlite } from '../../db/connection.js';
import { can, canAccessAll, HttpError, type AuthUser } from '../../middleware/auth.js';
import { visiblePortal } from '../modules/module-scope.js';
import { DIRECT, DIRECT_NAME } from '../suppliers/affiliations.js';

/** Provenienza scelta, o null per tutte. Il formato è verificato: si può scrivere nell'SQL. */
export type Scope = string | null;
const SCOPE_RE = new RegExp(`^(?:none|${DIRECT}|[ap]:[1-9]\\d{0,9})$`);
/** Prima ogni mandato diretto era una voce a sé: la mandano ancora le pagine rimaste aperte. */
const OLD_DIRECT_RE = /^d:[1-9]\d{0,9}$/;

export function parseScope(value: string | undefined): Scope {
  const v = (value || '').trim();
  if (!v || v === 'all') return null;
  if (OLD_DIRECT_RE.test(v)) return DIRECT;
  if (!SCOPE_RE.test(v)) throw new HttpError(400, 'Selezione di portale o mandato non valida');
  return v;
}
export const scopeOf = (req: Request): Scope => parseScope(req.get('X-Wattly-Scope'));

/**
 * Di chi sono i dati da elencare e sommare. Chi ha il permesso su tutti i clienti sceglie in alto un agente (se stesso, entrando): la pagina ne manda
 * l'id in X-Wattly-Agent e qui l'utente diventa quell'agente, che vede solo il suo. Senza intestazione, o con «all», tutti. Serve solo a elenchi,
 * totali, ricerca ed esportazioni: permessi, singole schede e firma nel registro restano di `req.user`.
 */
export function viewerOf(req: Request): AuthUser {
  const user = req.user!;
  const chosen = (req.get('X-Wattly-Agent') || '').trim();
  if (!chosen || chosen === 'all' || !canAccessAll(user)) return user;
  if (!/^[1-9]\d{0,9}$/.test(chosen)) throw new HttpError(400, 'Selezione dell\'agente non valida');
  return { ...user, id: Number(chosen), permissions: user.permissions.filter((p) => p !== 'clients.all' && p !== 'mandates.manage') };
}
/** Di chi sono i mandati e i piani da elencare; null = di tutti. Quelli di un collega li vede solo chi gestisce i mandati. */
export function mandateOwner(req: Request): number | null {
  if (!can(req.user, 'mandates.manage')) return req.user!.id;
  const viewer = viewerOf(req);
  return can(viewer, 'mandates.manage') ? null : viewer.id;
}

const mandateKey = (id: string) => `(SELECT CASE WHEN sm.agency_id IS NOT NULL THEN 'a:' || sm.agency_id WHEN sm.supplier_id IS NOT NULL THEN '${DIRECT}' END FROM agent_mandates sm WHERE sm.id = ${id})`;
/** Agenzia di un portale. Se più agenzie lo usano, la prima attiva: la stessa regola di ensurePortalMandate. */
const portalAgency = (id: string) => `(SELECT sa.id FROM agencies sa WHERE sa.portal_id = ${id} ORDER BY sa.active DESC, sa.id LIMIT 1)`;
const portalKey = (id: string) => `COALESCE('a:' || ${portalAgency(id)}, 'p:' || ${id})`;

/** Provenienza di una pratica (`t` = nome o alias della tabella contracts): il suo mandato. */
export const contractOrigin = (t: string) => `COALESCE(${mandateKey(`${t}.mandate_id`)}, 'none')`;
/** Provenienza di una riga di portale (`t` = portal_contracts): il mandato della pratica collegata, altrimenti l'agenzia del portale. */
export const portalRowOrigin = (t: string) => `COALESCE(${mandateKey(`(SELECT sc.mandate_id FROM contracts sc WHERE sc.id = ${t}.contract_id)`)}, ${portalKey(`${t}.portal_id`)})`;
/** Id dell'agenzia di una riga di portale: come `portalRowOrigin`, ma con una pratica di un mandato diretto vale quella del portale, da cui viene lo stato. */
export const portalRowAgency = (t: string) =>
  `COALESCE((SELECT sm.agency_id FROM contracts sc JOIN agent_mandates sm ON sm.id = sc.mandate_id WHERE sc.id = ${t}.contract_id), ${portalAgency(`${t}.portal_id`)})`;
/** Mandato di un agente verso un'agenzia: quello attivo, se ne ha uno. */
const mandateWith = (userId: string, agencyId: string) => `(SELECT sm.id FROM agent_mandates sm WHERE sm.user_id = ${userId} AND sm.agency_id = ${agencyId} ORDER BY sm.status = 'ATTIVO' DESC, sm.id LIMIT 1)`;
/**
 * Mandato di una riga di portale, sempre dell'agente della riga: quello della pratica collegata o, se è di un collega o manca, il suo verso l'agenzia da
 * cui viene la riga. NULL se non ce l'ha. Sta sempre dentro `portalRowOrigin`: chi raggruppa per provenienza e poi per mandato non sposta righe.
 */
export const portalRowMandate = (t: string) => `CASE WHEN EXISTS (SELECT 1 FROM contracts sc JOIN agent_mandates sm ON sm.id = sc.mandate_id WHERE sc.id = ${t}.contract_id AND (sm.agency_id IS NOT NULL OR sm.supplier_id IS NOT NULL))
  THEN (SELECT CASE WHEN om.user_id = ${t}.user_id THEN om.id WHEN om.agency_id IS NOT NULL THEN ${mandateWith(`${t}.user_id`, 'om.agency_id')} END FROM contracts oc JOIN agent_mandates om ON om.id = oc.mandate_id WHERE oc.id = ${t}.contract_id)
  ELSE ${mandateWith(`${t}.user_id`, portalAgency(`${t}.portal_id`))} END`;
/** Di ciò che un agente (`t`.user_id) ha scaricato da un portale, cioè i piani: il nome dell'agenzia, o del portale se non ne ha, e il suo mandato verso quella. */
export const portalAgencyName = (t: string) => `COALESCE((SELECT na.name FROM agencies na WHERE na.id = ${portalAgency(`${t}.portal_id`)}), (SELECT np.name FROM portals np WHERE np.id = ${t}.portal_id))`;
export const portalMandate = (t: string) => mandateWith(`${t}.user_id`, portalAgency(`${t}.portal_id`));
/**
 * Portale configurato (`t` = portals): abbinato a un'agenzia e con un account collegato. Basta quello di un agente qualsiasi: le righe di un collega,
 * o passate con il portafoglio, restano in vista anche se chi le ha lette non ha più il suo.
 */
export const portalHasAgency = (t: string) => `EXISTS (SELECT 1 FROM agencies sa WHERE sa.portal_id = ${t}.id)`;
export const portalHasAccount = (t: string) => `EXISTS (SELECT 1 FROM portal_accounts sp WHERE sp.portal_id = ${t}.id)`;
/** Riga di portale in elenco e nei numeri di Oggi, del menu e di Pratiche dal portale: il suo portale si vede ed è configurato. Le provvigioni non la usano. */
export const listedPortalRow = (t: string) =>
  `EXISTS (SELECT 1 FROM portals vp WHERE vp.id = ${t}.portal_id AND ${visiblePortal('vp')} AND ${portalHasAgency('vp')} AND ${portalHasAccount('vp')})`;
/** Provenienza di ciò che si scarica da un portale (documenti, piani); NULL per un documento caricato a mano. */
export const documentOrigin = (t: string) => `CASE WHEN ${t}.portal_id IS NOT NULL THEN ${portalKey(`${t}.portal_id`)} END`;

const only = (scope: Scope, expr: string) => (scope ? ` AND ${expr} = '${scope}'` : '');
export const contractFilter = (scope: Scope, t = 'c') => only(scope, contractOrigin(t));
export const portalRowFilter = (scope: Scope, t = 'pc') => only(scope, portalRowOrigin(t));

/** Cliente e pratica di una riga di portale, solo se l'utente vede quel cliente: dopo un cambio di agente, o una risposta data prima, possono essere di un altro. */
export const visibleClient = (user: AuthUser, t = 'pc') =>
  (canAccessAll(user) ? `${t}.client_id` : `(SELECT vc.id FROM clients vc WHERE vc.id = ${t}.client_id AND vc.assigned_agent_id = ${Number(user.id)})`);
export const visibleContract = (user: AuthUser, t = 'pc') =>
  (canAccessAll(user) ? `${t}.contract_id` : `(SELECT vk.id FROM contracts vk JOIN clients vc ON vc.id = vk.client_id WHERE vk.id = ${t}.contract_id AND vc.assigned_agent_id = ${Number(user.id)})`);

/** CTE e modulistica: i documenti del portale scelto e quelli caricati a mano dei fornitori di quella scelta. I mandati diretti sono quelli che l'utente vede: per un agente, i suoi. */
export function documentFilter(scope: Scope, user: AuthUser, t = 'modulistica_items'): string {
  if (!scope) return '';
  const ofAgencies = 'SELECT LOWER(ss.slug) FROM agency_suppliers sx JOIN suppliers ss ON ss.id = sx.supplier_id';
  const direct = `SELECT LOWER(ss.slug) FROM agent_mandates sm JOIN suppliers ss ON ss.id = sm.supplier_id WHERE sm.agency_id IS NULL${canAccessAll(user) || can(user, 'mandates.manage') ? '' : ` AND sm.user_id = ${Number(user.id)}`}`;
  const [kind, id] = scope.split(':');
  const slug = `LOWER(COALESCE(${t}.supplier_slug, ''))`;
  const manual = kind === 'a' ? `${slug} IN (${ofAgencies} WHERE sx.agency_id = ${id})`
    : kind === DIRECT ? `${slug} IN (${direct})`
      : kind === 'none' ? `${slug} NOT IN (${ofAgencies}) AND ${slug} NOT IN (${direct})`
        : '0';
  return ` AND (${documentOrigin(t)} = '${scope}' OR (${t}.portal_id IS NULL AND ${manual}))`;
}

/** `letto` = righe lette da un portale senza agenzia quando il suo modulo è spento: contano come prima, ma senza il nome del portale. */
export interface ScopeChoice { key: string; kind: 'agenzia' | 'diretto' | 'portale' | 'letto' | 'nessuno'; name: string; portal: string | null }

/** Voci del selettore: le provenienze dei dati che l'utente può vedere e dei suoi mandati attivi. */
export function scopeChoices(user: AuthUser): ScopeChoice[] {
  const all = canAccessAll(user);
  const mine = (column: string) => (all ? '' : ` AND ${column} = ${Number(user.id)}`);
  return choicesOf(sqlite.prepare(`
    SELECT ${contractOrigin('c')} AS k FROM contracts c WHERE 1=1${mine('c.assigned_agent_id')}
    UNION SELECT ${portalRowOrigin('pc')} FROM portal_contracts pc WHERE 1=1${mine('pc.user_id')}
    UNION SELECT ${mandateKey('m.id')} FROM agent_mandates m WHERE m.status = 'ATTIVO'${mine('m.user_id')}
  `).all() as Array<{ k: string | null }>);
}

/** Affiliazioni e altre provenienze della pagina Agenzie: le voci del selettore, i mandati sospesi e, per chi segue tutti, anche le agenzie attive ancora senza pratiche né mandati. */
export function affiliationChoices(user: AuthUser): ScopeChoice[] {
  const all = canAccessAll(user) || can(user, 'mandates.manage');
  const others = sqlite.prepare(`SELECT ${mandateKey('m.id')} AS k FROM agent_mandates m WHERE m.status <> 'CESSATO'${all ? " UNION SELECT 'a:' || id FROM agencies WHERE active = 1" : ` AND m.user_id = ${Number(user.id)}`}`).all() as Array<{ k: string | null }>;
  return choicesOf([...scopeChoices(user).map((c) => ({ k: c.key })), ...others]);
}

function choicesOf(rows: Array<{ k: string | null }>): ScopeChoice[] {
  const keys = [...new Set(rows.map((r) => r.k).filter((k): k is string => Boolean(k)))];
  const agency = sqlite.prepare(`SELECT a.name, p.name AS portal FROM agencies a LEFT JOIN portals p ON p.id = a.portal_id AND ${visiblePortal('p')} WHERE a.id = ?`);
  const portal = sqlite.prepare(`SELECT name, NULL AS portal FROM portals p WHERE id = ? AND ${visiblePortal('p')}`);
  const kinds = { a: ['agenzia', agency], p: ['portale', portal] } as const;
  const order = ['agenzia', 'diretto', 'portale', 'letto', 'nessuno'];
  return keys.map((key): ScopeChoice => {
    if (key === 'none') return { key, kind: 'nessuno', name: '', portal: null };
    if (key === DIRECT) return { key, kind: 'diretto', name: DIRECT_NAME, portal: null };
    const [k, id] = key.split(':') as ['a' | 'p', string];
    const [kind, query] = kinds[k];
    const r = query.get(Number(id)) as { name: string; portal: string | null } | undefined;
    if (!r && k === 'p') return { key, kind: 'letto', name: '', portal: null };
    return { key, kind, name: r?.name || `#${id}`, portal: r?.portal ?? null };
  }).sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind) || a.name.localeCompare(b.name, 'it'));
}
