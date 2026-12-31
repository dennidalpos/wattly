/** Raccoglie le segnalazioni di "Da completare" per i clienti che l'utente può vedere (regole in shared/src/issues.ts). */
import { clientIssues, contractIssues, ID_COPY_CATEGORIES, issueKey, mapIssues, SIGNED_CATEGORIES, supplyIssues, type Issue, type IssueArea, type IssueCode, type IssueLevel } from '../../../../shared/src/issues.js';
import { findComuneByBelfiore, provincesOfComune } from '../../../../shared/src/comuni-belfiore.js';
import { sqlite } from '../../db/connection.js';
import { canAccessAll, type AuthUser } from '../../middleware/auth.js';
import { formatAddress, supplyAddressParts } from './address.js';
import { contractFilter, type Scope } from './data-scope.js';
import { placeOf, storedPosition } from './geocoding.js';
import { getSettings } from '../system/settings.js';
import { renewedIds } from '../contracts/renewals.js';
import { localDay } from '../../../../shared/src/local-day.js';

type Row = Record<string, any>;

/** Una riga dell'elenco: lo stesso problema dello stesso cliente, con tutte le utenze o pratiche interessate. */
export interface IssueGroup {
  clientId: number;
  clientName: string;
  agentName: string | null;
  code: IssueCode;
  level: IssueLevel;
  area: IssueArea;
  accepted: boolean;
  /** Righe interessate; mai la scheda di un altro agente. */
  refs: number[];
  details: string[];
  /** Indirizzi da vedere sulla mappa. */
  addresses?: string[];
  /** Altra scheda con lo stesso codice; senza id se è di un altro agente. */
  other?: { id: number | null; name: string | null };
  keys: string[];
}

const compact = (column: string) => `UPPER(REPLACE(TRIM(${column}), ' ', ''))`;
/** Il cliente `cl` ha tra gli allegati uno di questi tipi (costanti del codice, mai valori dell'utente). */
const hasFile = (categories: readonly string[], also = '1=1') =>
  `EXISTS (SELECT 1 FROM media_files m WHERE m.client_id = cl.id AND ${also} AND m.category IN (${categories.map((x) => `'${x}'`).join(',')}))`;
const camel = (row: Row): Row => Object.fromEntries(Object.entries(row).map(([k, v]) => [k.replace(/_([a-z0-9])/g, (_, x: string) => x.toUpperCase()), v]));

