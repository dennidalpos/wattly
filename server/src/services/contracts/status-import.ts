/**
 * Aggiorna stati da file: porta nelle pratiche già presenti stato, esito, provvigione e date scritti nell'Excel o nel CSV di un
 * portale qualsiasi. Colonne e stati si abbinano la prima volta e si ricordano per affiliazione, per tutti gli utenti.
 * Non crea né elimina niente: una riga senza una pratica certa si elenca con il motivo.
 */
import { sqlite } from '../../db/connection.js';
import { canAccessAll, HttpError, type AuthUser } from '../../middleware/auth.js';
import { CONTRACT_STATUS_CODES } from '../../../../shared/src/contract-values.js';
import { localDayOf } from '../../../../shared/src/local-day.js';
import { isPayRow, portalGroup } from '../../../../shared/src/portal-rows.js';
import { addMonthsIso } from '../../../../shared/src/validators.js';
import { affiliationChoices, contractOrigin } from '../clients/data-scope.js';
import {
  checkMapping, filled, isDual, matchSupplier, norm, readSupplyCode, readTaxCode, suggestMapping, toAmount, toCommodity, toIsoDate, toStatus, type ParsedTable
} from '../clients/table-import.js';
import { connectorFor } from '../portals/connectors.js';
import { listPortals } from '../portals/portal-accounts.js';
import { affiliationKey, agencyOfKey } from '../suppliers/affiliations.js';

interface StatusField { key: string; label: string; group: 'Per trovare la pratica' | 'Da aggiornare'; hints: string[]; exact?: string[] }

/** Campi che si possono abbinare. L'ordine conta: «Data pagamento provvigione» è una data, non un importo. */
const FIELDS: StatusField[] = [
  { key: 'code', label: 'Codice pratica / contratto', group: 'Per trovare la pratica', hints: ['codice contratto', 'id contratto', 'numero contratto', 'codice pratica', 'id pratica', 'numero pratica', 'codice proposta', 'cod crm', 'codice crm'] },
  { key: 'pod', label: 'POD / PDR', group: 'Per trovare la pratica', hints: ['pod', 'pdr', 'pod/pdr', 'pod / pdr', 'pod pdr', 'codice pod', 'codice pdr', 'punto di prelievo', 'punto di fornitura'] },
  { key: 'supplier', label: 'Fornitore della pratica', group: 'Per trovare la pratica', hints: ['fornitore', 'mandante', 'venditore', 'compagnia', 'brand', 'gestore'] },
  { key: 'commodity', label: 'Luce o gas', group: 'Per trovare la pratica', hints: ['commodity', 'tipo fornitura', 'vettore'], exact: ['utenza', 'fornitura', 'servizio', 'tipologia'] },
  { key: 'taxCode', label: 'Codice fiscale o P.IVA', group: 'Per trovare la pratica', hints: ['codice fiscale', 'cf', 'cod fiscale', 'c.f.', 'codicefiscale', 'cf/p.iva', 'cf / p.iva', 'partita iva', 'p.iva', 'piva', 'p iva', 'partitaiva'] },
  { key: 'name', label: 'Nome del cliente', group: 'Per trovare la pratica', hints: ['nominativo', 'intestatario', 'denominazione', 'nome cliente', 'ragione sociale'], exact: ['cliente', 'nome'] },
  { key: 'signDate', label: 'Data firma', group: 'Per trovare la pratica', hints: ['data firma', 'stipula', 'data contratto', 'data sottoscrizione'] },
  { key: 'status', label: 'Stato', group: 'Da aggiornare', hints: ['stato', 'stato pratica', 'stato contratto'] },
  { key: 'outcome', label: 'Esito o motivo KO', group: 'Da aggiornare', hints: ['esito', 'esito partner', 'motivo ko', 'motivo', 'motivazione', 'causale'] },
  { key: 'activationDate', label: 'Data attivazione', group: 'Da aggiornare', hints: ['data attivazione', 'data inizio fornitura', 'inizio fornitura'], exact: ['attivazione'] },
  { key: 'paymentDate', label: 'Data pagamento', group: 'Da aggiornare', hints: ['data pagamento', 'data liquidazione'], exact: ['pagamento'] },
  { key: 'commission', label: 'Provvigione', group: 'Da aggiornare', hints: ['provvigione', 'provvigioni', 'compenso', 'gettone'] }
];
const FIELD_KEYS = new Set(FIELDS.map((f) => f.key));
const UPDATES = FIELDS.filter((f) => f.group === 'Da aggiornare').map((f) => f.key);

