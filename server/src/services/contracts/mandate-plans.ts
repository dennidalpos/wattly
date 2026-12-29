import { sqlite } from '../../db/connection.js';
import { HttpError } from '../../middleware/auth.js';
import { assertSupplierVisible, hiddenSupplier } from '../modules/module-scope.js';
import { getMandate, levelAt, levelText, sellsSupplier, type MandateRow } from '../suppliers/mandates.js';
import { parseDateFlexible } from '../../../../shared/src/validators.js';
import { localDay } from '../../../../shared/src/local-day.js';

/**
 * Piani provvigionali inseriti a mano (D5) per i mandati senza portale: mandati diretti e agenzie senza modulo portale.
 * Con un portale i piani arrivano dalla sincronizzazione (`commission_plans`) e le provvigioni dal portale stesso.
 *
 * Una riga vale per un fornitore del mandato; livello, tipo cliente, fornitura e offerta vuoti significano "tutti".
 * Una riga con un livello vale solo se è quello dell'agente (scritto nel mandato) alla data di stipula.
 * Per una pratica vale la riga più precisa tra quelle valide a quella data: prima l'offerta, poi il livello, poi il
 * tipo cliente, poi la fornitura. Due righe con gli stessi criteri non possono avere periodi sovrapposti.
 */
const PLAN_PROFILES = ['PRIVATE', 'BUSINESS', 'CONDOMINIUM'] as const;
const PLAN_COMMODITIES = ['LUCE', 'GAS', 'DUAL'] as const;

interface MandatePlanRow {
  id: number;
  mandateId: number;
  supplierId: number;
  supplierName: string;
  clientType: string | null;
  commodity: string | null;
  offerName: string | null;
  level: string | null;
  amount: number;
  validFrom: string | null;
  validTo: string | null;
  notes: string | null;
  updatedAt: string;
}

type MandatePlanFields = Omit<MandatePlanRow, 'id' | 'mandateId' | 'supplierName' | 'updatedAt'>;

const PLAN_SQL = `
  SELECT p.id, p.mandate_id as mandateId, p.supplier_id as supplierId, s.name as supplierName, p.client_type as clientType,
         p.commodity, p.offer_name as offerName, p.level, p.amount, p.valid_from as validFrom, p.valid_to as validTo, p.notes, p.updated_at as updatedAt
  FROM mandate_plans p JOIN suppliers s ON s.id = p.supplier_id`;

export function plansOfMandate(mandateId: number): MandatePlanRow[] {
  return sqlite.prepare(`${PLAN_SQL} WHERE p.mandate_id = ? ORDER BY s.name, p.offer_name, p.level, p.id`).all(mandateId) as unknown as MandatePlanRow[];
}

export function getPlan(id: number): MandatePlanRow | null {
  return (sqlite.prepare(`${PLAN_SQL} WHERE p.id = ?`).get(id) as unknown as MandatePlanRow | undefined) ?? null;
}

const offerKey = (v: string | null | undefined) => (v || '').trim().replace(/\s+/g, ' ').toLowerCase();

const text = (v: unknown): string | null => {
  const s = v == null ? '' : String(v).trim().replace(/\s+/g, ' ');
  return s || null;
};

function dateField(v: unknown, field: string): string | null {
  const s = text(v);
  if (!s) return null;
  if (parseDateFlexible(s)?.iso !== s) throw new HttpError(400, 'Data non valida', { field });
  return s;
}

function choice(v: unknown, allowed: readonly string[], field: string): string | null {
  const s = text(v);
  if (!s) return null;
  if (!allowed.includes(s)) throw new HttpError(400, 'Valore non ammesso', { field });
  return s;
}

/** Importo in euro: accetta numeri e testo italiano ("1.250,50"). */
function amountField(v: unknown): number {
  let s = v == null ? '' : String(v).trim();
  // Il testo "1.250" è milleduecentocinquanta, non 1,25
  if (s.includes(',') || (typeof v === 'string' && /^\d{1,3}(\.\d{3})+$/.test(s))) s = s.replace(/\./g, '').replace(',', '.');
  const n = s === '' ? NaN : Number(s);
  if (!Number.isFinite(n) || n < 0) throw new HttpError(400, "Indica l'importo della provvigione in euro", { field: 'amount' });
  return Math.round(n * 100) / 100;
}

