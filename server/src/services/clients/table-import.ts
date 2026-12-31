// Import universale da Excel / CSV (G1): qualsiasi elenco clienti (export di un portale, di un altro gestionale,
// foglio dell'agente) con abbinamento delle colonne scelto dall'utente. Una riga = un cliente, con utenza e
// pratica facoltative. Prima l'anteprima, poi l'importazione: stesso codice in un'unica transazione, che l'anteprima annulla.
import ExcelJS from 'exceljs';
import { sqlite } from '../../db/connection.js';
import { HttpError } from '../../middleware/auth.js';
import { hiddenSupplier } from '../modules/module-scope.js';
import { resolveContractMandate } from '../suppliers/mandates.js';
import { formatTags, parseTags, TAG_MAX_LENGTH, TAGS_MAX } from '../../../../shared/src/client-tags.js';
import { toPriceType } from '../contracts/price-type.js';
import { getComuniList } from '../../../../shared/src/comuni-belfiore.js';
import { addMonthsIso, cleanCompanyName, ownerFromBusinessName, parseDateFlexible, validateCAP, validateCF, validateIBAN, validatePDR, validatePIVA, validatePOD } from '../../../../shared/src/validators.js';
import { localDayOf } from '../../../../shared/src/local-day.js';
import { portalGroup, withoutUnpaid, withoutWaiting } from '../../../../shared/src/portal-rows.js';
import type { ExportSheet } from '../system/table-export.js';

interface ImportField { key: string; label: string; group: 'Cliente' | 'Fornitura' | 'Pratica'; hints: string[]; /** Sinonimi validi solo se sono tutta l'intestazione */ exact?: string[] }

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
  { key: 'clientTags', label: 'Etichette', group: 'Cliente', hints: ['etichette', 'etichetta', 'tag', 'tags'] },
  { key: 'agentName', label: 'Agente', group: 'Cliente', hints: ['agente', 'assegnatario', 'commerciale', 'consulente'] },
  { key: 'spCode', label: 'POD / PDR', group: 'Fornitura', hints: ['pod', 'pdr', 'pod/pdr', 'pod / pdr', 'pod pdr', 'codice pod', 'codice pdr', 'punto di prelievo', 'punto di fornitura'] },
  { key: 'spCommodity', label: 'Luce o gas', group: 'Fornitura', hints: ['commodity', 'fornitura', 'tipo fornitura', 'servizio', 'vettore'], exact: ['utenza'] },
  { key: 'spConsumo', label: 'Consumo annuo', group: 'Fornitura', hints: ['consumo', 'consumo annuo', 'kwh', 'smc'] },
  { key: 'spFornitoreAttuale', label: 'Fornitore uscente', group: 'Fornitura', hints: ['fornitore uscente', 'fornitore attuale', 'vecchio fornitore'] },
  { key: 'ctSupplier', label: 'Fornitore della pratica', group: 'Pratica', hints: ['fornitore', 'mandante', 'venditore', 'compagnia', 'brand'] },
  { key: 'ctOffer', label: 'Offerta', group: 'Pratica', hints: ['offerta', 'nome offerta', 'prodotto', 'listino'] },
  { key: 'ctPriceType', label: 'Tipo prezzo', group: 'Pratica', hints: ['tipo prezzo', 'tipo di prezzo', 'tipologia prezzo', 'tipo tariffa', 'price type'], exact: ['tipo'] },
  { key: 'ctStatus', label: 'Stato pratica', group: 'Pratica', hints: ['stato', 'stato pratica', 'esito'] },
  { key: 'ctSignDate', label: 'Data firma', group: 'Pratica', hints: ['data firma', 'stipula', 'data contratto', 'data sottoscrizione', 'data inserimento'] },
  { key: 'ctActivationDate', label: 'Data attivazione', group: 'Pratica', hints: ['data attivazione', 'attivazione', 'data inizio fornitura', 'inizio fornitura'] },
  { key: 'ctExpiryDate', label: 'Data scadenza', group: 'Pratica', hints: ['scadenza', 'data scadenza', 'fine fornitura', 'data fine'] },
  { key: 'ctDurationMonths', label: 'Durata (mesi)', group: 'Pratica', hints: ['durata', 'durata mesi', 'durata (m)', 'mesi'] },
  { key: 'ctCode', label: 'Codice pratica / contratto', group: 'Pratica', hints: ['codice contratto', 'id contratto', 'numero contratto', 'codice pratica', 'id pratica', 'cod crm', 'codice crm'] },
  { key: 'ctNotes', label: 'Note pratica', group: 'Pratica', hints: ['note pratica'] }
];
const FIELD_KEYS = new Set(IMPORT_FIELDS.map((f) => f.key));

/** `rowNumbers`: riga del foglio di ogni riga di dati (le righe vuote si saltano ma contano). */
export interface ParsedTable { sheet: string; /** Fogli con dati tra cui scegliere (vuoto per i CSV) */ sheets: string[]; headers: string[]; rows: string[][]; rowNumbers: number[] }
interface GridRow { n: number; cells: string[] }
const MAX_ROWS = 5000;

/** Nome senza l'ordine delle parole ("ROSSI MARIO" = "Mario Rossi"): solo per l'avviso di omonimia, mai per scegliere la scheda. */
const anyOrder = (name: string) => norm(name).split(/[\s,]+/).filter(Boolean).sort().join(' ');
export const norm = (s: string) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[_\-.]+/g, ' ').replace(/\s+/g, ' ').trim();

function cellText(v: ExcelJS.CellValue): string {
  if (v == null) return '';
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  // Virgola decimale come nel testo italiano: il punto si leggerebbe come separatore delle migliaia
  if (typeof v === 'number') return String(v).replace('.', ',');
  if (typeof v === 'object') {
    if ('text' in v && v.text) return cellText(v.text as ExcelJS.CellValue);
    if ('result' in v) return cellText(v.result as ExcelJS.CellValue);
    if ('richText' in v && Array.isArray(v.richText)) return v.richText.map((r) => r.text).join('');
    if ('hyperlink' in v) return String((v as { hyperlink: string }).hyperlink).replace(/^mailto:/i, '');
    return '';
  }
  return String(v).trim();
}

function parseCsv(text: string): GridRow[] {
  const first = text.split(/\r?\n/, 1)[0] || '';
  const sep = (first.match(/;/g) || []).length >= (first.match(/,/g) || []).length ? ';' : ',';
  const rows: GridRow[] = [];
  let n = 1;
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
      if (row.some((c) => c)) rows.push({ n, cells: row });
      n++;
      row = [];
    } else cur += ch;
  }
  row.push(cur.trim());
  if (row.some((c) => c)) rows.push({ n, cells: row });
  return rows;
}