/** Scelta dell'utente per uno stato del file che non deve cambiare quello della pratica. */
const UNCHANGED = 'INVARIATO';
const STATUS_CHOICES = new Set<string>([UNCHANGED, ...CONTRACT_STATUS_CODES.filter((s) => s !== 'BOZZA')]);
/** Più valori diversi di così: la colonna scelta non è quella dello stato. */
const MAX_STATES = 100;
/** Stati che un file non cambia: gli stessi che non cambia l'aggiornamento dal portale. */
const FINAL = new Set(['BOZZA', 'ATTIVO', 'SCADUTO', 'SUPERATO', 'CHIUSO']);
const ENDED = new Set(['SCADUTO', 'SUPERATO', 'CHIUSO']);
const MAX_DAYS = 60;
const NOT_SURE = 'altre righe del file sono della stessa fornitura e questa non è di certo quella giusta';

// ---- affiliazioni -----------------------------------------------------------------------------------

/** `portalId`: portale letto da un modulo acceso, che legge anche il file. */
interface StatusSource { key: string; name: string; portalId: number | null }

/** Affiliazioni tra cui l'utente sceglie. In fondo i portali letti da un modulo che non ha ancora tra le sue: il loro file si carica come prima. */
export function statusSources(user: AuthUser): StatusSource[] {
  const readers = listPortals(true).filter((p) => connectorFor(p.id)?.importContractsFile);
  const portalOf = sqlite.prepare('SELECT portal_id as id FROM agencies WHERE id = ?');
  const own = affiliationChoices(user).filter((c) => c.kind === 'agenzia' || c.kind === 'diretto').map((c): StatusSource => {
    const portal = portalOf.get(agencyOfKey(c.key)) as { id: number | null } | undefined;
    return { key: c.key, name: c.name, portalId: readers.find((p) => p.id === portal?.id)?.id ?? null };
  });
  return [...own, ...readers.filter((p) => !own.some((o) => o.portalId === p.id)).map((p) => ({ key: `p:${p.id}`, name: p.name, portalId: p.id }))];
}

/** Agenzia della chiave (null per i fornitori diretti), se è tra le affiliazioni dell'utente. */
function agencyFor(user: AuthUser, key: string): number | null {
  const agencyId = agencyOfKey(key);
  if (!statusSources(user).some((s) => s.key === key)) throw new HttpError(403, 'Agenzia o mandato diretto non disponibile: scegli una voce dell\'elenco', { field: 'affiliation' });
  return agencyId;
}

// ---- abbinamento ricordato ---------------------------------------------------------------------------

interface Memory { columns: Map<string, string[]>; states: Map<string, string> }

function readMemory(agencyId: number | null): Memory {
  const r = sqlite.prepare('SELECT columns_json as columns, states_json as states FROM status_import_mappings WHERE agency_id IS ?').get(agencyId) as { columns: string; states: string } | undefined;
  return { columns: new Map(Object.entries(JSON.parse(r?.columns || '{}') as Record<string, string[]>)), states: new Map(Object.entries(JSON.parse(r?.states || '{}') as Record<string, string>)) };
}

/** Le intestazioni e gli stati di questo file sostituiscono quelli ricordati; gli altri restano, per chi scarica più di un elenco. */
function saveMemory(agencyId: number | null, headers: string[], mapping: Record<string, number>, states: Map<string, string>): void {
  const m = readMemory(agencyId);
  headingKeys(headers).forEach((h, i) => m.columns.set(h, Object.keys(mapping).filter((k) => mapping[k] === i)));
  for (const [text, status] of states) m.states.set(text, status);
  sqlite.prepare('DELETE FROM status_import_mappings WHERE agency_id IS ?').run(agencyId);
  sqlite.prepare('INSERT INTO status_import_mappings (agency_id, columns_json, states_json, updated_at) VALUES (?, ?, ?, ?)')
    .run(agencyId, JSON.stringify(Object.fromEntries(m.columns)), JSON.stringify(Object.fromEntries(m.states)), new Date().toISOString());
}

/** Intestazioni come si ricordano; due uguali nello stesso file restano distinte. */
const headingKeys = (headers: string[]): string[] => headers.map(norm).map((h, i, all) => {
  const before = all.slice(0, i).filter((x) => x === h).length;
  return before ? `${h} #${before + 1}` : h;
});