/** Controlla i dati scritti dall'utente prima di salvare una riga del piano. */
export function validatePlan(mandate: MandateRow, b: Record<string, unknown>, planId: number | null): MandatePlanFields {
  if (mandate.portalSync) throw new HttpError(409, 'Questo mandato ha un portale: i piani provvigionali arrivano dalla sincronizzazione');
  const supplierId = Number(b.supplierId);
  if (!Number.isInteger(supplierId) || !sqlite.prepare('SELECT 1 FROM suppliers WHERE id = ?').get(supplierId)) {
    throw new HttpError(400, 'Scegli il fornitore', { field: 'supplierId' });
  }
  // Un'agenzia senza elenco fornitori li ammette tutti (come in Nuova pratica)
  if (!sellsSupplier(mandate, supplierId)) throw new HttpError(400, 'Il fornitore non è tra quelli del mandato', { field: 'supplierId' });
  // Un importo già scritto si può correggere anche con il modulo del fornitore spento
  if (planId === null || getPlan(planId)?.supplierId !== supplierId) assertSupplierVisible('id', supplierId, 'supplierId');
  const f: MandatePlanFields = {
    supplierId,
    clientType: choice(b.clientType, PLAN_PROFILES, 'clientType'),
    commodity: choice(b.commodity, PLAN_COMMODITIES, 'commodity'),
    offerName: text(b.offerName),
    level: levelText(b.level),
    amount: amountField(b.amount),
    validFrom: dateField(b.validFrom, 'validFrom'),
    validTo: dateField(b.validTo, 'validTo'),
    notes: text(b.notes)
  };
  if (f.validFrom && f.validTo && f.validTo < f.validFrom) throw new HttpError(400, 'La fine validità è prima dell\'inizio', { field: 'validTo' });
  const clash = plansOfMandate(mandate.id).find(
    (p) =>
      p.id !== planId && p.supplierId === f.supplierId && p.clientType === f.clientType && p.commodity === f.commodity &&
      offerKey(p.offerName) === offerKey(f.offerName) && offerKey(p.level) === offerKey(f.level) &&
      (p.validFrom || '') <= (f.validTo || '9999') && (f.validFrom || '') <= (p.validTo || '9999')
  );
  if (clash) {
    throw new HttpError(409, 'Esiste già un importo con gli stessi criteri in questo periodo: modificalo, oppure indica la sua fine validità', {
      field: 'validFrom', planId: clash.id
    });
  }
  return f;
}

interface PlanQuery { supplierId: number | null; commodity: string; offerName: string | null; clientType: string; signDate: string | null }

/** Riga del piano che vale per una pratica con il livello dell'agente (null = non indicato), o null. */
export function pickPlan(plans: MandatePlanRow[], q: PlanQuery, level: string | null): MandatePlanRow | null {
  const date = q.signDate || localDay();
  let best: MandatePlanRow | null = null;
  let bestScore = -1;
  for (const p of plans) {
    if (p.supplierId !== q.supplierId) continue;
    if (p.clientType && p.clientType !== q.clientType) continue;
    if (p.commodity && p.commodity !== q.commodity) continue;
    if (p.offerName && offerKey(p.offerName) !== offerKey(q.offerName)) continue;
    if (p.level && offerKey(p.level) !== offerKey(level)) continue;
    if ((p.validFrom && date < p.validFrom) || (p.validTo && date > p.validTo)) continue;
    const score = (p.offerName ? 8 : 0) + (p.level ? 4 : 0) + (p.clientType ? 2 : 0) + (p.commodity ? 1 : 0);
    // A parità di criteri (possibile solo dopo l'unione di due fornitori) vale la riga con l'inizio più recente
    if (score > bestScore || (score === bestScore && (p.validFrom || '') > (best?.validFrom || ''))) { best = p; bestScore = score; }
  }
  return best;
}

export function findPlan(mandateId: number, q: PlanQuery): MandatePlanRow | null {
  const m = getMandate(mandateId);
  return m && !m.portalSync ? pickPlan(plansOfMandate(mandateId), q, levelAt(m.levels, q.supplierId, q.signDate || localDay())) : null;
}