/**
 * Legge il foglio chiesto, altrimenti il primo con dati (o il CSV): intestazioni = prima riga non vuota.
 * Se il foglio non va bene, l'errore porta `sheet` e `sheets`: la pagina può farne scegliere un altro.
 */
export async function parseTable(buf: Buffer, fileName: string, wanted = ''): Promise<ParsedTable> {
  let sheet = 'CSV';
  let sheets: string[] = [];
  let grid: GridRow[];
  const csv = /\.(csv|txt)$/i.test(fileName);
  if (csv) {
    let text = buf.toString('utf8');
    if (text.includes('\uFFFD')) text = buf.toString('latin1');
    grid = parseCsv(text.replace(/^\uFEFF/, ''));
  } else if (/\.xlsx$/i.test(fileName)) {
    const wb = new ExcelJS.Workbook();
    try { await wb.xlsx.load(buf as unknown as ArrayBuffer); } catch { throw new HttpError(400, 'File Excel non leggibile: salvarlo di nuovo come .xlsx'); }
    const withData = wb.worksheets.filter((w) => w.actualRowCount > 1);
    sheets = withData.map((w) => w.name);
    // Nel modello scaricabile i dati sono nel foglio «Dati»: lo preferiamo a «Istruzioni» o «Esempi»
    const preferred = withData.find((w) => w.name === 'Dati');
    const ws = wanted ? wb.worksheets.find((w) => w.name === wanted) : preferred || withData[0] || wb.worksheets[0];
    if (!ws) throw new HttpError(400, wanted ? `Il file non contiene il foglio «${wanted}»` : 'Il file non contiene fogli');
    sheet = ws.name;
    grid = [];
    const width = ws.columnCount;
    ws.eachRow({ includeEmpty: false }, (r, n) => {
      const out: string[] = [];
      for (let c = 1; c <= width; c++) out.push(cellText(r.getCell(c).value));
      if (out.some((x) => x)) grid.push({ n, cells: out });
    });
  } else {
    throw new HttpError(400, 'Formato non supportato: usare .xlsx o .csv (i vecchi .xls vanno salvati come .xlsx)');
  }
  const choice = sheets.length ? { sheet, sheets } : undefined;
  // Di un file Excel si legge un foglio solo: il messaggio parla del foglio
  if (grid.length < 2) throw new HttpError(400, csv ? 'Il file non contiene righe di dati sotto le intestazioni' : 'Il foglio non contiene righe di dati sotto le intestazioni', choice);
  if (grid.length - 1 > MAX_ROWS) {
    throw new HttpError(400, csv
      ? `Il file ha ${grid.length - 1} righe di dati: il massimo è ${MAX_ROWS} per volta, dividerlo in più file`
      : `Il foglio ha ${grid.length - 1} righe di dati: il massimo è ${MAX_ROWS} per volta, dividerlo in più file`, choice);
  }
  const headers = grid[0].cells.map((h, i) => h || `Colonna ${i + 1}`);
  const data = grid.slice(1);
  return { sheet, sheets, headers, rows: data.map((r) => headers.map((_, i) => (r.cells[i] ?? '').trim())), rowNumbers: data.map((r) => r.n) };
}

/** Abbinamento proposto: prima l'etichetta esatta del modello, poi i sinonimi esatti, infine quelli parziali (quelli di 4 lettere solo come parola intera: "prov" non è "provvigione"). */
export function suggestMapping(headers: string[], rows: string[][] = [], fields: Array<Pick<ImportField, 'key' | 'hints' | 'exact'> & { label?: string }> = IMPORT_FIELDS): Record<string, number> {
  const out: Record<string, number> = {};
  const used = new Set<number>();
  for (const pass of ['label', 'exact', 'partial'] as const) {
    for (const f of fields) {
      if (out[f.key] !== undefined) continue;
      const idx = headers.findIndex((h, i) => {
        if (used.has(i)) return false;
        const n = norm(h);
        if (pass === 'label') return Boolean(f.label) && n === norm(f.label!);
        if (pass === 'exact') return Boolean(f.exact?.includes(n)) || f.hints.some((x) => n === norm(x));
        return f.hints.some((x) => (norm(x).length > 4 ? n.includes(norm(x)) : norm(x).length === 4 && words(h).includes(norm(x))));
      });
      // "Tipo" da solo (come nelle nostre esportazioni) può essere altro, per esempio privato o azienda: valgono i dati
      if (idx >= 0 && f.key === 'ctPriceType' && norm(headers[idx]) === 'tipo' && !rows.some((r) => toPriceType(r[idx] ?? ''))) continue;
      if (idx >= 0) { out[f.key] = idx; used.add(idx); }
    }
  }
  return out;
}

