/**
 * Dati identificativi corretti fin dall'inserimento (19/12/2026).
 * Il gestionale nasce per l'inserimento manuale: codice fiscale, P.IVA, IBAN e POD/PDR vengono messi in forma
 * standard, controllati e confrontati con le schede esistenti PRIMA di salvare, così i doppioni non nascono.
 * La pulizia dei dati storici resta compito dell'import (e della pagina "Possibili doppioni").
 *
 * Regole:
 * - un codice fiscale o una P.IVA identifica un solo cliente: se esiste già si blocca e si propone la scheda esistente;
 *   il codice fiscale di una persona può stare al massimo su due schede dello stesso agente, una privata e una aziendale;
 *   se la scheda è di un altro agente, l'agente non ne vede il nome e deve chiederla all'amministrazione;
 * - lo stesso POD/PDR su un'altra scheda è normale per volture e subentri: si chiede conferma, non si blocca;
 * - i formati si controllano solo sui valori nuovi o cambiati, così le schede storiche restano modificabili.
 */
import { sqlite } from '../../db/connection.js';
import { canAccessAll, HttpError, type AuthUser } from '../../middleware/auth.js';
import {
  formatATECO, parseDateFlexible, validateATECO, validateCAP, validateCF, validateEmail, validateIBAN, validatePDR, validatePhone, validatePIVA, validatePOD, validateProv, validateREA, validateSDI
} from '../../../../shared/src/validators.js';
import { assertSupplierVisible } from '../modules/module-scope.js';
import { localDay } from '../../../../shared/src/local-day.js';
import { CONSENT_ORIGINS } from '../../../../shared/src/contact.js';

type Fields = Record<string, unknown>;

const compact = (v: unknown) => String(v ?? '').trim().toUpperCase().replace(/\s+/g, '');
const pivaDigits = (v: unknown) => compact(v).replace(/^IT(?=\d)/, '');

const CF_KEYS = ['codiceFiscale', 'cfAzienda', 'rappCf', 'delegatoCf', 'ccIntestatarioCf', 'ccSecondoIntestatarioCf'];
const PIVA_KEYS = ['partitaIva', 'studioAmmPiva'];
const UPPER_KEYS = ['birthProv', 'rappBirthProv', 'rappResProv', 'residenzaProv', 'fatturazioneProv', 'ccIntestatarioProv', 'sdi'];
const LOWER_KEYS = ['email', 'emailAmm', 'pec'];
const PHONE_KEYS = ['cellulare', 'telefonoFisso', 'telAziendale', 'rappCellulare'];
const CAP_KEYS = [['residenzaCap', 'residenzaProv'], ['fatturazioneCap', 'fatturazioneProv'], ['rappResCap', 'rappResProv'], ['ccIntestatarioCap', 'ccIntestatarioProv']];
const PROV_KEYS = ['birthProv', 'rappBirthProv', 'rappResProv', 'residenzaProv', 'fatturazioneProv', 'ccIntestatarioProv'];
const DATE_KEYS = ['birthDate', 'rappBirthDate', 'docRilascio', 'docScadenza', 'rappDocRilascio', 'rappDocScadenza', 'permessoSoggiornoScad', 'visuraDate', 'consensoMarketingData', 'ccIntestatarioDocScadenza'];
/** Date di cose già successe: non possono essere nel futuro. */
const PAST_KEYS: Record<string, string> = {
  birthDate: 'La data di nascita', rappBirthDate: 'La data di nascita del rappresentante', docRilascio: 'La data di rilascio del documento',
  rappDocRilascio: 'La data di rilascio del documento', visuraDate: 'La data della visura', consensoMarketingData: 'La data del consenso marketing'
};
const CHOICES: Record<string, string[]> = {
  clientType: ['PRIVATE', 'BUSINESS', 'CONDOMINIUM'],
  sesso: ['M', 'F'],
  rappSesso: ['M', 'F'],
  ccIntestatarioTipo: ['STESSO', 'DIVERSO', 'COINTESTATO', 'DITTA_PF'],
  consensoMarketingOrigine: [...CONSENT_ORIGINS]
};

