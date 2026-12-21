// Import universale da Excel / CSV (G1): qualsiasi elenco clienti (export di un portale, di un altro gestionale,
// foglio dell'agente) con abbinamento delle colonne scelto dall'utente. Una riga = un cliente, con utenza e
// pratica facoltative. Prima l'anteprima (nessuna scrittura), poi l'importazione in un'unica transazione.
import ExcelJS from 'exceljs';
import { sqlite } from '../db/connection.js';
import { HttpError } from '../middleware/auth.js';
import { resolveContractMandate } from './mandates.js';
import { addMonthsIso } from '../../../shared/src/validators.js';

export interface ImportField { key: string; label: string; group: 'Cliente' | 'Utenza' | 'Pratica'; hints: string[] }

/** Campi che si possono abbinare a una colonna, con le intestazioni riconosciute in automatico. */
export const IMPORT_FIELDS: ImportField[] = [
  { key: 'displayName', label: 'Nome completo / Ragione sociale', group: 'Cliente', hints: ['cliente', 'nominativo', 'intestatario', 'denominazione', 'nome cliente', 'ragione sociale', 'cliente finale'] },
  { key: 'cognome', label: 'Cognome', group: 'Cliente', hints: ['cognome'] },
  { key: 'nome', label: 'Nome', group: 'Cliente', hints: ['nome'] },
  { key: 'codiceFiscale', label: 'Codice fiscale', group: 'Cliente', hints: ['codice fiscale', 'cf', 'cod fiscale', 'c.f.', 'codicefiscale'] },
  { key: 'partitaIva', label: 'Partita IVA', group: 'Cliente', hints: ['partita iva', 'p.iva', 'piva', 'p iva', 'partitaiva'] },
  { key: 'clientType', label: 'Tipo cliente (privato/azienda)', group: 'Cliente', hints: ['tipo cliente', 'tipologia cliente', 'segmento'] },
  { key: 'email', label: 'Email', group: 'Cliente', hints: ['email', 'e-mail', 'mail'] },
  { key: 'pec', label: 'PEC', group: 'Cliente', hints: ['pec'] },
  { key: 'cellulare', label: 'Cellulare', group: 'Cliente', hints: ['cellulare', 'cell', 'mobile', 'telefono cellulare'] },
  { key: 'telefonoFisso', label: 'Telefono fisso', group: 'Cliente', hints: ['telefono', 'tel', 'telefono fisso'] },
  { key: 'residenzaVia', label: 'Indirizzo (via)', group: 'Cliente', hints: ['indirizzo', 'via', 'indirizzo residenza', 'indirizzo sede'] },
  { key: 'residenzaCiv', label: 'Civico', group: 'Cliente', hints: ['civico', 'n civico', 'numero civico'] },
  { key: 'residenzaCap', label: 'CAP', group: 'Cliente', hints: ['cap'] },
  { key: 'residenzaComune', label: 'Comune', group: 'Cliente', hints: ['comune', 'citta', 'città', 'localita', 'località'] },
  { key: 'residenzaProv', label: 'Provincia', group: 'Cliente', hints: ['provincia', 'prov', 'pr'] },
  { key: 'iban', label: 'IBAN', group: 'Cliente', hints: ['iban'] },
  { key: 'clientNotes', label: 'Note cliente', group: 'Cliente', hints: ['note', 'note cliente'] },
  { key: 'spCode', label: 'POD / PDR', group: 'Utenza', hints: ['pod', 'pdr', 'pod/pdr', 'pod pdr', 'codice pod', 'codice pdr', 'punto di prelievo', 'punto di fornitura'] },
  { key: 'spCommodity', label: 'Luce o gas', group: 'Utenza', hints: ['commodity', 'fornitura', 'tipo fornitura', 'servizio', 'vettore'] },
  { key: 'spConsumo', label: 'Consumo annuo', group: 'Utenza', hints: ['consumo', 'consumo annuo', 'kwh', 'smc'] },
  { key: 'spFornitoreAttuale', label: 'Fornitore uscente', group: 'Utenza', hints: ['fornitore uscente', 'fornitore attuale', 'vecchio fornitore'] },
  { key: 'ctSupplier', label: 'Fornitore della pratica', group: 'Pratica', hints: ['fornitore', 'mandante', 'venditore', 'compagnia', 'brand'] },
  { key: 'ctOffer', label: 'Offerta', group: 'Pratica', hints: ['offerta', 'nome offerta', 'prodotto', 'listino'] },
  { key: 'ctStatus', label: 'Stato pratica', group: 'Pratica', hints: ['stato', 'stato pratica', 'esito'] },
  { key: 'ctSignDate', label: 'Data firma', group: 'Pratica', hints: ['data firma', 'data contratto', 'data sottoscrizione', 'data inserimento'] },
  { key: 'ctActivationDate', label: 'Data attivazione', group: 'Pratica', hints: ['data attivazione', 'attivazione', 'data inizio fornitura', 'inizio fornitura'] },
  { key: 'ctExpiryDate', label: 'Data scadenza', group: 'Pratica', hints: ['scadenza', 'data scadenza', 'fine fornitura', 'data fine'] },
  { key: 'ctDurationMonths', label: 'Durata (mesi)', group: 'Pratica', hints: ['durata', 'durata mesi', 'mesi'] },
  { key: 'ctCode', label: 'Codice pratica / contratto', group: 'Pratica', hints: ['codice contratto', 'id contratto', 'numero contratto', 'codice pratica', 'id pratica'] },
  { key: 'ctNotes', label: 'Note pratica', group: 'Pratica', hints: ['note pratica'] }
];
const FIELD_KEYS = new Set(IMPORT_FIELDS.map((f) => f.key));