interface FileState { key: string; text: string; rows: number }

/** Stati diversi scritti in una colonna; le celle vuote non dicono niente. */
function statesIn(table: ParsedTable, column: number | undefined): FileState[] {
  const out = new Map<string, FileState>();
  if (column !== undefined) {
    for (const r of table.rows) {
      const text = filled(r[column]);
      const key = norm(text);
      if (!key) continue;
      const seen = out.get(key);
      if (seen) seen.rows++; else out.set(key, { key, text, rows: 1 });
    }
  }
  return [...out.values()];
}

/** Significato proposto per uno stato mai visto. Recesso, storno, cessazione e simili sono KO, come nello stato letto dal portale. */
const proposedStatus = (text: string): string => (['ko', 'storno'].includes(portalGroup(text) ?? '') ? 'KO' : toStatus(text) || '');

/**
 * Colonne del file con l'abbinamento ricordato e, per le intestazioni mai viste, quello proposto; poi gli stati della colonna scelta.
 * `known` è falso per uno stato mai abbinato: `status` è solo una proposta, vuota se non si capisce.
 */
export function describeStatusFile(table: ParsedTable, user: AuthUser, key: string, statusColumn?: number) {
  const memory = readMemory(agencyFor(user, key));
  const mapping: Record<string, number> = {};
  const headings = headingKeys(table.headers);
  headings.forEach((h, i) => { for (const k of memory.columns.get(h) || []) if (FIELD_KEYS.has(k)) mapping[k] ??= i; });
  Object.assign(mapping, suggestMapping(table.headers.map((h, i) => (memory.columns.has(headings[i]) ? '' : h)), [], FIELDS.filter((f) => mapping[f.key] === undefined)));
  if (statusColumn !== undefined) checkMapping({ status: statusColumn }, FIELD_KEYS, table.headers);
  const states = statesIn(table, statusColumn ?? mapping.status);
  return {
    sheet: table.sheet, sheets: table.sheets, headers: table.headers, sample: table.rows.slice(0, 5), rows: table.rows.length,
    fields: FIELDS.map(({ key: k, label, group }) => ({ key: k, label, group })),
    mapping,
    tooManyStates: states.length > MAX_STATES,
    states: states.slice(0, MAX_STATES).map((s) => {
      const saved = memory.states.get(s.key);
      const known = saved !== undefined && STATUS_CHOICES.has(saved);
      return { ...s, known, status: known ? saved : proposedStatus(s.text) };
    })
  };
}

// ---- aggiornamento -----------------------------------------------------------------------------------

/** Colonne della pratica che un file può cambiare. La scadenza solo se la calcola Wattly dall'attivazione. */
const COLUMNS = {
  status: 'status', partnerOutcome: 'partner_outcome', koReason: 'ko_reason', portalKoReason: 'portal_ko_reason', commissionExpected: 'commission_expected',
  commissionPaid: 'commission_paid', commissionReversed: 'commission_reversed', paymentDate: 'payment_date', activationDate: 'activation_date', expiryDate: 'expiry_date', crmContractCode: 'crm_contract_code'
} as const;
type Column = keyof typeof COLUMNS;
/** Le colonne che cambiano le cifre di Provvigioni e Riepilogo. */
const MONEY_FIELDS = new Set<Column>(['status', 'commissionExpected', 'commissionPaid', 'commissionReversed', 'paymentDate']);
type Value = string | number | null;

interface Contract extends Record<Column, Value> {
  id: number; clientId: number; supplyPointId: number | null; supplierId: number | null; supplierName: string; offerName: string | null;
  commodity: string; operationType: string; signDate: string | null; durationMonths: number | null; isIndefinite: number;
  origin: string; podText: string | null; client: string; cf: string | null; piva: string | null; companyCf: string | null; ownerCf: string | null;
  /** Codici nella forma in cui si confrontano */
  code: string; pod: string; tax: string[];
}

interface Row {
  n: number; cells: string[]; name: string; code: string; pod: string; supplier: string; supplierId: number | null;
  /** null se la riga non dice se è luce o gas, o se è di tutte e due */
  commodity: 'LUCE' | 'GAS' | null;
  tax: string | null; signDate: string | null;
  /** Sola domiciliazione (Pay o RID) */
  pay: boolean;
}