/** Forma standard dei campi identificativi (maiuscolo, senza spazi, P.IVA senza "IT", email in minuscolo). */
export function normalizeClientFields(f: Fields): Fields {
  const set = (k: string, v: string) => { f[k] = v === '' ? null : v; };
  for (const k of CF_KEYS) if (typeof f[k] === 'string') set(k, compact(f[k]));
  for (const k of PIVA_KEYS) if (typeof f[k] === 'string') set(k, pivaDigits(f[k]));
  for (const k of UPPER_KEYS) if (typeof f[k] === 'string') set(k, String(f[k]).trim().toUpperCase());
  for (const k of LOWER_KEYS) if (typeof f[k] === 'string') set(k, String(f[k]).trim().toLowerCase());
  if (typeof f.iban === 'string') set('iban', compact(f.iban));
  for (const k of [...PHONE_KEYS, ...CAP_KEYS.map(([cap]) => cap)]) if (typeof f[k] === 'string') set(k, String(f[k]).trim());
  if (typeof f.ateco === 'string') set('ateco', formatATECO(f.ateco));
  // "31/12/2026" e "31-12-2026" diventano 2026-12-31; una data che non esiste resta com'è e si rifiuta dopo
  for (const k of DATE_KEYS) if (typeof f[k] === 'string') set(k, parseDateFlexible(f[k] as string)?.iso ?? String(f[k]).trim());
  return f;
}

/**
 * Nome in elenco dopo una modifica: se cambiano cognome, nome o ragione sociale (o il tipo di cliente) si ricalcola,
 * nello stesso ordine di prima ("NOME COGNOME" nelle schede importate). Un nome in elenco scritto apposta resta.
 */
export function displayNameAfterEdit(existing: Record<string, unknown>, b: Record<string, unknown>): string | undefined {
  const n = (v: unknown) => String(v ?? '').trim().toUpperCase();
  if (b.displayName !== undefined && n(b.displayName) !== n(existing.displayName)) return b.displayName as string;
  const next = { ...existing, ...b };
  const isPrivate = next.clientType === 'PRIVATE';
  const keys = isPrivate ? ['cognome', 'nome'] : ['ragioneSociale'];
  if (next.clientType === existing.clientType && keys.every((k) => n(next[k]) === n(existing[k]))) return existing.displayName as string;
  if (keys.every((k) => !n(next[k]))) return existing.displayName as string;
  const nameFirst = isPrivate && n(existing.cognome) && n(existing.nome) && n(existing.displayName) === `${n(existing.nome)} ${n(existing.cognome)}`;
  return nameFirst ? `${n(next.nome)} ${n(next.cognome)}`.trim() : undefined;
}

/** Codice fiscale valido: 16 caratteri di una persona oppure 11 cifre di una società. */
export function isValidTaxCode(v: string): boolean {
  if (/^\d{11}$/.test(v)) return validatePIVA(v).ok;
  return validateCF(v).ok;
}

