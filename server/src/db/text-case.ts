/**
 * Come si scrivono i campi (31/12/2026): anagrafiche di clienti, forniture, agenzie, fornitori e agenti, e tutte le note. Lo sceglie
 * Impostazioni → Azienda (`textCase`): tutto maiuscolo, tutto minuscolo o scrittura naturale.
 * La regola sta sulla connessione, con trigger temporanei: vale per ogni scrittura (pagine, file importati, portale, moduli, ripristino di un
 * profilo) e nel file dei dati non resta niente, così le copie e le versioni di prima si aprono come sempre.
 * Offerte, esiti e testi importati da portale e fornitori restano come arrivano; quelli inseriti o modificati a mano (cronologia, contatti,
 * offerte/esiti/motivi KO manuali) sono formattati dai relativi endpoint al salvataggio.
 */
import { sqlite } from './connection.js';
import { getSettings, saveSettings } from '../services/system/settings.js';
import type { TextCase } from '../../../shared/src/text-case.js';

/** NOME: persone, aziende, vie, comuni. TESTO: frasi. EMAIL. CODICE: codici, sigle e voci di elenco, sempre in maiuscolo. */
type Kind = 'NOME' | 'TESTO' | 'EMAIL' | 'CODICE';

const NAMES = new Set(['display_name', 'cognome', 'nome', 'full_name', 'name', 'ragione_sociale', 'birth_place', 'cittadinanza', 'referente', 'referente_operativo', 'legal_rep',
  'studio_amm_nome', 'rapp_cognome', 'rapp_nome', 'rapp_birth_place', 'rapp_res_via', 'rapp_res_comune', 'rapp_doc_emesso_da', 'doc_emesso_da', 'delegato_nome',
  'residenza_via', 'residenza_comune', 'fatturazione_via', 'fatturazione_comune', 'indirizzo_via', 'indirizzo_comune', 'via', 'comune', 'fornitore_attuale', 'distributore',
  'cc_intestatario_nome', 'cc_intestatario_via', 'cc_intestatario_comune', 'cc_intestatario_doc_emesso_da', 'cc_secondo_intestatario_nome', 'supplier_name', 'supplier_label', 'prev_holder_name', 'legal_name', 'address']);
const TEXTS = new Set(['notes', 'tags', 'vulnerabile_motivo', 'rapp_qualifica', 'delegato_relazione', 'cc_intestatario_relazione', 'settore_merceologico', 'studio_amm_contatti', 'penalties_notes', 'customer_contacts']);
const EMAILS = new Set(['email', 'email_amm', 'pec']);
const kindOf = (column: string): Kind => (NAMES.has(column) ? 'NOME' : TEXTS.has(column) ? 'TESTO' : EMAILS.has(column) ? 'EMAIL' : 'CODICE');

/** Colonne che restano come arrivano: chiavi, codici interni in minuscolo, indirizzi web, accesso, JSON. */
const AS_WRITTEN = {
  clients: ['client_type', 'import_ref', 'created_at', 'updated_at'],
  supply_points: ['commodity', 'tipologia_cliente', 'gas_usi_json', 'created_at', 'updated_at'],
  agencies: ['website', 'created_at', 'updated_at'],
  suppliers: ['slug', 'category', 'box_share_id', 'rules_json', 'module_id', 'website', 'commodities', 'updated_at'],
  // L'email degli utenti serve per entrare
  users: ['email', 'username', 'password_hash', 'role', 'work_methods_json', 'profile_grace_until', 'created_at']
} satisfies Record<string, string[]>;
/** Delle altre tabelle solo le note e i nomi ripresi dalle anagrafiche. */
const ONLY: Record<string, string[]> = {
  contracts: ['supplier_name', 'prev_holder_name', 'prev_holder_cf_piva', 'notes', 'penalties_notes'],
  modulistica_items: ['supplier_label'],
  ...Object.fromEntries(['agent_mandates', 'mandate_codes', 'mandate_plans', 'media_files', 'record_files', 'earnings_entries', 'commission_statements'].map((t) => [t, ['notes']]))
};

let mode: TextCase = 'MAIUSCOLO';