const TEMPLATE_INSTRUCTIONS: Record<string, { required: string; format: string; values: string }> = {
  displayName: { required: 'Almeno uno tra Nome, Cognome, CF o P.IVA', format: 'Testo', values: 'Se compilato ha la precedenza su Cognome + Nome' },
  cognome: { required: 'Alternativo a Nome completo', format: 'Testo', values: 'Usato insieme a Nome (e come cognome del referente per le aziende)' },
  nome: { required: 'Alternativo a Nome completo', format: 'Testo', values: 'Usato insieme a Cognome (e come nome del referente per le aziende)' },
  codiceFiscale: { required: 'Alternativo al nome (consigliato)', format: '16 caratteri (o 11 cifre P.IVA)', values: 'Usato per riconoscere clienti già presenti; eventuali errori di controllo vengono segnalati' },
  partitaIva: { required: 'Alternativo al nome (consigliato)', format: '11 cifre (eventuale prefisso IT)', values: 'Gli zeri iniziali persi da Excel sono ripristinati se validi; implica azienda se tipo vuoto' },
  clientType: { required: 'Facoltativo', format: 'Testo', values: 'privato, azienda, condominio (riconosce anche domestico, business, impresa, PMI). Se vuoto si deduce da P.IVA o nome' },
  email: { required: 'Facoltativo', format: 'Indirizzo email', values: 'Es. nome@example.com' },
  pec: { required: 'Facoltativo', format: 'Indirizzo PEC', values: 'Es. nome@example.com' },
  cellulare: { required: 'Facoltativo', format: 'Telefono', values: 'Numero di cellulare del cliente' },
  telefonoFisso: { required: 'Facoltativo', format: 'Telefono', values: 'Salvato come telefono fisso (privato/condominio) o aziendale (azienda)' },
  residenzaVia: { required: 'Facoltativo', format: 'Testo', values: 'Via o piazza di residenza o sede' },
  residenzaCiv: { required: 'Facoltativo', format: 'Testo', values: 'Numero civico (es. 12 o 12/A)' },
  residenzaCap: { required: 'Facoltativo', format: '5 cifre', values: 'Gli zeri iniziali persi da Excel (3-4 cifre) vengono ripristinati' },
  residenzaComune: { required: 'Facoltativo', format: 'Testo', values: 'Nome del comune di residenza o sede' },
  residenzaProv: { required: 'Facoltativo', format: 'Sigla 2 lettere o nome', values: 'Es. MI, RM, MN oppure Milano, Roma (anche tra parentesi)' },
  iban: { required: 'Facoltativo', format: 'IBAN (spazi ammessi)', values: 'Verificato secondo lo standard IBAN; se non valido viene salvato nelle note' },
  clientNotes: { required: 'Facoltativo', format: 'Testo', values: 'Note libere sulla scheda cliente' },
  clientTags: { required: 'Facoltativo', format: 'Testo', values: `Più etichette separate da virgola o punto e virgola (massimo ${TAGS_MAX}, ${TAG_MAX_LENGTH} caratteri ciascuna)` },
  agentName: { required: 'Facoltativo', format: 'Nome, email o username', values: 'Usato solo da chi può assegnare clienti ad altri utenti; deve corrispondere a un utente attivo' },
  spCode: { required: 'Facoltativo (crea fornitura)', format: 'POD o PDR', values: 'POD: IT + 3 cifre + E + 8 cifre (IT002E ammette 7 cifre + 1 lettera). PDR: 14 cifre (zeri iniziali ripristinati se 11-13 cifre)' },
  spCommodity: { required: 'Facoltativo', format: 'Testo', values: 'luce, gas, dual (anche elettrico, metano, luce e gas). Con POD/PDR la fornitura si deduce dal codice; dual vale solo senza POD/PDR' },
  spConsumo: { required: 'Facoltativo', format: 'Numero positivo', values: 'Virgola decimale italiana e suffissi kWh/Smc ammessi (es. 2.700 kWh)' },
  spFornitoreAttuale: { required: 'Facoltativo', format: 'Testo', values: 'Fornitore attuale o uscente della fornitura' },
  ctSupplier: { required: 'Obbligatorio per creare la pratica', format: 'Testo', values: 'Abbinato al catalogo fornitori se riconosciuto, altrimenti salvato come testo' },
  ctOffer: { required: 'Facoltativo', format: 'Testo', values: 'Nome commerciale dell\'offerta' },
  ctPriceType: { required: 'Facoltativo', format: 'Testo', values: 'FIX (fisso), VAR (variabile/indicizzato), MISTA (ibrido), TUTELA, STG (tutele graduali). Predefinito: FIX' },
  ctStatus: { required: 'Facoltativo', format: 'Testo', values: 'Firmato (predefinito), In lavorazione, Attivo, Da fatturare, Pagato, Scaduto, Chiuso, Superato, KO (stornato = KO)' },
  ctSignDate: { required: 'Facoltativo', format: 'GG/MM/AAAA o AAAA-MM-GG', values: 'Accetta anche celle data Excel' },
  ctActivationDate: { required: 'Facoltativo', format: 'GG/MM/AAAA o AAAA-MM-GG', values: 'Accetta anche celle data Excel; usata con Durata per calcolare la scadenza se vuota' },
  ctExpiryDate: { required: 'Facoltativo', format: 'GG/MM/AAAA o AAAA-MM-GG', values: 'Se vuota e sono presenti Data attivazione e Durata, viene calcolata in automatico' },
  ctDurationMonths: { required: 'Facoltativo', format: 'Intero positivo (mesi)', values: 'Es. 12 o 24 (suffisso «mesi» ammesso)' },
  ctCode: { required: 'Facoltativo', format: 'Testo', values: 'Codice esterno o CRM della pratica: evita duplicati reimportando lo stesso file' },
  ctNotes: { required: 'Facoltativo', format: 'Testo', values: 'Note libere sulla pratica' }
};

/** Modello Excel scaricabile a 3 fogli: «Dati» vuoto da compilare, «Istruzioni» per ogni colonna ed «Esempi» con righe inventate. */
export function buildImportTemplateSheets(): ExportSheet[] {
  const dataColumns = IMPORT_FIELDS.map((f) => ({
    key: f.key,
    label: f.label,
    width: Math.max(18, Math.min(34, f.label.length + 4))
  }));
  const instructions = IMPORT_FIELDS.map((f) => {
    const info = TEMPLATE_INSTRUCTIONS[f.key];
    return {
      column: f.label,
      group: f.group,
      required: info?.required ?? 'Facoltativo',
      format: info?.format ?? 'Testo',
      values: info?.values ?? ''
    };
  });
  const examples: Array<Record<string, string>> = [
    {
      displayName: 'ROSSI MARIO', cognome: 'ROSSI', nome: 'MARIO', codiceFiscale: 'RSSMRA80A01H501U', partitaIva: '',
      clientType: 'privato', email: 'mario.rossi@example.com', pec: '', cellulare: '3330001122', telefonoFisso: '0600001122',
      residenzaVia: 'Via Roma', residenzaCiv: '10', residenzaCap: '00100', residenzaComune: 'Roma', residenzaProv: 'RM',
      iban: 'IT60X0542811101000000123456', clientNotes: 'Cliente privato luce', clientTags: 'Casa, Referral', agentName: '',
      spCode: 'IT001E12345678', spCommodity: 'luce', spConsumo: '2700', spFornitoreAttuale: 'Fornitore Esempio',
      ctSupplier: 'Fornitore Alfa', ctOffer: 'Offerta Fissa Casa', ctPriceType: 'FIX', ctStatus: 'Attivo',
      ctSignDate: '15/01/2026', ctActivationDate: '01/03/2026', ctExpiryDate: '28/02/2027', ctDurationMonths: '12',
      ctCode: 'PRAT-ES-001', ctNotes: 'Riga di esempio privato luce'
    },
    {
      displayName: 'OFFICINA VERDI SRL', cognome: '', nome: '', codiceFiscale: '', partitaIva: '12345678903',
      clientType: 'azienda', email: 'officina.verdi@example.com', pec: 'officina.verdi.pec@example.com', cellulare: '3470003344', telefonoFisso: '0200003344',
      residenzaVia: 'Corso Milano', residenzaCiv: '25/A', residenzaCap: '20100', residenzaComune: 'Milano', residenzaProv: 'MI',
      iban: '', clientNotes: 'Cliente azienda gas', clientTags: 'Officine', agentName: '',
      spCode: '00881234567890', spCommodity: 'gas', spConsumo: '1800', spFornitoreAttuale: 'Fornitore Precedente',
      ctSupplier: 'Fornitore Beta', ctOffer: 'Offerta Variabile Impresa', ctPriceType: 'VAR', ctStatus: 'In lavorazione',
      ctSignDate: '10/02/2026', ctActivationDate: '01/04/2026', ctExpiryDate: '', ctDurationMonths: '24',
      ctCode: 'PRAT-ES-002', ctNotes: 'Scadenza calcolata da attivazione + durata'
    },
    {
      displayName: 'BIANCHI LUISA', cognome: 'BIANCHI', nome: 'LUISA', codiceFiscale: 'BNCLSU85M41F205A', partitaIva: '',
      clientType: 'privato', email: 'luisa.bianchi@example.com', pec: '', cellulare: '3200005566', telefonoFisso: '',
      residenzaVia: 'Viale delle Alpi', residenzaCiv: '4', residenzaCap: '46100', residenzaComune: 'Mantova', residenzaProv: 'MN',
      iban: '', clientNotes: 'Solo anagrafica senza fornitura', clientTags: '', agentName: '',
      spCode: '', spCommodity: '', spConsumo: '', spFornitoreAttuale: '',
      ctSupplier: '', ctOffer: '', ctPriceType: '', ctStatus: '',
      ctSignDate: '', ctActivationDate: '', ctExpiryDate: '', ctDurationMonths: '',
      ctCode: '', ctNotes: ''
    }
  ];
  return [
    { name: 'Dati', columns: dataColumns, rows: [] },
    {
      name: 'Istruzioni',
      columns: [
        { key: 'column', label: 'Colonna', width: 32 },
        { key: 'group', label: 'Sezione', width: 14 },
        { key: 'required', label: 'Obbligatorio', width: 30 },
        { key: 'format', label: 'Formato', width: 30 },
        { key: 'values', label: 'Valori ammessi / note', width: 64 }
      ],
      rows: instructions
    },
    { name: 'Esempi', columns: dataColumns, rows: examples }
  ];
}

