/**
 * Valori e date di una pratica controllati prima del salvataggio. Come per i clienti (client-identity.ts) valgono solo
 * per ciò che è nuovo o cambiato, così le pratiche storiche restano modificabili.
 */
import { sqlite } from '../../db/connection.js';
import { HttpError } from '../../middleware/auth.js';
import { assertSupplierVisible } from '../modules/module-scope.js';
import { COMMODITY_CODES, CONTACT_TYPE_CODES, CONTRACT_STATUS_CODES, OPERATION_CODES } from '../../../../shared/src/contract-values.js';
import { addMonthsIso, parseDateFlexible } from '../../../../shared/src/validators.js';

type Row = Record<string, unknown>;

const CHOICES: Record<string, readonly string[]> = { status: CONTRACT_STATUS_CODES, commodity: COMMODITY_CODES, operationType: OPERATION_CODES };
/** Come sopra, ma si possono lasciare vuote. */
const OPTIONAL_CHOICES: Record<string, readonly string[]> = { contactType: CONTACT_TYPE_CODES, earlyExecution: ['true', 'false', '1', '0'] };
const DATES = ['signDate', 'portalUploadDate', 'activationDate', 'expiryDate', 'paymentDate', 'reversalDate', 'summarySheetDate', 'contractCopyDate'];
const AMOUNTS = ['commissionExpected', 'commissionPaid', 'commissionReversed'];

/** Mette le date in forma AAAA-MM-GG dentro `b` e rifiuta ciò che è di certo sbagliato, dicendo il campo. */
export function checkContractFields(b: Row, previous: Row | null): void {
  const filled = (k: string) => b[k] !== undefined && b[k] !== null && b[k] !== '';
  const changed = (k: string) => filled(k) && (!previous || String(b[k]) !== String(previous[k] ?? ''));
  for (const [k, values] of Object.entries(CHOICES)) {
    if (previous && b[k] === '') throw new HttpError(400, 'Scelta non prevista: usa una delle voci dell\'elenco.', { field: k });
    if (changed(k) && !values.includes(String(b[k]))) throw new HttpError(400, 'Scelta non prevista: usa una delle voci dell\'elenco.', { field: k });
  }
  for (const [k, values] of Object.entries(OPTIONAL_CHOICES)) {
    if (changed(k) && !values.includes(String(b[k]))) throw new HttpError(400, 'Scelta non prevista: usa una delle voci dell\'elenco.', { field: k });
  }
  for (const k of DATES) {
    if (!changed(k)) continue;
    const iso = parseDateFlexible(String(b[k]))?.iso;
    if (!iso || iso < '1990-01-01') throw new HttpError(400, `Data non valida: ${String(b[k])}`, { field: k });
    b[k] = iso;
  }
  if (changed('durationMonths')) {
    const n = Number(b.durationMonths);
    if (!Number.isInteger(n) || n < 1 || n > 240) throw new HttpError(400, 'Durata non valida: serve un numero intero di mesi, da 1 a 240.', { field: 'durationMonths' });
  }
  for (const k of AMOUNTS) {
    if (changed(k) && !Number.isFinite(Number(b[k]))) throw new HttpError(400, 'Importo non valido: scrivi un numero, es. 45.50.', { field: k });
  }
  const now = (k: string) => (b[k] === undefined ? previous?.[k] : b[k]) as string | null | undefined;
  const reversal = ['commissionReversed', 'reversalDate'].find(changed);
  if (reversal && now('status') === 'PAGATO') throw new HttpError(400, 'Una pratica pagata non ha uno storno: imposta prima lo stato KO.', { field: reversal });
  const reversed = now('commissionReversed');
  if (changed('reversalDate') && (reversed === null || reversed === undefined || reversed === '')) {
    throw new HttpError(400, 'Per la data dello storno serve anche l\'importo.', { field: 'commissionReversed' });
  }
  const [sign, start, end] = [now('signDate'), now('activationDate'), now('expiryDate')];
  // Scadenza calcolata da attivazione e durata: se cambiano quelle viene ricalcolata al salvataggio
  const auto = previous?.activationDate && previous.durationMonths ? addMonthsIso(String(previous.activationDate), Number(previous.durationMonths)) : null;
  const recomputed = !changed('expiryDate') && Boolean(now('durationMonths')) && end === auto;
  if (end && start && end < start && !recomputed && (changed('expiryDate') || changed('activationDate'))) {
    throw new HttpError(400, 'La scadenza è prima dell\'attivazione.', { field: changed('expiryDate') ? 'expiryDate' : 'activationDate' });
  }
  if (end && sign && end < sign && (changed('expiryDate') || changed('signDate'))) {
    throw new HttpError(400, 'La scadenza è prima della firma.', { field: changed('expiryDate') ? 'expiryDate' : 'signDate' });
  }
}

/** Sì, no o non indicato, dal valore già controllato qui sopra. */
export const yesNo = (v: unknown): boolean | null => (v === null || v === undefined || v === '' ? null : ['true', '1'].includes(String(v)));

/** Nome del fornitore scelto dall'elenco; un id che non esiste, o di un modulo spento, si rifiuta. */
export function supplierNameOf(id: number | null): string | null {
  if (id === null) return null;
  const r = Number.isInteger(id) ? sqlite.prepare('SELECT name FROM suppliers WHERE id = ?').get(id) as { name: string } | undefined : undefined;
  if (!r) throw new HttpError(400, 'Fornitore inesistente', { field: 'supplierId' });
  assertSupplierVisible('id', id, 'supplierId');
  return r.name;
}
