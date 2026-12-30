import { Router } from 'express';
import { sqlite } from '../db/connection.js';
import { LIKE_TEXT, likeContains } from '../db/like.js';
import { phoneMatch, splitPhones } from '../db/phone.js';
import { canAccessAll, requireAuth } from '../middleware/auth.js';
import { viewerOf } from '../services/clients/data-scope.js';
import { SUPPLY_ADDRESS_COLUMNS, SUPPLY_ADDRESS_SQL, supplyAddressFromRow } from '../services/clients/address.js';

/** Risultati per gruppo: bastano per riconoscere quello giusto, altrimenti si scrive una parola in più. */
const LIMIT = 6;
const MAX_WORDS = 6;

/** Ogni parola cercata deve trovarsi nel testo: "rossi mario" trova "MARIO ROSSI". I caratteri jolly valgono come testo. */
function matchAll(text: string, words: string[]): { sql: string; params: string[] } {
  return {
    sql: words.map(() => `LOWER(${text}) ${LIKE_TEXT}`).join(' AND '),
    params: words.map(likeContains)
  };
}
const join = (...columns: string[]) => columns.map((c) => `COALESCE(${c},'')`).join(` || ' ' || `);

/** Come `matchAll`, e in più i numeri scritti nella ricerca si confrontano sulle sole cifre dei telefoni del cliente. */
function matchClient(text: string, words: string[], allWords: string[]): { sql: string; params: string[] } {
  const literal = matchAll(text, words);
  const { phones, rest } = splitPhones(allWords);
  if (!phones.length) return literal;
  const parts = [...phones.map((d) => phoneMatch('cl', d)), ...(rest.length ? [matchAll(text, rest.slice(0, MAX_WORDS))] : [])];
  return {
    sql: `((${literal.sql}) OR (${parts.map((p) => p.sql).join(' AND ')}))`,
    params: [...literal.params, ...parts.flatMap((p) => p.params)]
  };
}

/** Ricerca globale (Ctrl+K): clienti, utenze e pratiche del portafoglio dell'utente. */
export const searchRouter = Router();
searchRouter.use(requireAuth);

searchRouter.get('/', (req, res) => {
  const q = String(req.query.q || '').trim().toLowerCase().slice(0, 100);
  if (q.length < 2) { res.json({ clients: [], supplies: [], contracts: [] }); return; }
  const allWords = q.split(/\s+/);
  const words = allWords.slice(0, MAX_WORDS);
  const user = viewerOf(req);
  const all = canAccessAll(user);
  const scope = (alias: string) => (all ? '' : ` AND ${alias}.assigned_agent_id = ?`);
  const own = all ? [] : [user.id];

  const c = matchClient(join('cl.display_name', 'cl.codice_fiscale', 'cl.partita_iva', 'cl.cellulare', 'cl.telefono_fisso', 'cl.tel_aziendale', 'cl.rapp_cellulare', 'cl.email'), words, allWords);
  const clients = sqlite
    .prepare(
      `SELECT cl.id, cl.display_name as name, cl.client_type as clientType, COALESCE(cl.codice_fiscale, cl.partita_iva) as code
       FROM clients cl WHERE ${c.sql}${scope('cl')} ORDER BY cl.display_name LIMIT ${LIMIT}`
    )
    .all(...c.params, ...own);

  const s = matchAll(`${join('sp.code')} || ' ' || ${SUPPLY_ADDRESS_SQL}`, words);
  const supplies = (sqlite
    .prepare(
      `SELECT sp.id, sp.client_id as clientId, cl.display_name as clientName, sp.commodity, sp.code, ${SUPPLY_ADDRESS_COLUMNS}
       FROM supply_points sp JOIN clients cl ON cl.id = sp.client_id
       WHERE ${s.sql}${scope('cl')} ORDER BY cl.display_name, sp.id LIMIT ${LIMIT}`
    )
    .all(...s.params, ...own) as Array<Record<string, unknown>>)
    .map((r) => ({ id: r.id, clientId: r.clientId, clientName: r.clientName, commodity: r.commodity, code: r.code, address: supplyAddressFromRow(r) }));

  const k = matchAll(join('cl.display_name', 'c.supplier_name', 'c.offer_name', 'c.crm_contract_code'), words);
  const contracts = sqlite
    .prepare(
      `SELECT c.id, c.client_id as clientId, cl.display_name as clientName, c.supplier_name as supplierName, c.offer_name as offerName,
              c.commodity, c.status, c.crm_contract_code as code
       FROM contracts c JOIN clients cl ON cl.id = c.client_id
       WHERE ${k.sql}${scope('c')} ORDER BY COALESCE(c.sign_date, c.activation_date, '') DESC, c.id DESC LIMIT ${LIMIT}`
    )
    .all(...k.params, ...own);

  res.json({ clients, supplies, contracts });
});