const LETTER = /\p{L}/u;
/** Un testo tutto maiuscolo si riscrive; uno già misto tiene le sue maiuscole, e se ne aggiungono solo dove mancano. */
const relaxed = (v: string) => (/\p{Ll}/u.test(v) ? v : v.toLowerCase());
function natural(kind: Kind, v: string): string {
  if (kind === 'EMAIL') return v.toLowerCase();
  const starts = kind === 'NOME' ? /(^|[\s'’\-/(])(\p{L})/gu : /(^\s*|[.!?]\s+|\n\s*)(\p{L})/gu;
  return relaxed(v).replace(starts, (_m, before: string, letter: string) => before + letter.toUpperCase());
}

/** Il testo scritto come vuole l'impostazione. */
export function styled(kind: Kind, v: string): string {
  if (kind === 'CODICE' || mode === 'MAIUSCOLO') return v.toUpperCase();
  return !LETTER.test(v) ? v : mode === 'MINUSCOLO' ? v.toLowerCase() : natural(kind, v);
}

/** Come `styled`, per il valore di una colonna; i campi della pagina hanno lo stesso nome senza trattini bassi (`rappResVia`). */
export function styledField(table: keyof typeof AS_WRITTEN, field: string, v: string): string {
  const column = field.replace(/[A-Z]/g, (l) => `_${l.toLowerCase()}`);
  return (AS_WRITTEN[table] as string[]).includes(column) ? v : styled(kindOf(column), v);
}

function columnsOf(table: string): string[] {
  const text = (sqlite.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string; type: string }>).filter((c) => c.type === 'TEXT').map((c) => c.name);
  return ONLY[table] ? text.filter((c) => ONLY[table].includes(c)) : text.filter((c) => !(AS_WRITTEN as Record<string, string[]>)[table].includes(c));
}

function statements() {
  return [...Object.keys(AS_WRITTEN), ...Object.keys(ONLY)].map((table) => {
    const cols = columnsOf(table).map((c) => ({ c, kind: kindOf(c) }));
    return {
      table, set: cols.map(({ c, kind }) => `${c} = scrittura('${kind}', ${c})`).join(', '),
      differs: (row = '') => cols.map(({ c, kind }) => `${row}${c} IS NOT scrittura('${kind}', ${row}${c})`).join(' OR ')
    };
  });
}

/** Riscrive ciò che c'è già e dice quante righe sono cambiate. Dentro una transazione di chi chiama. */
function rewriteAll(): number {
  let total = 0;
  for (const t of statements()) total += Number(sqlite.prepare(`UPDATE ${t.table} SET ${t.set} WHERE ${t.differs()}`).run().changes);
  // Il nome ripetuto nelle regole del fornitore e l'etichetta del mandato sulle pratiche seguono le anagrafiche
  const label = `(SELECT CASE m.kind WHEN 'DIRETTO' THEN 'Diretto ' || s.name ELSE a.name END
    FROM agent_mandates m LEFT JOIN suppliers s ON s.id = m.supplier_id LEFT JOIN agencies a ON a.id = m.agency_id WHERE m.id = contracts.mandate_id)`;
  sqlite.exec(`UPDATE suppliers SET rules_json = json_set(rules_json, '$.name', name) WHERE json_valid(rules_json) AND json_extract(rules_json, '$.name') IS NOT name;
    UPDATE contracts SET mandate_channel = ${label} WHERE ${label} <> mandate_channel`);
  return total;
}

function inOneGo<T>(fn: () => T): T {
  sqlite.exec('BEGIN IMMEDIATE');
  try {
    const out = fn();
    sqlite.exec('COMMIT');
    return out;
  } catch (e) {
    sqlite.exec('ROLLBACK');
    throw e;
  }
}

/**
 * All'avvio, a schema aggiornato: scrive come vuole l'impostazione i dati che non lo sono, poi obbliga le scritture dopo.
 * `beforeChange` si chiama una volta sola, prima di toccare dati già presenti.
 */
export function enforceTextCase(beforeChange: () => void = () => {}): number {
  mode = getSettings().textCase;
  sqlite.function('scrittura', (kind, v) => (typeof v === 'string' ? styled(kind as Kind, v) : v));
  const wrong = statements().some((t) => sqlite.prepare(`SELECT 1 FROM ${t.table} WHERE ${t.differs()} LIMIT 1`).get());
  if (wrong) beforeChange();
  const total = wrong ? inOneGo(rewriteAll) : 0;
  for (const { table, set, differs } of statements()) for (const event of ['INSERT', 'UPDATE']) {
    sqlite.exec(`CREATE TEMP TRIGGER IF NOT EXISTS scrittura_${table}_${event.toLowerCase()} AFTER ${event} ON main.${table} WHEN ${differs('NEW.')}
      BEGIN UPDATE ${table} SET ${set} WHERE rowid = NEW.rowid; END`);
  }
  return total;
}

/** Cambia l'impostazione e riscrive i dati già salvati, tutto o niente. */
export function changeTextCase(next: TextCase): number {
  const before = mode;
  try {
    return inOneGo(() => {
      saveSettings({ textCase: next });
      mode = next;
      return rewriteAll();
    });
  } catch (e) {
    mode = before;
    throw e;
  }
}

/** Toglie l'obbligo dalla connessione: serve alle prove che rifanno gli aggiornamenti dei dati, perché una colonna usata da un trigger non si può togliere. */
export function releaseTextCase(): void {
  for (const { name } of sqlite.prepare("SELECT name FROM temp.sqlite_master WHERE type = 'trigger' AND name LIKE 'scrittura_%'").all() as Array<{ name: string }>) sqlite.exec(`DROP TRIGGER temp.${name}`);
}