interface StatusChange { field: Column; from: Value; to: Value }
interface StatusOutcome {
  row: number; name: string;
  /** Fornitore e codice della pratica; per una riga saltata, i codici scritti nel file */
  contract: string;
  action: 'aggiornata' | 'invariata' | 'saltata';
  changes: StatusChange[];
  /** Stato del file non applicato: la pratica è già attiva, finita o in bozza */
  kept?: { from: string; to: string };
  reason?: string;
  warnings: string[];
}
interface StatusSummary { rows: number; updated: number; statusChanges: number; kept: number; unchanged: number; skipped: number; outcomes: StatusOutcome[] }

interface StatusImportOptions { affiliation: string; mapping: Record<string, number>; states: Record<string, unknown>; dryRun: boolean; user: AuthUser; /** Di chi sono le pratiche da aggiornare (`viewerOf`); senza, quelle che vede chi carica il file */ viewer?: AuthUser; fileName: string }

const compact = (v: string | null) => (v || '').toUpperCase().replace(/\s/g, '');
const supplyKey = (v: string | null) => readSupplyCode(v || '') || compact(v);
const itDate = (iso: string) => iso.slice(0, 10).split('-').reverse().join('/');
const toDate = (v: string) => { const d = toIsoDate(v); return d && d >= '1990-01-01' ? d : null; };
const commodityOf = (v: string, pod: string) => (!isDual(v) && (/^(IT\d{3}E|\d{14}$)/.test(pod) || /luce|elettr|energi|power|gas|pdr|metano/.test(norm(v))) ? toCommodity(v, pod) : null);

/** Giorni tra due date; NaN se ne manca una. */
const daysApart = (a: string | null, b: string | null) => Math.abs(Date.parse((a || '').slice(0, 10)) - Date.parse((b || '').slice(0, 10))) / 86400000;
/** L'unico elemento con quella data o, se nessuno ce l'ha, l'unico entro 60 giorni. */
function byDate<T extends { signDate: string | null }>(list: T[], date: string | null): T | undefined {
  const same = list.filter((x) => daysApart(x.signDate, date) === 0);
  const near = same.length ? same : list.filter((x) => daysApart(x.signDate, date) <= MAX_DAYS);
  return near.length === 1 ? near[0] : undefined;
}
function groupBy<T>(list: T[], key: (x: T) => string): Map<string, T[]> {
  const out = new Map<string, T[]>();
  for (const x of list) { const g = out.get(key(x)); if (g) g.push(x); else out.set(key(x), [x]); }
  return out;
}