/** Formati e date della scheda: ciò che è di certo sbagliato si rifiuta, dicendo il campo e come si scrive. */
function checkClientFormats(f: Fields, prev: Fields | null, changed: (k: string) => boolean) {
  const now = (k: string) => (f[k] === undefined ? prev?.[k] : f[k]) as string | null | undefined;
  for (const [k, values] of Object.entries(CHOICES)) {
    if (changed(k) && !values.includes(String(f[k]))) throw new HttpError(400, 'Scelta non prevista: usa una delle voci dell\'elenco.', { field: k });
  }
  for (const k of LOWER_KEYS) {
    if (changed(k) && !validateEmail(String(f[k]))) throw new HttpError(400, 'Email non valida: scrivila per intero, es. nome@example.com.', { field: k });
  }
  for (const k of PHONE_KEYS) {
    if (changed(k) && !validatePhone(String(f[k]))) throw new HttpError(400, 'Telefono non valido: solo cifre, spazi e il + iniziale; più numeri si separano con una barra.', { field: k });
  }
  for (const k of PROV_KEYS) {
    if (changed(k) && !validateProv(String(f[k]))) throw new HttpError(400, 'Provincia inesistente: usa la sigla (es. MN), EE per l\'estero.', { field: k });
  }
  for (const [k, prov] of CAP_KEYS) {
    // All'estero i codici postali hanno altre forme
    if (changed(k) && now(prov) !== 'EE' && !validateCAP(String(f[k]))) throw new HttpError(400, 'CAP non valido: sono 5 cifre.', { field: k });
  }
  if (changed('sdi') && !validateSDI(String(f.sdi))) throw new HttpError(400, 'Codice SDI non valido: 7 caratteri tra lettere e cifre, 6 per la pubblica amministrazione.', { field: 'sdi' });
  if (changed('ateco') && !validateATECO(String(f.ateco))) throw new HttpError(400, 'Codice ATECO non valido (es. 47.11.10).', { field: 'ateco' });
  if (changed('reaNumber') && !validateREA(String(f.reaNumber))) throw new HttpError(400, 'Numero REA non valido: formato sigla provincia + numero (es. MN-123456).', { field: 'reaNumber' });
  if (changed('numUnitaImmobiliari') && !(Number.isInteger(f.numUnitaImmobiliari) && Number(f.numUnitaImmobiliari) >= 0)) {
    throw new HttpError(400, 'Numero di unità non valido: serve un numero intero.', { field: 'numUnitaImmobiliari' });
  }
  if (changed('consensoMarketingFornitoreId')) {
    const id = Number(f.consensoMarketingFornitoreId) || 0;
    if (!sqlite.prepare('SELECT 1 FROM suppliers WHERE id = ?').get(id)) throw new HttpError(400, 'Fornitore non trovato', { field: 'consensoMarketingFornitoreId' });
    assertSupplierVisible('id', id, 'consensoMarketingFornitoreId');
  }
  const today = localDay();
  for (const k of DATE_KEYS) {
    if (!changed(k)) continue;
    const d = String(f[k]);
    if (parseDateFlexible(d)?.iso !== d || d < '1900-01-01') throw new HttpError(400, `Data non valida: ${d}`, { field: k });
    if (PAST_KEYS[k] && d > today) throw new HttpError(400, `${PAST_KEYS[k]} è nel futuro.`, { field: k });
  }
  for (const [from, to] of [['docRilascio', 'docScadenza'], ['rappDocRilascio', 'rappDocScadenza']]) {
    const [a, b] = [now(from), now(to)];
    if ((changed(from) || changed(to)) && a && b && b < a) throw new HttpError(400, 'La scadenza del documento è prima del rilascio.', { field: changed(to) ? to : from });
  }
}

interface Owner { id: number; displayName: string; agentId: number | null }

function duplicateError(user: AuthUser, what: string, other: Owner, field: string): HttpError {
  if (canAccessAll(user) || other.agentId === user.id) {
    return new HttpError(409, `${what} è già nella scheda «${other.displayName}». Apri quella scheda invece di crearne un'altra.`, {
      code: 'CLIENTE_ESISTENTE',
      field,
      duplicateClientId: other.id,
      duplicateName: other.displayName
    });
  }
  return new HttpError(409, `${what} è già presente in una scheda di un altro agente: chiedi all'amministrazione di assegnartela.`, {
    code: 'CLIENTE_ALTRO_AGENTE',
    field
  });
}

/**
 * Controlla i campi identificativi di una scheda cliente prima del salvataggio.
 * `previous` è la scheda com'era (null in creazione): i controlli valgono solo per i valori nuovi o cambiati.
 */