/** Vero se per la pratica ci sono solo importi di un livello e nel mandato manca quello dell'agente per il fornitore. */
export function isLevelMissing(mandateId: number, q: PlanQuery): boolean {
  const m = getMandate(mandateId);
  if (!m || m.portalSync || levelAt(m.levels, q.supplierId, q.signDate || localDay()) !== null) return false;
  const plans = plansOfMandate(mandateId);
  return !pickPlan(plans, q, null) && plans.some((p) => p.level && pickPlan([p], q, p.level));
}

/**
 * Copia gli importi di un mandato in un altro. Si saltano i fornitori che il mandato di arrivo non ha e gli importi che
 * coprono criteri e periodo di uno già presente: quelli già scritti non cambiano.
 */
export function copyPlans(from: MandateRow, to: MandateRow): { copied: number; existing: number; otherSuppliers: number } {
  if (from.id === to.id) throw new HttpError(400, 'Scegli due mandati diversi', { field: 'toMandateId' });
  const out = { copied: 0, existing: 0, otherSuppliers: 0 };
  const rows = plansOfMandate(from.id);
  sqlite.exec('BEGIN IMMEDIATE');
  try {
    for (const p of rows) {
      if (!sellsSupplier(to, p.supplierId) || hiddenSupplier('id', p.supplierId)) { out.otherSuppliers++; continue; }
      let f: MandatePlanFields;
      try { f = validatePlan(to, { ...p }, null); } catch (e) {
        if (e instanceof HttpError && e.details?.planId) { out.existing++; continue; }
        throw e;
      }
      insertPlan(to.id, f);
      out.copied++;
    }
    sqlite.exec('COMMIT');
  } catch (e) {
    sqlite.exec('ROLLBACK');
    throw e;
  }
  return out;
}

export function insertPlan(mandateId: number, f: MandatePlanFields): number {
  const now = new Date().toISOString();
  return Number(sqlite.prepare(
    `INSERT INTO mandate_plans (mandate_id, supplier_id, client_type, commodity, offer_name, level, amount, valid_from, valid_to, notes, created_at, updated_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`
  ).run(mandateId, f.supplierId, f.clientType, f.commodity, f.offerName, f.level, f.amount, f.validFrom, f.validTo, f.notes, now, now).lastInsertRowid);
}

/**
 * Scrive la provvigione attesa sulle pratiche dei mandati indicati che non hanno alcun importo.
 * Non tocca importi già presenti, pratiche KO e pratiche arrivate da un portale. Con `preview` conta soltanto.
 */
export function applyPlansToMissing(mandates: MandateRow[], preview: boolean): { missing: number; matched: number; total: number } {
  const rowsOf = sqlite.prepare(
    `SELECT c.id, c.supplier_id as supplierId, c.commodity, c.offer_name as offerName, c.sign_date as signDate, cl.client_type as clientType
     FROM contracts c JOIN clients cl ON cl.id = c.client_id
     WHERE c.mandate_id = ? AND c.commission_expected IS NULL AND c.commission_paid IS NULL AND c.status <> 'KO' AND c.portal_status IS NULL`
  );
  const upd = sqlite.prepare('UPDATE contracts SET commission_expected = ?, updated_at = ? WHERE id = ?');
  const now = new Date().toISOString();
  const out = { missing: 0, matched: 0, total: 0 };
  sqlite.exec('BEGIN IMMEDIATE');
  try {
    for (const m of mandates) {
      if (m.portalSync) continue;
      const plans = plansOfMandate(m.id);
      for (const r of rowsOf.all(m.id) as unknown as Array<PlanQuery & { id: number }>) {
        out.missing++;
        const plan = pickPlan(plans, r, levelAt(m.levels, r.supplierId, r.signDate || localDay()));
        if (!plan) continue;
        out.matched++;
        out.total += plan.amount;
        if (!preview) upd.run(plan.amount, now, r.id);
      }
    }
    sqlite.exec('COMMIT');
  } catch (e) {
    sqlite.exec('ROLLBACK');
    throw e;
  }
  out.total = Math.round(out.total * 100) / 100;
  return out;
}