export interface ParsedTable { sheet: string; headers: string[]; rows: string[][] }

const norm = (s: string) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[_\-.]+/g, ' ').replace(/\s+/g, ' ').trim();

function cellText(v: ExcelJS.CellValue): string {
  if (v == null) return '';
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  if (typeof v === 'object') {
    if ('text' in v && typeof v.text === 'string') return v.text;
    if ('result' in v) return cellText(v.result as ExcelJS.CellValue);
    if ('richText' in v && Array.isArray(v.richText)) return v.richText.map((r) => r.text).join('');
    if ('hyperlink' in v) return String((v as { hyperlink: string }).hyperlink);
    return '';
  }
  return String(v).trim();
}

function parseCsv(text: string): string[][] {
  const first = text.split(/\r?\n/, 1)[0] || '';
  const sep = (first.match(/;/g) || []).length >= (first.match(/,/g) || []).length ? ';' : ',';
  const rows: string[][] = [];
  let row: string[] = [];
  let cur = '';
  let q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) {
      if (ch === '"' && text[i + 1] === '"') { cur += '"'; i++; } else if (ch === '"') q = false; else cur += ch;
    } else if (ch === '"') q = true;
    else if (ch === sep) { row.push(cur.trim()); cur = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(cur.trim()); cur = '';
      if (row.some((c) => c)) rows.push(row);
      row = [];
    } else cur += ch;
  }
  row.push(cur.trim());
  if (row.some((c) => c)) rows.push(row);
  return rows;
}

/** Legge il primo foglio con dati (o il CSV): intestazioni = prima riga non vuota. */
export async function parseTable(buf: Buffer, fileName: string): Promise<ParsedTable> {
  let sheet = 'CSV';
  let grid: string[][];
  if (/\.csv$/i.test(fileName) || /\.txt$/i.test(fileName)) {
    let text = buf.toString('utf8');
    if (text.includes('\uFFFD')) text = buf.toString('latin1');
    grid = parseCsv(text.replace(/^\uFEFF/, ''));
  } else if (/\.xlsx$/i.test(fileName)) {
    const wb = new ExcelJS.Workbook();
    try { await wb.xlsx.load(buf as unknown as ArrayBuffer); } catch { throw new HttpError(400, 'File Excel non leggibile: salvarlo di nuovo come .xlsx'); }
    const ws = wb.worksheets.find((w) => w.actualRowCount > 1) || wb.worksheets[0];
    if (!ws) throw new HttpError(400, 'Il file non contiene fogli');
    sheet = ws.name;
    grid = [];
    const width = ws.columnCount;
    ws.eachRow({ includeEmpty: false }, (r) => {
      const out: string[] = [];
      for (let c = 1; c <= width; c++) out.push(cellText(r.getCell(c).value));
      if (out.some((x) => x)) grid.push(out);
    });
  } else {
    throw new HttpError(400, 'Formato non supportato: usare .xlsx o .csv (i vecchi .xls vanno salvati come .xlsx)');
  }
  if (grid.length < 2) throw new HttpError(400, 'Il file non contiene righe di dati sotto le intestazioni');
  const headers = grid[0].map((h, i) => h || `Colonna ${i + 1}`);
  const rows = grid.slice(1, 5001).map((r) => headers.map((_, i) => (r[i] ?? '').trim()));
  return { sheet, headers, rows };
}

