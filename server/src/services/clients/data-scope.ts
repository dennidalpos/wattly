/**
 * Selettore di portali e mandati: unico punto che traduce la scelta in SQL. Ogni pratica e ogni riga di portale ha una
 * sola provenienza, così la somma delle voci è sempre uguale a "Tutti". Si aggiunge ai permessi dell'agente, non li sostituisce.
 *   a:<id> agenzia (con il suo portale) · d:<id> mandato diretto con un fornitore · p:<id> portale senza agenzia · none senza mandato
 * La scelta arriva nell'intestazione X-Wattly-Scope; i clienti non si filtrano, perché possono avere pratiche con più mandati.
 */
import type { Request } from 'express';
import { sqlite } from '../../db/connection.js';
import { canAccessAll, HttpError, type AuthUser } from '../../middleware/auth.js';

/** Provenienza scelta, o null per tutte. Il formato è verificato: si può scrivere nell'SQL. */
export type Scope = string | null;
const SCOPE_RE = /^(?:none|[adp]:[1-9]\d{0,9})$/;

export function parseScope(value: string | undefined): Scope {
  const v = (value || '').trim();
  if (!v || v === 'all') return null;
  if (!SCOPE_RE.test(v)) throw new HttpError(400, 'Selezione di portale o mandato non valida');
  return v;
}
export const scopeOf = (req: Request): Scope => parseScope(req.get('X-Wattly-Scope'));

const mandateKey = (id: string) => `(SELECT CASE WHEN sm.agency_id IS NOT NULL THEN 'a:' || sm.agency_id WHEN sm.supplier_id IS NOT NULL THEN 'd:' || sm.supplier_id END FROM agent_mandates sm WHERE sm.id = ${id})`;
const portalKey = (id: string) => `COALESCE((SELECT 'a:' || MIN(sa.id) FROM agencies sa WHERE sa.portal_id = ${id}), 'p:' || ${id})`;

/** Provenienza di una pratica (`t` = nome o alias della tabella contracts): il suo mandato. */
export const contractOrigin = (t: string) => `COALESCE(${mandateKey(`${t}.mandate_id`)}, 'none')`;
/** Provenienza di una riga di portale (`t` = portal_contracts): il mandato della pratica collegata, altrimenti l'agenzia del portale. */
export const portalRowOrigin = (t: string) => `COALESCE(${mandateKey(`(SELECT sc.mandate_id FROM contracts sc WHERE sc.id = ${t}.contract_id)`)}, ${portalKey(`${t}.portal_id`)})`;
/** Provenienza di un documento scaricato da un portale; NULL se caricato a mano. */
export const documentOrigin = (t: string) => `CASE WHEN ${t}.portal_id IS NOT NULL THEN ${portalKey(`${t}.portal_id`)} END`;

const only = (scope: Scope, expr: string) => (scope ? ` AND ${expr} = '${scope}'` : '');
export const contractFilter = (scope: Scope, t = 'c') => only(scope, contractOrigin(t));
export const portalRowFilter = (scope: Scope, t = 'pc') => only(scope, portalRowOrigin(t));

/** CTE e modulistica: i documenti del portale scelto e quelli caricati a mano dei fornitori di quella scelta. */
export function documentFilter(scope: Scope, t = 'modulistica_items'): string {
  if (!scope) return '';
  const slugs = {
    a: `SELECT LOWER(ss.slug) FROM agency_suppliers sx JOIN suppliers ss ON ss.id = sx.supplier_id`,
    d: `SELECT LOWER(ss.slug) FROM suppliers ss`
  };
  const [kind, id] = scope.split(':');
  const slug = `LOWER(COALESCE(${t}.supplier_slug, ''))`;
  const manual = kind === 'a' ? `${slug} IN (${slugs.a} WHERE sx.agency_id = ${id})`
    : kind === 'd' ? `${slug} IN (${slugs.d} WHERE ss.id = ${id})`
      : kind === 'none' ? `${slug} NOT IN (${slugs.a}) AND ${slug} NOT IN (${slugs.d} JOIN agent_mandates sm ON sm.supplier_id = ss.id WHERE sm.agency_id IS NULL)`
        : '0';
  return ` AND (${documentOrigin(t)} = '${scope}' OR (${t}.portal_id IS NULL AND ${manual}))`;
}

export interface ScopeChoice { key: string; kind: 'agenzia' | 'diretto' | 'portale' | 'nessuno'; name: string; portal: string | null }

/** Voci del selettore: le provenienze dei dati che l'utente può vedere e dei suoi mandati attivi. */
export function scopeChoices(user: AuthUser): ScopeChoice[] {
  const all = canAccessAll(user);
  const mine = (column: string) => (all ? '' : ` AND ${column} = ${Number(user.id)}`);
  const keys = (sqlite.prepare(`
    SELECT ${contractOrigin('c')} AS k FROM contracts c WHERE 1=1${mine('c.assigned_agent_id')}
    UNION SELECT ${portalRowOrigin('pc')} FROM portal_contracts pc WHERE 1=1${mine('pc.user_id')}
    UNION SELECT ${mandateKey('m.id')} FROM agent_mandates m WHERE m.status = 'ATTIVO'${mine('m.user_id')}
  `).all() as Array<{ k: string | null }>).map((r) => r.k).filter((k): k is string => Boolean(k));
  const agency = sqlite.prepare('SELECT a.name, p.name AS portal FROM agencies a LEFT JOIN portals p ON p.id = a.portal_id WHERE a.id = ?');
  const supplier = sqlite.prepare('SELECT name, NULL AS portal FROM suppliers WHERE id = ?');
  const portal = sqlite.prepare('SELECT name, NULL AS portal FROM portals WHERE id = ?');
  const kinds = { a: ['agenzia', agency], d: ['diretto', supplier], p: ['portale', portal] } as const;
  const order = ['agenzia', 'diretto', 'portale', 'nessuno'];
  return keys.map((key): ScopeChoice => {
    if (key === 'none') return { key, kind: 'nessuno', name: '', portal: null };
    const [k, id] = key.split(':') as ['a' | 'd' | 'p', string];
    const [kind, query] = kinds[k];
    const r = query.get(Number(id)) as { name: string; portal: string | null } | undefined;
    return { key, kind, name: r?.name || `#${id}`, portal: r?.portal ?? null };
  }).sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind) || a.name.localeCompare(b.name, 'it'));
}