/** Rifiuta un abbinamento con campi o colonne che non esistono. */
export function checkMapping(mapping: Record<string, number>, keys: Set<string>, headers: string[]): void {
  for (const [k, i] of Object.entries(mapping)) {
    if (!keys.has(k)) throw new HttpError(400, `Campo sconosciuto: ${k}`);
    if (!Number.isInteger(i) || i < 0 || i >= headers.length) throw new HttpError(400, `Colonna non valida per ${k}`);
  }
}

// ---- conversione dei valori -------------------------------------------------------------------

/** Scritture usate al posto di un dato mancante: valgono come cella vuota ("NA" no: è la provincia di Napoli). */
const MISSING_RE = /^(?:-+|\.+|\/+|\?+|x{3,}|n\.d\.?|n\/d|nd|n\.a\.?|n\/a|#n\/[ad]|null|none|nan|assente|nessuno|non disponibile|non presente|sconosciut[oa])$/i;
/** Testo di una cella, vuoto se dice solo che il dato manca. */
export const filled = (v: string | undefined): string => { const s = (v ?? '').trim(); return MISSING_RE.test(s) ? '' : s; };

/** Date: 2026-03-01, 01/03/2026, 1-3-26 (anche con l'ora), numero seriale Excel. Una data che non esiste non vale. */
export function toIsoDate(v: string): string | null {
  const s = v.trim().replace(/[T\s]+\d{1,2}:\d{2}.*$/, '');
  if (!s) return null;
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(s);
  if (m) return parseDateFlexible(`${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`)?.iso ?? null;
  m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2}|\d{4})$/.exec(s);
  if (m) return parseDateFlexible(`${m[1]}/${m[2]}/${m[3].length === 2 ? `20${m[3]}` : m[3]}`)?.iso ?? null;
  if (/^\d{5}([.,]\d+)?$/.test(s)) {
    const d = new Date(Date.UTC(1899, 11, 30) + Math.floor(Number(s.replace(',', '.'))) * 86400000);
    return d.toISOString().slice(0, 10);
  }
  return null;
}

/** Numero con i decimali all'italiana o con il punto: "2.700", "2.700,5", "2700,5", "2700.5", "-45,50". null se non è un numero. */
function toNumber(v: string): number | null {
  let s = v;
  if (/,\d{3}\.\d+$/.test(s)) s = s.replace(/,/g, '');
  else if (s.includes(',') || /^-?\d{1,3}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, '').replace(',', '.');
  return /^-?\d+(\.\d+)?$/.test(s) ? Number(s) : null;
}

/** Consumo, anche con l'unità ("2.700 kWh/anno"). null se non è un numero maggiore di zero. */
export function toConsumption(v: string): number | null {
  const n = toNumber(v.replace(/\s|kwh|smc|mc|m3|\/?ann[oi]|annui/gi, ''));
  return n !== null && n > 0 ? n : null;
}

/** Importo al centesimo, anche con il simbolo dell'euro e negativo (storni). null se non si legge o se è un altro numero (telefono, codice). */
export function toAmount(v: string): number | null {
  const n = toNumber(v.replace(/\s|€|eur(o|\b)/gi, ''));
  return n === null || Math.abs(n) >= 1e9 ? null : Math.round(n * 100) / 100;
}

/** Province il cui nome non è anche quello di un comune. */
const PROVINCES: Record<string, string> = {
  'reggio calabria': 'RC', 'reggio emilia': 'RE', 'forli cesena': 'FC', 'monza e brianza': 'MB', 'monza e della brianza': 'MB', 'monza brianza': 'MB',
  'massa carrara': 'MS', 'pesaro e urbino': 'PU', 'pesaro urbino': 'PU', 'verbano cusio ossola': 'VB', 'barletta andria trani': 'BT',
  'valle d aosta': 'AO', bolzano: 'BZ', 'sud sardegna': 'SU'
};
let provinceOfComune: Map<string, string> | null = null;