export function issueGroups(user: AuthUser, scope: Scope, clientId?: number): IssueGroup[] {
  const all = canAccessAll(user);
  // Numeri interi già verificati: si possono scrivere nell'SQL
  const mine = `${all ? '' : ` AND cl.assigned_agent_id = ${Number(user.id)}`}${clientId ? ` AND cl.id = ${Number(clientId)}` : ''}`;
  const rows = (sql: string) => (sqlite.prepare(sql).all() as Row[]).map(camel);
  const clients = new Map(rows(`SELECT cl.*, u.full_name AS agent_name,
    ${hasFile(SIGNED_CATEGORIES)} AS signed_form,
    ${hasFile(ID_COPY_CATEGORIES)} AS id_copy,
    ${hasFile(['VISURA_CAMERALE'])} AS has_visura,
    ${hasFile(['NOMINA_AMMINISTRATORE'])} AS has_nomina_amm,
    ${hasFile(['DOC_INTESTATARIO_CC'])} AS has_cc_holder_doc,
    ${hasFile(['PERMESSO_SOGGIORNO'])} AS has_permesso,
    ${hasFile(['DELEGA_TITOLO_IMMOBILE'])} AS has_delega,
    EXISTS (SELECT 1 FROM contracts ct WHERE ct.client_id = cl.id AND ct.operation_type <> 'STORICO_BOLLETTA' AND ct.status NOT IN ('KO', 'SUPERATO', 'CHIUSO')) AS has_active_contract
    FROM clients cl LEFT JOIN users u ON u.id = cl.assigned_agent_id WHERE 1=1${mine}`).map((c) => [Number(c.id), c]));
  const accepted = new Set((sqlite.prepare('SELECT client_id, issue_key FROM accepted_issues').all() as Array<{ client_id: number; issue_key: string }>).map((a) => `${a.client_id}|${a.issue_key}`));
  const today = localDay();

  const groups = new Map<string, IssueGroup>();
  const add = (cid: number, list: Issue[], label = '', other?: IssueGroup['other']) => {
    const c = clients.get(cid);
    if (!c) return;
    for (const i of list) {
      const key = issueKey(i);
      const ok = accepted.has(`${cid}|${key}`);
      const id = `${cid}|${i.code}|${ok}`;
      const g: IssueGroup = groups.get(id) || { clientId: cid, clientName: c.displayName, agentName: c.agentName, code: i.code, level: i.level, area: i.area, accepted: ok, refs: [], details: [], keys: [] };
      // Per un cliente doppio la riga è l'altra scheda: se è di un altro agente non esce nemmeno l'id
      const hidden = i.code === 'clienteDoppio' && other?.id === null;
      if (!hidden && !g.refs.includes(i.ref)) g.refs.push(i.ref);
      const shown = i.area === 'cliente' ? i.detail : [label, i.detail === label ? '' : i.detail].filter(Boolean).join(' · ');
      if (shown && !g.details.includes(shown)) g.details.push(shown);
      if (i.code === 'indirizzoNonTrovato' || i.code === 'indirizzoSoloVia') g.addresses = [...new Set([...(g.addresses ?? []), i.detail])];
      if (other) g.other = other;
      g.keys.push(key);
      groups.set(id, g);
    }
  };

  const maps = getSettings().mapsEnabled;
  for (const [id, c] of clients) add(id, clientIssues(c, provincesOfComune, { today, belfioreLookup: findComuneByBelfiore }));
  for (const sp of rows(`SELECT sp.*,
    EXISTS (
      SELECT 1 FROM media_files m
      WHERE m.client_id = sp.client_id
        AND (
          (m.supply_point_id = sp.id AND m.category IN ('BOLLETTA_LUCE', 'BOLLETTA_GAS'))
          OR (m.supply_point_id IS NULL AND m.category = CASE WHEN sp.commodity = 'GAS' THEN 'BOLLETTA_GAS' ELSE 'BOLLETTA_LUCE' END)
        )
    ) AS has_bill,
    (EXISTS (SELECT 1 FROM contracts ct WHERE ct.supply_point_id = sp.id AND ct.operation_type = 'PRIMA_ATTIVAZIONE')
      AND NOT EXISTS (SELECT 1 FROM contracts ct WHERE ct.supply_point_id = sp.id AND ct.operation_type <> 'PRIMA_ATTIVAZIONE')) AS only_prima_attivazione
    FROM supply_points sp JOIN clients cl ON cl.id = sp.client_id WHERE 1=1${mine}`)) {
    const c = clients.get(Number(sp.clientId))!;
    const own = { sameAsMain: sp.indirizzoUgualePrincipale, via: sp.via, civico: sp.civico, cap: sp.cap, comune: sp.comune, provincia: sp.provincia };
    const main = { via: c.residenzaVia, civico: c.residenzaCiv, cap: c.residenzaCap, comune: c.residenzaComune, provincia: c.residenzaProv };
    const parts = supplyAddressParts(own, main);
    const label = sp.code || sp.commodity;
    add(c.id, supplyIssues({ ...sp, requiresBill: !sp.onlyPrimaAttivazione }, c, parts === main, provincesOfComune), label);
    // Senza via l'indirizzo è già segnalato come mancante
    const address = formatAddress(parts), place = maps && parts.via ? placeOf(address) : null;
    const pos = place && storedPosition(place);
    if (pos && (pos.lat == null || pos.precision)) add(c.id, mapIssues(Number(sp.id), address, pos.lat == null ? null : pos.precision), label);
  }
  const renewed = new Set(renewedIds());
  for (const ct of rows(`SELECT c.*, ${hasFile(['PDA_FIRMATA'], 'm.contract_id = c.id')} AS signed_form FROM contracts c JOIN clients cl ON cl.id = c.client_id WHERE 1=1${mine}${contractFilter(scope)}`)) {
    // Scaduta ma già rinnovata: non c'è da rinnovarla né da chiuderla; il resto della pratica si segnala ancora
    add(Number(ct.clientId), contractIssues(ct, today).filter((i) => i.code !== 'praticaScaduta' || !renewed.has(ct.id)), ct.supplierName);
  }

  // Doppioni: stesso codice fiscale o partita IVA su due schede dello stesso tipo, stesso POD/PDR su due clienti
  const twins = (code: IssueCode, area: IssueArea, list: Row[]) => {
    const byCode = new Map<string, Row[]>();
    for (const r of list) byCode.set(r.code, [...(byCode.get(r.code) || []), r]);
    for (const same of byCode.values()) {
      for (const r of same) {
        const o = same.find((x) => x.clientId !== r.clientId);
        if (!o || !clients.has(Number(r.clientId))) continue;
        const visible = all || o.agentId === user.id;
        add(Number(r.clientId), [{ code, level: 'correggere', area, ref: Number(area === 'utenza' ? r.id : o.clientId), detail: String(r.code).split('|')[0] }], '',
          visible ? { id: Number(o.clientId), name: String(o.name) } : { id: null, name: null });
      }
    }
  };
  const who = 'cl.display_name AS name, cl.assigned_agent_id AS agent_id';
  twins('clienteDoppio', 'cliente', rows(`SELECT cl.id AS client_id, ${compact('cl.codice_fiscale')} || '|' || (cl.client_type = 'PRIVATE') AS code, ${who} FROM clients cl WHERE TRIM(COALESCE(cl.codice_fiscale, '')) <> ''`));
  twins('clienteDoppio', 'cliente', rows(`SELECT cl.id AS client_id, ${compact('cl.cf_azienda')} AS code, ${who} FROM clients cl WHERE TRIM(COALESCE(cl.cf_azienda, '')) <> ''`));
  twins('clienteDoppio', 'cliente', rows(`SELECT cl.id AS client_id, REPLACE(${compact('cl.partita_iva')}, 'IT', '') AS code, ${who} FROM clients cl WHERE TRIM(COALESCE(cl.partita_iva, '')) <> ''`));
  twins('utenzaDoppia', 'utenza', rows(`SELECT sp.id, sp.client_id, ${compact('sp.code')} AS code, ${who} FROM supply_points sp JOIN clients cl ON cl.id = sp.client_id WHERE TRIM(COALESCE(sp.code, '')) <> ''`));
  return [...groups.values()].map((g) => ({ ...g, keys: [...new Set(g.keys)] }));
}

/** "Va bene così" (o di nuovo da sistemare) per tutte le righe di un problema del cliente. */
export function acceptIssue(user: AuthUser, scope: Scope, clientId: number, code: string, accept: boolean): number {
  const keys = issueGroups(user, scope, clientId).filter((g) => g.code === code && g.accepted !== accept).flatMap((g) => g.keys);
  const add = sqlite.prepare('INSERT OR IGNORE INTO accepted_issues (client_id, issue_key, user_id, accepted_at) VALUES (?, ?, ?, ?)');
  const del = sqlite.prepare('DELETE FROM accepted_issues WHERE client_id = ? AND issue_key = ?');
  for (const k of keys) if (accept) add.run(clientId, k, user.id, new Date().toISOString()); else del.run(clientId, k);
  return keys.length;
}