/** Abbinamento proposto: intestazione uguale (o contenuta) in uno dei sinonimi del campo. */
export function suggestMapping(headers: string[]): Record<string, number> {
  const out: Record<string, number> = {};
  const used = new Set<number>();
  // Prima i riconoscimenti esatti, poi quelli parziali
  for (const exact of [true, false]) {
    for (const f of IMPORT_FIELDS) {
      if (out[f.key] !== undefined) continue;
      const idx = headers.findIndex((h, i) => {
        if (used.has(i)) return false;
        const n = norm(h);
        return f.hints.some((x) => (exact ? n === norm(x) : norm(x).length > 3 && n.includes(norm(x))));
      });
      if (idx >= 0) { out[f.key] = idx; used.add(idx); }
    }
  }
  return out;
}

// ---- conversione dei valori -------------------------------------------------------------------

/** Date: 2026-03-01, 01/03/2026, 1-3-26, numero seriale Excel. */
export function toIsoDate(v: string): string | null {
  const s = v.trim();
  if (!s) return null;
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(s);
  if (m) return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
  m = /^(\d{1,2})[/.\-](\d{1,2})[/.\-](\d{2,4})$/.exec(s);
  if (m) {
    const y = m[3].length === 2 ? `20${m[3]}` : m[3];
    const d = Number(m[1]); const mo = Number(m[2]);
    if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
    return `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  }
  if (/^\d{5}(\.\d+)?$/.test(s)) {
    const d = new Date(Date.UTC(1899, 11, 30) + Math.floor(Number(s)) * 86400000);
    return d.toISOString().slice(0, 10);
  }
  return null;
}

function toCommodity(v: string, code: string): 'LUCE' | 'GAS' {
  const n = norm(v);
  if (/gas|pdr|metano/.test(n)) return 'GAS';
  if (/luce|ele|energia|pod|power/.test(n)) return 'LUCE';
  if (/^IT\d{3}E/i.test(code)) return 'LUCE';
  if (/^\d{14}$/.test(code)) return 'GAS';
  return 'LUCE';
}

const STATUS_WORDS: Array<[RegExp, string]> = [
  [/pagat/, 'PAGATO'],
  [/fattur/, 'DA_FATTURARE'],
  [/^ko\b|annullat|respint|scartat|rifiut|recess/, 'KO'],
  [/scadut/, 'SCADUTO'],
  [/cessat|chius|disdett/, 'CHIUSO'],
  [/attiv|in fornitura|switch ok|completat/, 'ATTIVO'],
  [/caricat|inserit|lavorazion|attesa|sospes|accettat/, 'IN_LAVORAZIONE'],
  [/firmat|nuov|bozz/, 'FIRMATO']
];
function toStatus(v: string): string {
  const n = norm(v);
  if (!n) return 'FIRMATO';
  for (const [re, s] of STATUS_WORDS) if (re.test(n)) return s;
  return 'FIRMATO';
}

/** Tipo cliente indicato dalla riga (colonna, P.IVA o forma societaria nel nome); null se non si capisce. */
function toClientType(v: string, piva: string, name: string): 'PRIVATE' | 'BUSINESS' | null {
  const n = norm(v);
  if (/business|azienda|societ|impresa|condomin|p iva|piva|altri usi|micro|pmi/.test(n)) return 'BUSINESS';
  if (/privat|domestic|residenz|consumer|famigl/.test(n)) return 'PRIVATE';
  if (piva) return 'BUSINESS';
  if (/\b(s\.?r\.?l|s\.?p\.?a|s\.?n\.?c|s\.?a\.?s|snc|sas|srls|coop|condominio)\b/i.test(name)) return 'BUSINESS';
  return null;
}

// ---- importazione ---------------------------------------------------------------------------------

export interface ImportOptions {
  mapping: Record<string, number>;
  agentId: number;
  mandateId?: number | null;
  /** Se un cliente esiste già (stesso CF / P.IVA / POD tra i clienti dell'agente): aggiungere utenza e pratica a quella scheda */
  mergeExisting: boolean;
  dryRun: boolean;
  userId: number;
  userName: string;
  fileName: string;
}

export interface RowOutcome { row: number; name: string; action: 'nuovo' | 'esistente' | 'saltata'; detail: string }
export interface ImportSummary {
  rows: number; newClients: number; existingClients: number; supplyPoints: number; contracts: number; skipped: number;
  outcomes: RowOutcome[];
}

export function importTable(table: ParsedTable, o: ImportOptions): ImportSummary {
  for (const k of Object.keys(o.mapping)) {
    if (!FIELD_KEYS.has(k)) throw new HttpError(400, `Campo sconosciuto: ${k}`);
    const i = o.mapping[k];
    if (!Number.isInteger(i) || i < 0 || i >= table.headers.length) throw new HttpError(400, `Colonna non valida per ${k}`);
  }
  const m = o.mapping;
  if (m.displayName === undefined && m.cognome === undefined && m.codiceFiscale === undefined && m.partitaIva === undefined) {
    throw new HttpError(400, 'Abbinare almeno una colonna con il nome del cliente (o cognome, codice fiscale, P.IVA)');
  }
  const mandate = o.mandateId ? resolveContractMandate(o.mandateId, o.agentId) : null;
  const suppliers = sqlite.prepare('SELECT id, name FROM suppliers').all() as Array<{ id: number; name: string }>;
  const supplierByName = (name: string) => {
    const n = norm(name);
    if (!n) return null;
    return suppliers.find((s) => norm(s.name) === n) || suppliers.find((s) => n.includes(norm(s.name).split(' ')[0]) && norm(s.name).split(' ')[0].length > 2) || null;
  };

  const get = (r: string[], k: string) => (m[k] !== undefined ? (r[m[k]] ?? '').trim() : '');
  const sum: ImportSummary = { rows: table.rows.length, newClients: 0, existingClients: 0, supplyPoints: 0, contracts: 0, skipped: 0, outcomes: [] };
  const now = new Date().toISOString();
  const today = now.slice(0, 10);
  const ref = `import:${o.fileName}:${today}`;
  // Clienti creati in questo file (stesso cliente su più righe = più utenze)
  const createdByKey = new Map<string, number>();

  // Una persona può avere una scheda privata e una aziendale con lo stesso codice fiscale: se la riga dice il tipo
  // si usa la scheda di quel tipo. Il POD/PDR già su una delle due schede ha la precedenza (niente utenze doppie).
  const findExisting = (cf: string, piva: string, code: string, type: string | null): number | null => {
    let otherCard = false;
    if (cf) {
      const cards = sqlite.prepare("SELECT id, client_type = 'PRIVATE' as priv FROM clients WHERE assigned_agent_id = ? AND UPPER(codice_fiscale) = ? ORDER BY priv DESC, id")
        .all(o.agentId, cf) as Array<{ id: number; priv: number }>;
      const same = cards.find((x) => !type || !isPersonCf(cf) || Boolean(x.priv) === (type === 'PRIVATE'));
      if (isPersonCf(cf) && code) {
        const withCode = cards.filter((x) => sqlite.prepare('SELECT 1 FROM supply_points WHERE client_id = ? AND UPPER(code) = ?').get(x.id, code));
        if (withCode.length) return (withCode.find((x) => x === same) || withCode[0]).id;
      }
      if (same) return same.id;
      otherCard = cards.length > 0;
    }
    if (piva) { const r = sqlite.prepare('SELECT id FROM clients WHERE assigned_agent_id = ? AND partita_iva = ? LIMIT 1').get(o.agentId, piva) as { id: number } | undefined; if (r) return r.id; }
    if (code && !otherCard) { const r = sqlite.prepare('SELECT c.id FROM supply_points sp JOIN clients c ON c.id = sp.client_id WHERE c.assigned_agent_id = ? AND UPPER(sp.code) = ? LIMIT 1').get(o.agentId, code) as { id: number } | undefined; if (r) return r.id; }
    return null;
  };

  const isPersonCf = (v: string) => /^[A-Z0-9]{16}$/.test(v);

  const savedWithCode = sqlite.prepare('SELECT 1 FROM supply_points sp JOIN clients c ON c.id = sp.client_id WHERE c.assigned_agent_id = ? AND UPPER(c.codice_fiscale) = ? AND UPPER(sp.code) = ?');
  const savedPrivate = sqlite.prepare("SELECT 1 FROM clients WHERE assigned_agent_id = ? AND UPPER(codice_fiscale) = ? AND client_type = 'PRIVATE'");

  const run = () => {
    table.rows.forEach((r, i) => {
      const rowNo = i + 2;
      const cognome = get(r, 'cognome');
      const nome = get(r, 'nome');
      const cf = get(r, 'codiceFiscale').toUpperCase().replace(/\s/g, '');
      const piva = get(r, 'partitaIva').replace(/\s|^IT/gi, '');
      let name = get(r, 'displayName') || [cognome, nome].filter(Boolean).join(' ');
      const code = get(r, 'spCode').toUpperCase().replace(/\s/g, '');
      if (!name) name = cf || piva;
      if (!name) { sum.skipped++; sum.outcomes.push({ row: rowNo, name: '—', action: 'saltata', detail: 'riga senza nome, codice fiscale o P.IVA' }); return; }

      const key = cf || piva || norm(name);
      const rowType = toClientType(get(r, 'clientType'), piva, name);
      const person = isPersonCf(cf);
      // Nel file valgono le stesse regole di findExisting (anche in simulazione, quando nulla è salvato)
      const fileKeys = (type: string) => (person ? [...(code ? [`${cf}|${code}`] : []), `${cf}|${type}`, ...(piva ? [`${cf}|${piva}`] : [])] : [key]);
      const known = fileKeys(rowType || 'PRIVATE');
      // POD/PDR già su una scheda salvata della persona: vale quella, non la scheda creata da questo file
      if (person && code && !createdByKey.has(`${cf}|${code}`) && savedWithCode.get(o.agentId, cf, code)) known.length = 0;
      // Riga senza tipo: scheda privata se c'è (nel file o già salvata), altrimenti quella aziendale
      if (known.length && person && !rowType && !savedPrivate.get(o.agentId, cf)) known.push(`${cf}|BUSINESS`);
      let clientId = known.map((k) => createdByKey.get(k)).find((x) => x !== undefined) ?? null;
      const fromFile = clientId !== null;
      let action: RowOutcome['action'] = 'nuovo';
      if (clientId) action = 'esistente';
      else {
        const existing = findExisting(cf, piva, code, rowType);
        if (existing) {
          if (!o.mergeExisting) { sum.skipped++; sum.outcomes.push({ row: rowNo, name, action: 'saltata', detail: 'cliente già presente (stesso CF, P.IVA o POD/PDR)' }); return; }
          clientId = existing; action = 'esistente'; sum.existingClients++;
        }
      }
      const details: string[] = [];
      if (!clientId) {
        const clientType = rowType || 'PRIVATE';
        sum.newClients++;
        if (!o.dryRun) {
          clientId = Number(sqlite.prepare(
            `INSERT INTO clients (assigned_agent_id, client_type, display_name, cognome, nome, codice_fiscale, partita_iva, ragione_sociale,
               email, pec, cellulare, telefono_fisso, residenza_via, residenza_civ, residenza_cap, residenza_comune, residenza_prov, iban, notes,
               import_ref, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`
          ).run(
            o.agentId, clientType, name, cognome || null, nome || null, cf || null, piva || null, clientType === 'BUSINESS' ? name : null,
            get(r, 'email') || null, get(r, 'pec') || null, get(r, 'cellulare') || null, get(r, 'telefonoFisso') || null,
            get(r, 'residenzaVia') || null, get(r, 'residenzaCiv') || null, get(r, 'residenzaCap') || null, get(r, 'residenzaComune') || null,
            get(r, 'residenzaProv').toUpperCase().slice(0, 2) || null, get(r, 'iban').replace(/\s/g, '').toUpperCase() || null,
            get(r, 'clientNotes') || null, ref, now, now
          ).lastInsertRowid);
          sqlite.prepare("INSERT INTO timeline_events (client_id, event_date, event_type, title, description, created_by_user_id, created_at) VALUES (?, ?, 'NOTA', ?, ?, ?, ?)")
            .run(clientId, today, 'Scheda creata da importazione', `Importata da ${o.userName} dal file "${o.fileName}" (riga ${rowNo})`, o.userId, now);
        } else clientId = -(i + 1);
        createdByKey.set(person ? `${cf}|${clientType}` : key, clientId);
        details.push('nuova scheda');
      }
      // Codici della riga ricordati per le righe successive della stessa persona
      if (person && (fromFile || action === 'nuovo')) {
        for (const c of [code, piva]) if (c && !createdByKey.has(`${cf}|${c}`)) createdByKey.set(`${cf}|${c}`, clientId);
      }

      // Utenza
      let spId: number | null = null;
      const commodity = toCommodity(get(r, 'spCommodity'), code);
      if (code) {
        const ex = clientId > 0 ? sqlite.prepare('SELECT id FROM supply_points WHERE client_id = ? AND UPPER(code) = ?').get(clientId, code) as { id: number } | undefined : undefined;
        if (ex) spId = ex.id;
        else {
          sum.supplyPoints++;
          details.push(`${commodity} ${code}`);
          if (!o.dryRun) {
            const consumo = Number(get(r, 'spConsumo').replace(/\./g, '').replace(',', '.'));
            spId = Number(sqlite.prepare(
              'INSERT INTO supply_points (client_id, commodity, code, fornitore_attuale, consumo_annuo, created_at, updated_at) VALUES (?,?,?,?,?,?,?)'
            ).run(clientId, commodity, code, get(r, 'spFornitoreAttuale') || null, Number.isFinite(consumo) && consumo > 0 ? consumo : null, now, now).lastInsertRowid);
          }
        }
      }

      // Pratica (se c'è almeno il fornitore)
      const supplierName = get(r, 'ctSupplier');
      if (supplierName) {
        const sup = supplierByName(supplierName);
        const signDate = toIsoDate(get(r, 'ctSignDate'));
        const activationDate = toIsoDate(get(r, 'ctActivationDate'));
        const duration = Number(get(r, 'ctDurationMonths')) || null;
        let expiryDate = toIsoDate(get(r, 'ctExpiryDate'));
        if (!expiryDate && activationDate && duration) expiryDate = addMonthsIso(activationDate, duration);
        const crm = get(r, 'ctCode') || null;
        const dup = crm && clientId > 0 ? sqlite.prepare('SELECT id FROM contracts WHERE client_id = ? AND crm_contract_code = ?').get(clientId, crm) : undefined;
        if (dup) details.push(`pratica ${crm} già presente`);
        else {
          sum.contracts++;
          details.push(`pratica ${sup?.name || supplierName}${expiryDate ? ` scad. ${expiryDate}` : ''}`);
          if (!o.dryRun) {
            sqlite.prepare(
              `INSERT INTO contracts (client_id, supply_point_id, assigned_agent_id, supplier_id, supplier_name, mandate_id, mandate_channel,
                 commodity, operation_type, offer_name, status, sign_date, activation_date, duration_months, expiry_date, crm_contract_code,
                 source_section, notes, import_ref, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?, 'SWITCH', ?,?,?,?,?,?,?, 'IMPORT', ?,?,?,?)`
            ).run(
              clientId, spId, o.agentId, sup?.id ?? null, sup?.name || supplierName, mandate?.id ?? null, mandate?.label || 'Importazione',
              commodity, get(r, 'ctOffer') || null, toStatus(get(r, 'ctStatus')), signDate, activationDate, duration, expiryDate, crm,
              get(r, 'ctNotes') || null, ref, now, now
            );
          }
        }
      }
      sum.outcomes.push({ row: rowNo, name, action, detail: details.join(' · ') || 'nessun dato nuovo' });
    });
  };

  if (o.dryRun) run();
  else {
    sqlite.exec('BEGIN');
    try { run(); sqlite.exec('COMMIT'); } catch (e) { sqlite.exec('ROLLBACK'); throw e; }
  }
  return sum;
}