export function importStatuses(table: ParsedTable, o: StatusImportOptions): StatusSummary {
  const agencyId = agencyFor(o.user, o.affiliation);
  const m = o.mapping;
  checkMapping(m, FIELD_KEYS, table.headers);
  if (m.code === undefined && m.pod === undefined) throw new HttpError(400, 'Abbinare la colonna del codice pratica o quella del POD/PDR: servono a trovare le pratiche');
  if (!UPDATES.some((k) => m[k] !== undefined)) throw new HttpError(400, 'Abbinare almeno una colonna da aggiornare: stato, esito, provvigione o date');
  const inFile = statesIn(table, m.status);
  if (inFile.length > MAX_STATES) throw new HttpError(400, 'La colonna scelta per lo stato ha troppi valori diversi: controllare che sia quella giusta', { field: 'status' });
  const chosen = new Map(Object.entries(o.states));
  const states = new Map(inFile.map((s) => [s.key, String(chosen.get(s.key) ?? '')]));
  const open = inFile.filter((s) => !STATUS_CHOICES.has(states.get(s.key)!));
  if (open.length) throw new HttpError(400, `Stati del file ancora da abbinare: ${open.map((s) => s.text).join(', ')}`, { field: 'states' });

  const get = (cells: string[], k: string) => filled(m[k] === undefined ? '' : cells[m[k]]);
  const suppliers = sqlite.prepare('SELECT id, name FROM suppliers').all() as Array<{ id: number; name: string }>;
  const supplierIds = new Map<string, number | null>();
  const supplierIdOf = (name: string) => {
    if (!supplierIds.has(name)) supplierIds.set(name, matchSupplier(suppliers, name)?.id ?? null);
    return supplierIds.get(name)!;
  };
  const rows = table.rows.map((cells, i): Row => {
    const pod = supplyKey(get(cells, 'pod'));
    const supplier = get(cells, 'supplier');
    return {
      n: table.rowNumbers[i], cells, name: get(cells, 'name'), code: compact(get(cells, 'code')), pod, supplier, supplierId: supplierIdOf(supplier),
      commodity: commodityOf(get(cells, 'commodity'), pod), pay: isPayRow(get(cells, 'commodity')), tax: readTaxCode(get(cells, 'taxCode')), signDate: toDate(get(cells, 'signDate'))
    };
  });

  // Solo il portafoglio dell'utente: una pratica di un altro agente è come se non ci fosse
  const viewer = o.viewer ?? o.user;
  const all = canAccessAll(viewer);
  const contracts = (sqlite.prepare(
    `SELECT c.id, c.client_id as clientId, c.supply_point_id as supplyPointId, c.supplier_id as supplierId, c.supplier_name as supplierName, c.offer_name as offerName, c.commodity,
       c.operation_type as operationType, c.sign_date as signDate, c.duration_months as durationMonths, c.is_indefinite as isIndefinite,
       ${Object.entries(COLUMNS).map(([k, column]) => `c.${column} as ${k}`).join(', ')}, ${contractOrigin('c')} as origin, sp.code as podText,
       cl.display_name as client, cl.codice_fiscale as cf, cl.partita_iva as piva, cl.cf_azienda as companyCf, cl.rapp_cf as ownerCf
     FROM contracts c JOIN clients cl ON cl.id = c.client_id LEFT JOIN supply_points sp ON sp.id = c.supply_point_id
     ${all ? '' : 'WHERE cl.assigned_agent_id = ?'} ORDER BY c.id`
  ).all(...(all ? [] : [viewer.id])) as unknown as Contract[]).map((c): Contract => ({
    ...c, supplierId: c.supplierId ?? supplierIdOf(c.supplierName), code: compact(c.crmContractCode as string | null), pod: supplyKey(c.podText),
    tax: [c.cf, c.piva, c.companyCf, c.ownerCf].map(compact).filter(Boolean)
  }));
  const own = contracts.filter((c) => c.origin === affiliationKey(agencyId));
  const others = contracts.filter((c) => c.origin !== affiliationKey(agencyId));

  const sameCommodity = (r: Row, c: Contract) => !r.commodity || c.commodity === 'DUAL' || c.commodity === r.commodity;
  const sameSupplier = (r: Row, c: Contract) => !r.supplier || norm(r.supplier) === norm(c.supplierName) || (r.supplierId !== null && r.supplierId === c.supplierId);
  const sameHolder = (r: Row, c: Contract) => !r.tax || !c.tax.length || c.tax.includes(r.tax);

  // Righe del file che dicono qualcosa di una fornitura, per codice e per POD/PDR
  const real = rows.filter((r) => !r.pay);
  const rowsByCode = groupBy(real.filter((r) => r.code), (r) => r.code);
  const rowsByPod = groupBy(real.filter((r) => r.pod), (r) => r.pod);
  const manyPods = (code: string) => new Set((rowsByCode.get(code) || []).map((r) => r.pod).filter(Boolean)).size > 1;
  const listed = (c: Contract) => Boolean(c.code) && rowsByCode.has(c.code);

  type Index = Record<'code' | 'pod', Map<string, Contract[]>>;
  const indexOf = (list: Contract[]): Index => ({ code: groupBy(list, (c) => c.code), pod: groupBy(list, (c) => c.pod) });

  /** Pratiche di una riga: per codice, altrimenti sulla stessa fornitura senza un altro codice. */
  const candidates = (index: Index, r: Row): { list: Contract[]; by: 'code' | 'pod' | 'unsure' } => {
    // Due fornitori diretti possono usare lo stesso codice
    const byCode = !r.code ? [] : (index.code.get(r.code) || []).filter((c) => sameCommodity(r, c) && !(r.supplierId !== null && c.supplierId !== null && r.supplierId !== c.supplierId));
    const onPod = r.pod ? byCode.filter((c) => c.pod === r.pod) : [];
    if (onPod.length) return { list: onPod, by: 'code' };
    // Lo stesso codice può valere per più forniture: se nel file è su più POD/PDR, vale solo per la pratica del POD/PDR della riga
    const sure = !manyPods(r.code);
    const noPod = byCode.filter((c) => !r.pod || !c.pod);
    if (sure && noPod.length) return { list: noPod, by: 'code' };
    const onSupply = !r.pod ? [] : (index.pod.get(r.pod) || []).filter((c) => !(r.code && c.code) && c.operationType !== 'STORICO_BOLLETTA' && sameCommodity(r, c) && sameSupplier(r, c));
    if (onSupply.length) return { list: onSupply, by: 'pod' };
    return { list: byCode, by: sure ? 'code' : 'unsure' };
  };

  /** La pratica di cui parla una riga, o il motivo per cui non è certa. Conta solo ciò che un aggiornamento non cambia, così lo stesso file si legge uguale la volta dopo. */
  const target = (mine: Index, r: Row): Contract | { reason: string } => {
    if (r.pay) return { reason: 'riga di sola domiciliazione: non è una fornitura' };
    if (!r.code && !r.pod) return { reason: 'riga senza codice pratica né POD/PDR' };
    const { list, by } = candidates(mine, r);
    const possible = list.filter((c) => sameHolder(r, c));
    if (!possible.length) {
      if (list.length) return { reason: 'il codice fiscale o la P.IVA della riga non è del cliente di questa pratica' };
      const elsewhere = candidates(otherIndex, r).list.filter((c) => sameHolder(r, c));
      if (elsewhere.some((c) => c.origin === 'none')) return { reason: 'la pratica è senza mandato: collegala al mandato da cui viene il file, poi ripeti' };
      if (elsewhere.length) return { reason: 'la pratica è di un\'altra agenzia o di un mandato diretto' };
      return { reason: 'nessuna pratica corrispondente tra quelle dell\'agenzia o dei fornitori diretti scelti' };
    }
    if (by === 'unsure') return { reason: 'nel file questo codice è su più POD/PDR, nessuno certo per questa pratica' };
    let c = byDate(possible, r.signDate);
    if (!c && by === 'code' && possible.length === 1) c = possible[0];
    if (!c && by === 'pod' && !possible.some((x) => daysApart(x.signDate, r.signDate) <= MAX_DAYS)) {
      // Nessuna data vicina: restano le pratiche senza una data lontana. Quelle finite si scartano, ma non se nel file c'è un'altra riga che può essere la loro
      const left = possible.filter((x) => Number.isNaN(daysApart(x.signDate, r.signDate)));
      if (!left.length && possible.length === 1) return { reason: `la data firma è ${itDate(r.signDate!)}, nella pratica ${itDate(possible[0].signDate!)}: non è di certo la stessa` };
      const open = left.filter((x) => !ENDED.has(String(x.status)));
      const alone = rowsByPod.get(r.pod)!.length === 1 && !left.some((x) => ENDED.has(String(x.status)) && listed(x));
      const best = open.length && alone ? open : left;
      if (best.length === 1) c = best[0];
    }
    if (!c) return { reason: `più pratiche possibili (${possible.length}) e la data firma non basta a sceglierne una` };
    if (by === 'pod' && listed(c)) return { reason: NOT_SURE };
    return c;
  };

  /** Ciò che una riga scrive: due righe uguali in questo non si contendono niente. */
  const says = (r: Row) => JSON.stringify([r.code, ...UPDATES.map((k) => norm(get(r.cells, k)))]);
  /** Tra le righe della stessa pratica, quella che vale: per fornitura, poi per data; altrimenti la prima, se dicono la stessa cosa o hanno lo stesso codice. */
  const winner = (c: Contract, list: Row[]): Row | undefined => {
    const onPod = list.filter((r) => r.pod === c.pod);
    const rivals = onPod.length ? onPod : list;
    const near = rivals.filter((r) => !(daysApart(r.signDate, c.signDate) > MAX_DAYS));
    const left = near.length ? near : rivals;
    return byDate(left, c.signDate) ?? (left.every((r) => (r.code && r.code === left[0].code) || says(r) === says(left[0])) ? left[0] : undefined);
  };

  /** Righe e pratiche abbinate. Il codice che una riga dà a una pratica conta anche per le altre: si ripete finché non se ne aggiungono. */
  const otherIndex = indexOf(others);
  const matchAll = () => {
    for (;;) {
      const mine = indexOf(own);
      const targets = new Map(rows.map((r) => [r, target(mine, r)]));
      const winners = new Map<Contract, Row | undefined>();
      const byContract = new Map<Contract, Row[]>();
      for (const [r, c] of targets) if (!('reason' in c)) byContract.set(c, [...(byContract.get(c) || []), r]);
      for (const [c, list] of byContract) winners.set(c, winner(c, list));
      let coded = [...winners].filter(([c, r]) => !c.code && r?.code);
      // Un codice sulla stessa fornitura è di una pratica sola: se due righe lo danno a due pratiche, nessuna delle due è certa
      const doubt = coded.filter(([c, r]) => coded.some(([k, x]) => k !== c && k.pod === c.pod && x!.code === r!.code));
      for (const [c] of doubt) winners.set(c, undefined);
      coded = coded.filter((x) => !doubt.includes(x));
      if (!coded.length) return { targets, winners };
      for (const [c, r] of coded) c.code = r!.code;
    }
  };

  const sum: StatusSummary = { rows: rows.length, updated: 0, statusChanges: 0, kept: 0, unchanged: 0, skipped: 0, outcomes: [] };
  const now = new Date().toISOString();
  const today = localDayOf(now);

  /** Aggiorna la pratica; con `first`, la riga che vale per la stessa pratica, dice solo se questa porterebbe altro. */
  const apply = (r: Row, c: Contract, first?: StatusOutcome): StatusOutcome => {
    const warnings: string[] = [];
    const read = <T>(k: string, label: string, parse: (v: string) => T | null): T | null => {
      const raw = get(r.cells, k);
      const v = raw ? parse(raw) : null;
      if (raw && v === null) warnings.push(`${label} non leggibile nel file: ${raw}`);
      return v;
    };
    const next: Partial<Record<Column, Value>> = {};
    const put = (k: Column, v: Value) => { if (v !== null && v !== '' && v !== c[k]) next[k] = v; };

    const text = get(r.cells, 'status');
    const choice = states.get(norm(text));
    const asked = choice && choice !== UNCHANGED ? choice : null;
    const status = String(c.status);
    const kept = asked && asked !== status && FINAL.has(status) ? { from: status, to: asked } : undefined;
    if (!kept) put('status', asked);

    const outcome = get(r.cells, 'outcome');
    put('partnerOutcome', outcome);
    // Come per il portale: un motivo diverso dall'ultimo scritto da un'importazione è stato scritto a mano e resta
    // e una riga senza esito non accorcia quello che c'è
    if (asked === 'KO' && !kept && (!c.koReason || c.koReason === c.portalKoReason) && !(status === 'KO' && c.koReason && !outcome)) {
      const reason = [text, outcome].filter(Boolean).join(' – ');
      put('koReason', reason);
      put('portalKoReason', reason);
    }
    // Con uno storno l'importo della riga è quello ripreso, non una provvigione attesa. Senza importo lo storno di tutto il pagato lo segna il database
    if (portalGroup(text) === 'storno') {
      if ((asked ?? status) === 'KO' && !kept) put('commissionReversed', Math.abs(read('commission', 'Provvigione', toAmount) ?? 0) || null);
    } else put((asked ?? status) === 'PAGATO' ? 'commissionPaid' : 'commissionExpected', read('commission', 'Provvigione', toAmount));
    put('paymentDate', read('paymentDate', 'Data pagamento', toDate));
    const activation = read('activationDate', 'Data attivazione', toDate);
    if (activation && activation !== c.activationDate) {
      // Stessa regola della modifica a mano: la scadenza calcolata segue l'attivazione, quella scritta a mano resta
      const auto = c.activationDate && c.durationMonths ? addMonthsIso(String(c.activationDate), c.durationMonths) : null;
      const expiry = c.durationMonths && !c.isIndefinite && (!c.expiryDate || c.expiryDate === auto) ? addMonthsIso(activation, c.durationMonths) : c.expiryDate;
      if (expiry && String(expiry) < activation) warnings.push(`Data attivazione non salvata: ${itDate(activation)} è dopo la scadenza della pratica`);
      else { put('activationDate', activation); put('expiryDate', expiry); }
    }
    if (!compact(c.crmContractCode as string | null)) put('crmContractCode', get(r.cells, 'code'));

    const label = [c.supplierName, c.podText || c.crmContractCode].filter(Boolean).join(' · ');
    const result = { row: r.n, name: c.client, contract: label };
    const fields = Object.keys(next) as Column[];
    if (first) {
      if (!fields.length && kept?.to === first.kept?.to) return { ...result, action: 'invariata', changes: [], warnings: [] };
      return { ...result, action: 'saltata', changes: [], reason: r.code && r.code === c.code ? `pratica già aggiornata dalla riga ${first.row}` : NOT_SURE, warnings: [] };
    }

    // Riconosciuta, ma con qualcosa che non torna: si aggiorna e si dice
    const words = (v: string) => norm(v).split(/[^a-z0-9]+/).filter((w) => w.length > 2);
    if (r.name && !r.tax && !words(r.name).some((w) => words(c.client).includes(w))) warnings.push(`nel file il cliente è «${r.name}»: controllare`);
    if (get(r.cells, 'taxCode') && !r.tax) warnings.push(`Codice fiscale o P.IVA non leggibile nel file: ${get(r.cells, 'taxCode')}`);
    if (r.pod && c.pod && r.pod !== c.pod) warnings.push(`nel file il POD/PDR è ${r.pod}: controllare`);

    if (!fields.length) return { ...result, action: 'invariata', changes: [], kept, warnings };
    sqlite.prepare(`UPDATE contracts SET ${fields.map((k) => `${COLUMNS[k]} = ?`).join(', ')}, updated_at = ? WHERE id = ?`).run(...fields.map((k) => next[k] ?? null), now, c.id);
    if (next.commissionReversed) sqlite.prepare('UPDATE contracts SET reversal_date = COALESCE(reversal_date, ?) WHERE id = ?').run(today, c.id);
    // Stato, importi o pagamento cambiati: in Provvigioni e Riepilogo valgono questi, finché il portale non viene riletto
    if (fields.some((k) => MONEY_FIELDS.has(k))) sqlite.prepare('UPDATE contracts SET file_updated_at = ? WHERE id = ?').run(now, c.id);
    const type = ({ KO: 'KO', PAGATO: 'PAGAMENTO', ATTIVO: 'ATTIVAZIONE' } as Record<string, string>)[String(next.status)] || 'AGGIORNAMENTO_PORTALE';
    sqlite.prepare(`INSERT INTO timeline_events (client_id, supply_point_id, contract_id, event_date, event_type, supplier_name, offer_cte, title, description, created_by_user_id, created_at)
        VALUES (?,?,?,?,?,?,?,?,?,?,?)`)
      .run(c.clientId, c.supplyPointId, c.id, today, type, c.supplierName, c.offerName,
        next.status ? `Aggiornamento pratica: ${status} → ${String(next.status)}` : 'Pratica aggiornata da file', `Aggiornata da ${o.user.fullName} dal file "${o.fileName}" (riga ${r.n})`, o.user.id, now);
    const changes = fields.filter((k) => k !== 'portalKoReason').map((k) => ({ field: k, from: c[k], to: next[k] ?? null }));
    // Le altre righe della stessa pratica si confrontano con la pratica com'è adesso
    Object.assign(c, next);
    return { ...result, action: 'aggiornata', changes, kept, warnings };
  };

  const run = () => {
    const { targets, winners } = matchAll();
    const applied = new Map([...winners].flatMap(([c, r]) => (r ? [[c, apply(r, c)] as const] : [])));
    for (const r of rows) {
      const c = targets.get(r)!;
      const reason = 'reason' in c ? c.reason : applied.has(c) ? '' : NOT_SURE;
      const out: StatusOutcome = reason || 'reason' in c
        ? { row: r.n, name: r.name || '—', contract: [get(r.cells, 'code'), r.pod].filter(Boolean).join(' · '), action: 'saltata', changes: [], reason, warnings: [] }
        : winners.get(c) === r ? applied.get(c)! : apply(r, c, applied.get(c));
      if (out.action === 'aggiornata') sum.updated++; else if (out.action === 'invariata') sum.unchanged++; else sum.skipped++;
      if (out.changes.some((x) => x.field === 'status')) sum.statusChanges++;
      if (out.kept) sum.kept++;
      if (out.action !== 'invariata' || out.kept || out.warnings.length) sum.outcomes.push(out);
    }
    saveMemory(agencyId, table.headers, m, states);
  };

  // Come per i clienti: la simulazione scrive davvero e poi annulla tutto, così i numeri sono gli stessi
  sqlite.exec('BEGIN');
  try { run(); sqlite.exec(o.dryRun ? 'ROLLBACK' : 'COMMIT'); } catch (e) { sqlite.exec('ROLLBACK'); throw e; }
  return sum;
}