/** Sigla della provincia da "CT", "(CT)" o "Catania"; null se non si riconosce. */
export function toProvince(v: string): string | null {
  const s = v.replace(/[()]/g, '').trim();
  if (/^[a-z]{2}$/i.test(s)) return s.toUpperCase();
  const key = norm(s.replace(/['’]/g, ' ')).replace(/^provincia (di |del |della )?/, '');
  provinceOfComune ??= new Map(getComuniList().map((c) => [norm(c.nome.replace(/['’]/g, ' ')), c.prov]));
  return PROVINCES[key] || provinceOfComune.get(key) || null;
}

export function toCommodity(v: string, code: string): 'LUCE' | 'GAS' {
  // Il codice dice già la fornitura; la colonna serve quando manca
  if (/^IT\d{3}E/i.test(code)) return 'LUCE';
  if (/^\d{14}$/.test(code)) return 'GAS';
  return /gas|pdr|metano/.test(norm(v)) ? 'GAS' : 'LUCE';
}
/** Fornitura unica luce e gas: "DUAL", "luce e gas", "Luce+Gas". */
export const isDual = (v: string) => /\bdual\b|(luce|elettric|energia).*gas|gas.*(luce|elettric|energia)/.test(norm(v));

/** Dal caso più particolare al più generico: "in attivazione" non è ancora attivo, "non attivo" non è attivo. */
const STATUS_WORDS: Array<[RegExp, string | null]> = [
  [/disattiv/, 'CHIUSO'],
  [/\bnon\b/, null],
  [/fattur|da pagare|attesa (di )?pagament/, 'DA_FATTURARE'],
  [/pagat/, 'PAGATO'],
  [/\bko\b|annulla[tm]|respint|scartat|rifiut|recess|ripensament/, 'KO'],
  [/da attivar|in attivazion|attesa|attivazione in corso/, 'IN_LAVORAZIONE'],
  [/superat|sostituit/, 'SUPERATO'],
  [/scadut/, 'SCADUTO'],
  [/cessat|chius|disdett/, 'CHIUSO'],
  [/attiv|in fornitura|switch ok|completat/, 'ATTIVO'],
  [/caricat|inserit|lavorazion|sospes|accettat/, 'IN_LAVORAZIONE'],
  [/firmat|nuov|bozz/, 'FIRMATO']
];
/** Stato della pratica; null se scritto in un modo che non si riconosce. */
export function toStatus(v: string): string | null {
  const n = norm(v);
  if (!n) return 'FIRMATO';
  // Una provvigione stornata chiude male la pratica, anche se lo stato dice anche «pagato»
  if (portalGroup(n) === 'storno') return 'KO';
  // «Non pagato» non dice pagato, «periodo di recesso» non dice recesso: conta il resto del testo e, se non dice altro,
  // la pratica è ancora in lavorazione
  const { unpaid, rest: paidWords } = withoutUnpaid(n);
  const { waiting, rest } = withoutWaiting(paidWords);
  const found = STATUS_WORDS.find(([re]) => re.test(rest));
  return found ? found[1] : waiting || (unpaid && !rest) ? 'IN_LAVORAZIONE' : null;
}

/** Tipo cliente indicato dalla riga (colonna, forma societaria nel nome o P.IVA); null se non si capisce. */
function toClientType(v: string, piva: string, name: string): 'PRIVATE' | 'BUSINESS' | 'CONDOMINIUM' | null {
  const n = norm(v);
  if (/condomin/.test(n)) return 'CONDOMINIUM';
  if (/business|aziend|societ|impresa|p iva|piva|altri usi|micro|pmi|non domestic|non residenz/.test(n)) return 'BUSINESS';
  if (/privat|domestic|residenz|consumer|famigl/.test(n)) return 'PRIVATE';
  if (/^cond(ominio|\.)?\s/i.test(name)) return 'CONDOMINIUM';
  if (piva) return 'BUSINESS';
  if (/\b(s\.?r\.?l|s\.?p\.?a|s\.?n\.?c|s\.?a\.?s|srls|coop)\b/i.test(name)) return 'BUSINESS';
  return null;
}

/** Codice fiscale nella forma giusta (la cifra di controllo si segnala a parte); null se la scrittura non può esserlo. */
export function readTaxCode(v: string): string | null {
  const s = v.toUpperCase().replace(/\s/g, '');
  if (/^[A-Z]{6}[0-9LMNPQRSTUV]{2}[A-EHLMPRST][0-9LMNPQRSTUV]{2}[A-Z][0-9LMNPQRSTUV]{3}[A-Z]$/.test(s)) return s;
  return readVatNumber(s);
}
/** Partita IVA di 11 cifre; Excel toglie gli zeri iniziali: si rimettono se il numero torna valido. */
export function readVatNumber(v: string): string | null {
  const s = v.toUpperCase().replace(/[\s.]/g, '').replace(/^IT/, '');
  if (/^\d{11}$/.test(s)) return /^0+$/.test(s) ? null : s;
  if (/^\d{7,10}$/.test(s) && validatePIVA(s.padStart(11, '0')).ok) return s.padStart(11, '0');
  return null;
}
/** POD o PDR; un PDR salvato come numero perde gli zeri iniziali. */
export function readSupplyCode(v: string): string | null {
  const s = v.toUpperCase().replace(/\s/g, '');
  if (/^\d{11,13}$/.test(s)) return s.padStart(14, '0');
  return s && (validatePOD(s) || validatePDR(s)) ? s : null;
}

/** Parole che non distinguono un fornitore dall'altro. */
const COMMON_WORDS = new Set(['energia', 'energy', 'energie', 'luce', 'gas', 'power', 'italia', 'servizi', 'gruppo', 'group', 'mercato', 'libero', 'spa', 'srl', 'srls', 's', 'p', 'a', 'r', 'l', 'e', 'di', 'del', 'della', 'il', 'la', 'the']);
const words = (v: string) => norm(v).split(/[^a-z0-9]+/).filter(Boolean);

/** Fornitore del catalogo dal nome scritto nel file: nome uguale, oppure la sua prima parola distintiva intera. Due candidati alla pari: nessuno. */
export function matchSupplier<T extends { name: string }>(suppliers: T[], name: string): T | null {
  const n = norm(name);
  if (!n) return null;
  const same = suppliers.find((s) => norm(s.name) === n);
  if (same) return same;
  const written = new Set(words(name));
  const found = suppliers.flatMap((s) => {
    const own = words(s.name);
    const first = own.find((w) => !COMMON_WORDS.has(w));
    if (!first || !written.has(first)) return [];
    return [{ s, score: own.filter((w) => written.has(w)).length - own.filter((w) => !written.has(w)).length / 10 }];
  }).sort((a, b) => b.score - a.score);
  return found.length && found[0].score !== found[1]?.score ? found[0].s : null;
}

// ---- importazione ---------------------------------------------------------------------------------

interface ImportOptions {
  mapping: Record<string, number>;
  agentId: number;
  /** True per chi può assegnare righe a qualsiasi agente attivo tramite la colonna Agente. */
  canAssignAny?: boolean;
  mandateId?: number | null;
  /** Se un cliente esiste già (stesso CF / P.IVA / POD tra i clienti dell'agente): aggiungere utenza e pratica a quella scheda */
  mergeExisting: boolean;
  dryRun: boolean;
  userId: number;
  userName: string;
  fileName: string;
}

interface RowOutcome { row: number; name: string; action: 'nuovo' | 'esistente' | 'saltata'; detail: string; /** Da controllare: la riga è stata importata lo stesso */ warnings?: string[] }
interface ImportSummary {
  rows: number; newClients: number; existingClients: number; supplyPoints: number; contracts: number; skipped: number;
  outcomes: RowOutcome[];
}

export function importTable(table: ParsedTable, o: ImportOptions): ImportSummary {
  checkMapping(o.mapping, FIELD_KEYS, table.headers);
  const m = o.mapping;
  if (m.displayName === undefined && m.cognome === undefined && m.codiceFiscale === undefined && m.partitaIva === undefined) {
    throw new HttpError(400, 'Abbinare almeno una colonna con il nome del cliente (o cognome, codice fiscale, P.IVA)');
  }
  const mandate = o.mandateId ? resolveContractMandate(o.mandateId, o.agentId) : null;
  const suppliers = sqlite.prepare('SELECT id, name FROM suppliers').all() as Array<{ id: number; name: string }>;

  // Colonna Agente, solo per chi può assegnare ad altri: nome utente, email o nome di una sola persona attiva
  const agentIds = new Map<string, Set<number>>();
  if (o.canAssignAny) {
    for (const u of sqlite.prepare('SELECT id, full_name, username, email FROM users WHERE active = 1').all() as Array<{ id: number; full_name: string; username: string | null; email: string | null }>) {
      for (const k of [u.username, u.email, u.full_name]) if (k?.trim()) agentIds.set(k.trim().toLowerCase(), (agentIds.get(k.trim().toLowerCase()) ?? new Set()).add(u.id));
    }
  }

  const get = (r: string[], k: string) => filled(m[k] === undefined ? '' : r[m[k]]);
  const sum: ImportSummary = { rows: table.rows.length, newClients: 0, existingClients: 0, supplyPoints: 0, contracts: 0, skipped: 0, outcomes: [] };
  const now = new Date().toISOString();
  const today = localDayOf(now);
  const ref = `import:${o.fileName}:${today}`;
  const isPersonCf = (v: string) => /^[A-Z0-9]{16}$/.test(v);

  interface PortfolioState {
    createdByKey: Map<string, number>;
    uncoded: Map<string, number[]>;
    usedNames: Map<string, number | null>;
    usedWords: Map<string, number | null>;
  }
  const portfolios = new Map<number, PortfolioState>();
  const matched = new Set<number>();
  const portfolioOf = (agentId: number): PortfolioState => {
    const existing = portfolios.get(agentId);
    if (existing) return existing;
    const state: PortfolioState = { createdByKey: new Map(), uncoded: new Map(), usedNames: new Map(), usedWords: new Map() };
    for (const x of sqlite.prepare("SELECT id, display_name as name, COALESCE(codice_fiscale, '') = '' AND COALESCE(partita_iva, '') = '' as uncoded FROM clients WHERE assigned_agent_id = ?").all(agentId) as Array<{ id: number; name: string; uncoded: number }>) {
      state.usedNames.set(norm(x.name), null);
      state.usedWords.set(anyOrder(x.name), null);
      if (x.uncoded) state.uncoded.set(norm(x.name), [...(state.uncoded.get(norm(x.name)) || []), x.id]);
    }
    portfolios.set(agentId, state);
    return state;
  };

  // Una persona può avere una scheda privata e una aziendale con lo stesso codice fiscale: se la riga dice il tipo
  // si usa la scheda di quel tipo. Il POD/PDR già su una delle due schede ha la precedenza (niente utenze doppie).
  const findExisting = (agentId: number, cf: string, piva: string, code: string, type: string | null): number | null => {
    let otherCard = false;
    if (cf) {
      const cards = sqlite.prepare("SELECT id, client_type = 'PRIVATE' as priv FROM clients WHERE assigned_agent_id = ? AND UPPER(codice_fiscale) = ? ORDER BY priv DESC, id")
        .all(agentId, cf) as Array<{ id: number; priv: number }>;
      const same = cards.find((x) => !type || !isPersonCf(cf) || Boolean(x.priv) === (type === 'PRIVATE'));
      if (isPersonCf(cf) && code) {
        const withCode = cards.filter((x) => sqlite.prepare('SELECT 1 FROM supply_points WHERE client_id = ? AND UPPER(code) = ?').get(x.id, code));
        if (withCode.length) return (withCode.find((x) => x === same) || withCode[0]).id;
      }
      if (same) return same.id;
      otherCard = cards.length > 0;
    }
    if (piva) { const r = sqlite.prepare('SELECT id FROM clients WHERE assigned_agent_id = ? AND partita_iva = ? LIMIT 1').get(agentId, piva) as { id: number } | undefined; if (r) return r.id; }
    if (code && !otherCard) { const r = sqlite.prepare('SELECT c.id FROM supply_points sp JOIN clients c ON c.id = sp.client_id WHERE c.assigned_agent_id = ? AND UPPER(sp.code) = ? LIMIT 1').get(agentId, code) as { id: number } | undefined; if (r) return r.id; }
    return null;
  };

  const savedWithCode = sqlite.prepare('SELECT 1 FROM supply_points sp JOIN clients c ON c.id = sp.client_id WHERE c.assigned_agent_id = ? AND UPPER(c.codice_fiscale) = ? AND UPPER(sp.code) = ?');
  const savedPrivate = sqlite.prepare("SELECT 1 FROM clients WHERE assigned_agent_id = ? AND UPPER(codice_fiscale) = ? AND client_type = 'PRIVATE'");

  const run = () => {
    table.rows.forEach((r, i) => {
      const rowNo = table.rowNumbers[i];
      const details: string[] = [];
      const warnings: string[] = [];
      let rowAgentId = o.agentId;
      const rawAgent = get(r, 'agentName');
      if (o.canAssignAny && rawAgent) {
        const found = agentIds.get(rawAgent.trim().toLowerCase());
        if (found?.size === 1) [rowAgentId] = found;
        else warnings.push(`Agente «${rawAgent}» non trovato: assegnato all'agente predefinito`);
      }
      const { createdByKey, uncoded, usedNames, usedWords } = portfolioOf(rowAgentId);
      // Valori che non si possono salvare al loro posto: detti nell'esito e tenuti nelle note della scheda nuova
      const setAside: string[] = [];
      const read = <T>(k: string, label: string, parse: (v: string) => T | null): T | null => {
        const raw = get(r, k);
        const v = raw ? parse(raw) : null;
        if (raw && v === null) setAside.push(`${label} non valido nel file: ${raw}`);
        return v;
      };
      const cognome = get(r, 'cognome');
      const nome = get(r, 'nome');
      const cf = read('codiceFiscale', 'Codice fiscale', readTaxCode) || '';
      const piva = read('partitaIva', 'P.IVA', readVatNumber) || '';
      let name = get(r, 'displayName') || [cognome, nome].filter(Boolean).join(' ');
      const code = read('spCode', 'POD/PDR', readSupplyCode) || '';
      if (cf && !(cf.length === 11 ? validatePIVA(cf).ok : validateCF(cf).ok)) details.push('codice fiscale da controllare');
      if (piva && !validatePIVA(piva).ok) details.push('P.IVA da controllare');
      if (!name) name = cf || piva;
      if (!name) { sum.skipped++; sum.outcomes.push({ row: rowNo, name: '—', action: 'saltata', detail: 'riga senza nome, codice fiscale o P.IVA' }); return; }

      const key = cf || piva || norm(name);
      const nameOnly = !cf && !piva && !code;
      const rowType = toClientType(get(r, 'clientType'), piva, name);
      const person = isPersonCf(cf);
      // Nel file valgono le stesse regole di findExisting
      const fileKeys = (type: string) => (person ? [...(code ? [`${cf}|${code}`] : []), `${cf}|${type}`, ...(piva ? [`${cf}|${piva}`] : [])] : [key]);
      const known = fileKeys(rowType || 'PRIVATE');
      // POD/PDR già su una scheda salvata della persona: vale quella, non la scheda creata da questo file
      if (person && code && !createdByKey.has(`${cf}|${code}`) && savedWithCode.get(rowAgentId, cf, code)) known.length = 0;
      // Riga senza tipo: scheda privata se c'è (nel file o già salvata), altrimenti quella aziendale
      if (known.length && person && !rowType && !savedPrivate.get(rowAgentId, cf)) known.push(`${cf}|BUSINESS`);
      let clientId = known.map((k) => createdByKey.get(k)).find((x) => x !== undefined) ?? null;
      const fromFile = clientId !== null;
      let action: RowOutcome['action'] = 'nuovo';
      if (clientId) action = 'esistente';
      else {
        const sameName = nameOnly ? uncoded.get(norm(name)) || [] : [];
        const byName = sameName.length === 1 ? sameName[0] : null;
        const existing = findExisting(rowAgentId, cf, piva, code, rowType) ?? byName;
        if (existing) {
          if (!o.mergeExisting) { sum.skipped++; sum.outcomes.push({ row: rowNo, name, action: 'saltata', detail: byName ? 'cliente già presente (stesso nome, scheda senza codici)' : 'cliente già presente (stesso CF, P.IVA o POD/PDR)' }); return; }
          clientId = existing; action = 'esistente';
          if (byName) { createdByKey.set(key, existing); details.push('riconosciuto dal nome'); }
          matched.add(existing); sum.existingClients = matched.size;
        }
      }
      if (!clientId) {
        const clientType = rowType || 'PRIVATE';
        sum.newClients++;
        const cap = read('residenzaCap', 'CAP', (v) => { const x = /^\d{3,4}$/.test(v) ? v.padStart(5, '0') : v; return validateCAP(x) ? x : null; });
        const prov = read('residenzaProv', 'Provincia', toProvince);
        const iban = read('iban', 'IBAN', (v) => validateIBAN(v).normalized && validateIBAN(v).ok ? validateIBAN(v).normalized! : null);
        // Azienda: la scheda e le PDA leggono il titolare dai campi del legale rappresentante, il fisso dal telefono aziendale
        const isBusiness = clientType === 'BUSINESS';
        const owner = !isBusiness ? null : cognome && nome ? { cognome, nome } : person ? ownerFromBusinessName(name, cf) : null;
        // Etichette oltre i limiti: entrano quelle buone, le altre restano dette nelle note come ogni valore non valido
        const labels = parseTags(get(r, 'clientTags'));
        const kept = labels.filter((t) => t.length <= TAG_MAX_LENGTH).slice(0, TAGS_MAX);
        const left = labels.filter((t) => !kept.includes(t));
        if (left.length) setAside.push(`Etichette non valide nel file: ${left.join(', ')}`);
        const notes = [get(r, 'clientNotes'), ...setAside].filter(Boolean).join('\n') || null;
        clientId = Number(sqlite.prepare(
          `INSERT INTO clients (assigned_agent_id, client_type, display_name, cognome, nome, codice_fiscale, partita_iva, ragione_sociale, rapp_cognome, rapp_nome, rapp_cf,
             email, pec, cellulare, ${clientType === 'PRIVATE' ? 'telefono_fisso' : 'tel_aziendale'}, residenza_via, residenza_civ, residenza_cap, residenza_comune, residenza_prov, iban, notes, tags,
             import_ref, created_at, updated_at, consenso_privacy) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,0)`
        ).run(
          rowAgentId, clientType, name, cognome || null, nome || null, cf || null, piva || null, clientType === 'PRIVATE' ? null : cleanCompanyName(name),
          owner?.cognome ?? null, owner?.nome ?? null, isBusiness && person ? cf : null,
          get(r, 'email') || null, get(r, 'pec') || null, get(r, 'cellulare') || null, get(r, 'telefonoFisso') || null,
          get(r, 'residenzaVia') || null, get(r, 'residenzaCiv') || null, cap, get(r, 'residenzaComune') || null,
          prov, iban,
          notes, formatTags(kept), ref, now, now
        ).lastInsertRowid);
        sqlite.prepare("INSERT INTO timeline_events (client_id, event_date, event_type, title, description, created_by_user_id, created_at) VALUES (?, ?, 'NOTA', ?, ?, ?, ?)")
          .run(clientId, today, 'Scheda creata da importazione', `Importata da ${o.userName} dal file "${o.fileName}" (riga ${rowNo})`, o.userId, now);
        createdByKey.set(person ? `${cf}|${clientType}` : key, clientId);
        details.push('nuova scheda');
        const sameWords = usedWords.get(anyOrder(name));
        const written = usedNames.get(norm(name));
        // Prima il nome scritto uguale, poi le stesse parole in un altro ordine
        const homonym = written !== undefined ? written : sameWords;
        if (nameOnly && homonym !== undefined) {
          if (written !== undefined) {
            warnings.push(homonym === null
              ? 'stesso nome di una scheda già presente: controllare che non sia un doppione'
              : `stesso nome della scheda creata alla riga ${homonym}: controllare che non sia un doppione`);
          } else {
            warnings.push(homonym === null
              ? 'nome con le stesse parole di una scheda già presente: controllare che non sia un doppione'
              : `nome con le stesse parole della scheda creata alla riga ${homonym}: controllare che non sia un doppione`);
          }
        }
        if (written === undefined) usedNames.set(norm(name), rowNo);
        if (sameWords === undefined) usedWords.set(anyOrder(name), rowNo);
      }
      // Codici della riga ricordati per le righe successive della stessa persona
      if (person && (fromFile || action === 'nuovo')) {
        for (const c of [code, piva]) if (c && !createdByKey.has(`${cf}|${c}`)) createdByKey.set(`${cf}|${c}`, clientId);
      }

      // Utenza
      let spId: number | null = null;
      const commodity = toCommodity(get(r, 'spCommodity'), code);
      // Anche un codice non valido può essere già sulla scheda, scritto uguale. Lo stesso codice su luce e gas: vale l'utenza della fornitura giusta
      const writtenCode = code || get(r, 'spCode').toUpperCase().replace(/\s/g, '');
      if (writtenCode) {
        const ex = sqlite.prepare("SELECT id FROM supply_points WHERE client_id = ? AND UPPER(REPLACE(code, ' ', '')) = ? ORDER BY commodity = ? DESC, id").get(clientId, writtenCode, commodity) as { id: number } | undefined;
        if (ex) spId = ex.id;
        else if (code) {
          sum.supplyPoints++;
          details.push(`${commodity} ${code}`);
          const consumo = read('spConsumo', 'Consumo', toConsumption);
          spId = Number(sqlite.prepare(
            'INSERT INTO supply_points (client_id, commodity, code, fornitore_attuale, consumo_annuo, created_at, updated_at) VALUES (?,?,?,?,?,?,?)'
          ).run(clientId, commodity, code, get(r, 'spFornitoreAttuale') || null, consumo, now, now).lastInsertRowid);
        }
      }

      // Pratica (se c'è almeno il fornitore)
      const supplierName = get(r, 'ctSupplier');
      if (supplierName) {
        const sup = matchSupplier(suppliers, supplierName);
        // Il collegamento resta anche se il modulo è spento: senza, lo stesso file caricato di nuovo darebbe pratiche doppie
        const hidden = sup && hiddenSupplier('id', sup.id);
        if (hidden) warnings.push(`il fornitore «${hidden.name}» è del modulo «${hidden.module}», che è spento o non funziona: la pratica ne tiene il nome, per usarlo va acceso il modulo`);
        const asideBefore = setAside.length;
        const signDate = read('ctSignDate', 'Data firma', toIsoDate);
        const activationDate = read('ctActivationDate', 'Data attivazione', toIsoDate);
        const duration = read('ctDurationMonths', 'Durata', (v) => { const n = Number(/^(\d{1,3})(\s*mesi)?$/i.exec(v)?.[1]); return n > 0 ? n : null; });
        let expiryDate = read('ctExpiryDate', 'Data scadenza', toIsoDate);
        if (!expiryDate && activationDate && duration) expiryDate = addMonthsIso(activationDate, duration);
        const crm = get(r, 'ctCode') || null;
        const status = read('ctStatus', 'Stato', toStatus) || 'FIRMATO';
        const priceType = read('ctPriceType', 'Tipo prezzo', toPriceType) || 'FIX';
        const offer = get(r, 'ctOffer') || null;
        const finalName = sup?.name || supplierName;
        // Senza POD/PDR la riga può essere una pratica luce e gas insieme
        const contractCommodity = !spId && isDual(get(r, 'spCommodity')) ? 'DUAL' : commodity;
        // Senza codice pratica è la stessa se coincidono utenza (o nessuna delle due ha un codice), fornitore, offerta e data firma (senza firma: anche attivazione e scadenza, se il file le ha)
        const dup = crm
          ? sqlite.prepare('SELECT id FROM contracts WHERE client_id = ? AND crm_contract_code = ?').get(clientId, crm)
          : sqlite.prepare(
            `SELECT id FROM contracts WHERE client_id = ? AND commodity = ? AND (supply_point_id IS ? OR (? IS NULL AND EXISTS (SELECT 1 FROM supply_points sp WHERE sp.id = supply_point_id AND COALESCE(TRIM(sp.code), '') = '')))
               AND LOWER(supplier_name) = LOWER(?) AND LOWER(COALESCE(offer_name, '')) = LOWER(?)
               AND sign_date IS ? AND (sign_date IS NOT NULL OR (activation_date IS COALESCE(?, activation_date) AND expiry_date IS COALESCE(?, expiry_date)))`
          ).get(clientId, contractCommodity, spId, spId, finalName, offer || '', signDate, activationDate, expiryDate);
        if (dup) details.push(crm ? `pratica ${crm} già presente` : 'pratica già presente');
        else {
          sum.contracts++;
          details.push(`pratica ${finalName}${expiryDate ? ` scad. ${expiryDate}` : ''}`);
          sqlite.prepare(
            `INSERT INTO contracts (client_id, supply_point_id, assigned_agent_id, supplier_id, supplier_name, mandate_id, mandate_channel,
               commodity, operation_type, offer_name, price_type, status, sign_date, activation_date, duration_months, expiry_date, crm_contract_code,
               source_section, notes, import_ref, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?, 'SWITCH', ?,?,?,?,?,?,?,?, 'IMPORT', ?,?,?,?)`
          ).run(
            clientId, spId, rowAgentId, sup?.id ?? null, finalName, rowAgentId === o.agentId ? (mandate?.id ?? null) : null, rowAgentId === o.agentId ? (mandate?.label || 'Importazione') : 'Importazione',
            contractCommodity, offer, priceType, status, signDate, activationDate, duration, expiryDate, crm,
            [get(r, 'ctNotes'), ...setAside.slice(asideBefore)].filter(Boolean).join('\n') || null, ref, now, now
          );
        }
      }
      sum.outcomes.push({ row: rowNo, name, action, detail: [...details, ...setAside].join(' · ') || 'nessun dato nuovo', ...(warnings.length ? { warnings } : {}) });
    });
  };

  // La simulazione scrive come l'importazione vera e poi annulla tutto: i numeri sono gli stessi per costruzione
  sqlite.exec('BEGIN');
  try { run(); sqlite.exec(o.dryRun ? 'ROLLBACK' : 'COMMIT'); } catch (e) { sqlite.exec('ROLLBACK'); throw e; }
  return sum;
}