export function checkClientIdentity(f: Fields, opts: { user: AuthUser; clientId?: number | null; previous?: Fields | null }) {
  const prev = opts.previous ? normalizeClientFields({ ...opts.previous }) : null;
  const changed = (k: string) => f[k] != null && f[k] !== '' && (!prev || f[k] !== prev[k]);
  const selfId = opts.clientId ?? 0;

  const effectiveType = String(f.clientType ?? prev?.clientType ?? 'PRIVATE');
  // CF strettamente a 16 caratteri per persone fisiche (privato, legale rappresentante, delegato, secondo cointestatario)
  for (const [k, label] of [['rappCf', 'Codice fiscale del rappresentante'], ['delegatoCf', 'Codice fiscale del delegato'], ['ccSecondoIntestatarioCf', 'Codice fiscale del secondo intestatario del conto']] as const) {
    if (changed(k) && !validateCF(String(f[k])).ok) {
      throw new HttpError(400, `${label} non valido: servono 16 caratteri di una persona fisica.`, { field: k });
    }
  }
  if (changed('codiceFiscale')) {
    const ok = effectiveType === 'PRIVATE' ? validateCF(String(f.codiceFiscale)).ok : isValidTaxCode(String(f.codiceFiscale));
    if (!ok) {
      throw new HttpError(400, effectiveType === 'PRIVATE'
        ? 'Codice fiscale non valido: per un privato servono 16 caratteri.'
        : 'Codice fiscale non valido: controlla i caratteri (16 per una persona, 11 cifre per una società).', { field: 'codiceFiscale' });
    }
  }
  for (const [k, label] of [['cfAzienda', 'Codice fiscale dell\'azienda/condominio'], ['ccIntestatarioCf', 'Codice fiscale dell\'intestatario del conto']] as const) {
    if (changed(k) && !isValidTaxCode(String(f[k]))) {
      throw new HttpError(400, `${label} non valido: controlla i caratteri (16 per una persona, 11 cifre per una società).`, { field: k });
    }
  }
  if (changed('partitaIva') && !validatePIVA(String(f.partitaIva)).ok) throw new HttpError(400, 'Partita IVA non valida: servono 11 cifre con la cifra di controllo corretta.', { field: 'partitaIva' });
  // Un amministratore senza partita IVA ha il codice fiscale: lo ammettono anche la scheda e il modulo PDF
  if (changed('studioAmmPiva') && !isValidTaxCode(String(f.studioAmmPiva))) {
    throw new HttpError(400, 'Partita IVA o codice fiscale dello studio amministratore non validi: controlla i caratteri (11 cifre, o 16 per una persona).', { field: 'studioAmmPiva' });
  }
  if (changed('iban')) {
    const ibRes = validateIBAN(String(f.iban));
    if (!ibRes.ok) {
      throw new HttpError(
        400,
        ibRes.reason === 'cin'
          ? 'IBAN non valido: controlla la lettera CIN o le cifre del conto.'
          : 'IBAN non valido: controlla le cifre.',
        { field: 'iban' }
      );
    }
  }
  checkClientFormats(f, prev, changed);

  const find = (sql: string, ...p: Array<string | number>) =>
    sqlite.prepare(`SELECT id, display_name as displayName, assigned_agent_id as agentId FROM clients WHERE id <> ? AND (${sql}) ORDER BY id LIMIT 1`).get(selfId, ...p) as Owner | undefined;

  // Anche il cambio di tipo (privato/azienda) può creare un doppione
  if (changed('codiceFiscale') || (changed('clientType') && (f.codiceFiscale ?? prev?.codiceFiscale) && f.codiceFiscale !== null)) {
    const cf = String(f.codiceFiscale ?? prev?.codiceFiscale);
    const isPrivate = (f.clientType ?? prev?.clientType ?? 'PRIVATE') === 'PRIVATE';
    // Scheda dell'altro tipo ammessa, ma non se è di un altro agente (la vede e la assegna l'amministrazione)
    const blocks = "(client_type = 'PRIVATE') = ?" + (canAccessAll(opts.user) ? '' : ' OR assigned_agent_id IS NOT ?');
    const other = /^\d{11}$/.test(cf)
      ? find("UPPER(REPLACE(TRIM(codice_fiscale), ' ', '')) = ? OR UPPER(REPLACE(TRIM(cf_azienda), ' ', '')) = ? OR REPLACE(REPLACE(UPPER(TRIM(partita_iva)), ' ', ''), 'IT', '') = ?", cf, cf, cf)
      : find(`UPPER(REPLACE(TRIM(codice_fiscale), ' ', '')) = ? AND (${blocks})`, cf, isPrivate ? 1 : 0, ...(canAccessAll(opts.user) ? [] : [opts.user.id]));
    if (other) throw duplicateError(opts.user, 'Questo codice fiscale', other, 'codiceFiscale');
  }
  if (changed('cfAzienda')) {
    const cfa = String(f.cfAzienda);
    const other = find("UPPER(REPLACE(TRIM(cf_azienda), ' ', '')) = ? OR UPPER(REPLACE(TRIM(codice_fiscale), ' ', '')) = ? OR REPLACE(REPLACE(UPPER(TRIM(partita_iva)), ' ', ''), 'IT', '') = ?", cfa, cfa, cfa);
    if (other) throw duplicateError(opts.user, 'Questo codice fiscale aziendale/condominio', other, 'cfAzienda');
  }
  if (changed('partitaIva')) {
    const piva = String(f.partitaIva);
    const other = find("REPLACE(REPLACE(UPPER(TRIM(partita_iva)), ' ', ''), 'IT', '') = ? OR UPPER(REPLACE(TRIM(codice_fiscale), ' ', '')) = ? OR UPPER(REPLACE(TRIM(cf_azienda), ' ', '')) = ?", piva, piva, piva);
    if (other) throw duplicateError(opts.user, 'Questa partita IVA', other, 'partitaIva');
  }
}

/**
 * Controllo del codice POD (luce) o PDR (gas) di un'utenza.
 * Formato errato → errore. Già nella stessa scheda → errore. Già in un'altra scheda → serve la conferma
 * (voltura o subentro): senza `confirmed` risponde 409 con code UTENZA_ALTRA_SCHEDA.
 */
export function checkSupplyCode(
  rawCode: unknown,
  commodity: string,
  opts: { user: AuthUser; clientId: number; supplyPointId?: number | null; previousCode?: string | null; confirmed?: boolean }
): string | null {
  const code = compact(rawCode);
  if (!code) return null;
  if (opts.previousCode && compact(opts.previousCode) === code) return code;
  const gas = commodity === 'GAS';
  if (gas ? !validatePDR(code) : !validatePOD(code)) {
    throw new HttpError(400, gas ? 'PDR non valido: sono 14 cifre.' : 'POD non valido: formato IT + 3 cifre + E + 8 cifre (es. IT001E12345678); per Areti (Roma) IT002E + 7 cifre + una lettera.', { field: 'code' });
  }
  const rows = sqlite
    .prepare(`SELECT sp.id, sp.client_id as clientId, c.display_name as displayName, c.assigned_agent_id as agentId
              FROM supply_points sp JOIN clients c ON c.id = sp.client_id
              WHERE UPPER(REPLACE(TRIM(sp.code), ' ', '')) = ? AND sp.id <> ?`)
    .all(code, opts.supplyPointId ?? 0) as Array<{ id: number; clientId: number; displayName: string; agentId: number | null }>;
  if (rows.some((r) => r.clientId === opts.clientId)) throw new HttpError(409, `${gas ? 'Il PDR' : 'Il POD'} ${code} è già tra le forniture di questa scheda.`, { field: 'code' });
  const other = rows[0];
  if (other && !opts.confirmed) {
    const visible = canAccessAll(opts.user) || other.agentId === opts.user.id;
    throw new HttpError(
      409,
      `${gas ? 'Il PDR' : 'Il POD'} ${code} è già ${visible ? `nella scheda «${other.displayName}»` : 'in una scheda di un altro agente'}. È una voltura o un subentro?`,
      { code: 'UTENZA_ALTRA_SCHEDA', field: 'code', ...(visible ? { otherClientId: other.clientId, otherClientName: other.displayName } : {}) }
    );
  }
  return code;
}

/**
 * Controllo in blocco dei POD/PDR che un modulo (Scheda raccolta dati, PDF compilato) sta per salvare su una scheda,
 * da chiamare PRIMA di scrivere qualsiasi cosa. I codici già tra le utenze della scheda passano; gli altri seguono le
 * regole di `checkSupplyCode`. Con `confirmed` restituisce i codici presenti anche in un'altra scheda (volture
 * confermate), da annotare in cronologia dopo il salvataggio.
 */
export function checkSupplyCodesForClient(
  entries: Array<{ code: unknown; commodity: 'LUCE' | 'GAS' }>,
  opts: { user: AuthUser; clientId: number | null; confirmed?: boolean }
): string[] {
  const own = opts.clientId
    ? (sqlite.prepare("SELECT code FROM supply_points WHERE client_id = ? AND code IS NOT NULL").all(opts.clientId) as Array<{ code: string }>).map((r) => compact(r.code))
    : [];
  const volture: string[] = [];
  for (const e of entries) {
    const code = compact(e.code);
    if (!code || own.includes(code)) continue;
    try {
      checkSupplyCode(code, e.commodity, { user: opts.user, clientId: opts.clientId ?? 0 });
    } catch (err) {
      if (opts.confirmed && err instanceof HttpError && err.details?.code === 'UTENZA_ALTRA_SCHEDA') { volture.push(code); continue; }
      if (err instanceof HttpError) err.details = { ...err.details, field: e.commodity === 'GAS' ? 'gas_pdr' : 'luce_pod' };
      throw err;
    }
  }
  return volture;
}
