import { Router, type Request } from 'express';
import { sqlite } from '../db/connection.js';
import { assertClientAccess, can, HttpError, requireAuth, type AuthUser } from '../middleware/auth.js';
import { mandateOwner } from '../services/clients/data-scope.js';
import { affiliationKey } from '../services/suppliers/affiliations.js';
import { getMandate, listMandates, type MandateRow } from '../services/suppliers/mandates.js';
import { applyPlansToMissing, copyPlans, findPlan, getPlan, insertPlan, isLevelMissing, plansOfMandate, validatePlan } from '../services/contracts/mandate-plans.js';

/**
 * Piani provvigionali dei mandati senza portale (D5). L'agente gestisce quelli dei propri mandati,
 * admin e backoffice quelli di tutti.
 */
export const commissionPlansRouter = Router();
commissionPlansRouter.use(requireAuth);

function assertMandate(user: AuthUser, id: unknown): MandateRow {
  const m = getMandate(Number(id));
  if (!m || (!can(user, 'mandates.manage') && m.userId !== user.id)) throw new HttpError(404, 'Mandato non trovato');
  return m;
}
function assertPlan(user: AuthUser, id: unknown) {
  const plan = getPlan(Number(id));
  if (!plan) throw new HttpError(404, 'Importo non trovato');
  return { plan, mandate: assertMandate(user, plan.mandateId) };
}
/** Mandati senza portale dell'agente scelto in alto, o di tutti. */
function manualMandates(req: Request): MandateRow[] {
  return listMandates({ userId: mandateOwner(req) }).filter((m) => !m.portalSync);
}

const listedPlans = (mandates: MandateRow[]) =>
  mandates.flatMap((m) => plansOfMandate(m.id).map((p) => ({ ...p, mandateLabel: m.label, mandateCode: m.agentCode, affiliation: affiliationKey(m.agencyId), userId: m.userId, userName: m.userName })));

commissionPlansRouter.get('/', (req, res) => {
  const mandates = manualMandates(req);
  const plans = listedPlans(mandates);
  res.json({
    plans,
    // Scritti quando il portale non c'era: restano salvi e tornano a valere senza portale, intanto si possono solo leggere
    suspended: listedPlans(listMandates({ userId: mandateOwner(req) }).filter((m) => m.portalSync)),
    mandates: mandates
      .filter((m) => m.status !== 'CESSATO' || plans.some((p) => p.mandateId === m.id))
      .map((m) => ({ id: m.id, label: m.label, code: m.agentCode, affiliation: affiliationKey(m.agencyId), userId: m.userId, userName: m.userName, status: m.status, suppliers: m.suppliers, anySupplier: m.anySupplier }))
  });
});

/** Importo previsto dal piano per una pratica che si sta scrivendo. */
commissionPlansRouter.get('/match', async (req, res, next) => {
  try {
    const q = req.query;
    const client = await assertClientAccess(Number(q.clientId), req.user!);
    if (!client) { res.status(404).json({ error: 'Cliente non trovato o accesso negato' }); return; }
    const mandate = getMandate(Number(q.mandateId));
    // Il mandato di una pratica è sempre dell'agente che ha in carico il cliente
    if (!mandate || mandate.userId !== client.assignedAgentId) { res.json({ plan: null, levelMissing: false }); return; }
    const query = {
      supplierId: Number(q.supplierId) || null,
      commodity: String(q.commodity || 'LUCE'),
      offerName: String(q.offerName || '') || null,
      clientType: client.clientType,
      signDate: String(q.signDate || '') || null
    };
    const plan = findPlan(mandate.id, query);
    res.json({ plan, levelMissing: !plan && isLevelMissing(mandate.id, query) });
  } catch (err) {
    next(err);
  }
});

commissionPlansRouter.post('/', (req, res) => {
  const b = req.body || {};
  if (!b.mandateId) throw new HttpError(400, 'Scegli il mandato', { field: 'mandateId' });
  const m = assertMandate(req.user!, b.mandateId);
  const f = validatePlan(m, b, null);
  const id = insertPlan(m.id, f);
  res.status(201).json({ plan: getPlan(id) });
});

/** Copia gli importi da un mandato a un altro, tra quelli che l'utente può gestire. */
commissionPlansRouter.post('/copy', (req, res) => {
  const b = req.body || {};
  if (!b.fromMandateId) throw new HttpError(400, 'Scegli il mandato', { field: 'fromMandateId' });
  if (!b.toMandateId) throw new HttpError(400, 'Scegli il mandato', { field: 'toMandateId' });
  const [from, to] = [assertMandate(req.user!, b.fromMandateId), assertMandate(req.user!, b.toMandateId)];
  if (to.portalSync) throw new HttpError(409, 'Questo mandato ha un portale: i piani provvigionali arrivano dalla sincronizzazione', { field: 'toMandateId' });
  res.json(copyPlans(from, to));
});

/** Applica i piani alle pratiche senza importo: un mandato, un'agenzia (`affiliation`), oppure tutti quelli visibili. `preview` conta senza scrivere. */
commissionPlansRouter.post('/apply', (req, res) => {
  const b = req.body || {};
  const mandates = b.mandateId ? [assertMandate(req.user!, b.mandateId)] : manualMandates(req).filter((m) => !b.affiliation || affiliationKey(m.agencyId) === b.affiliation);
  res.json(applyPlansToMissing(mandates, b.preview === true));
});

commissionPlansRouter.put('/:id', (req, res) => {
  const { plan, mandate } = assertPlan(req.user!, req.params.id);
  const f = validatePlan(mandate, { ...plan, ...req.body }, plan.id);
  sqlite
    .prepare(
      `UPDATE mandate_plans SET supplier_id = ?, client_type = ?, commodity = ?, offer_name = ?, level = ?, amount = ?, valid_from = ?, valid_to = ?, notes = ?, updated_at = ?
       WHERE id = ?`
    )
    .run(f.supplierId, f.clientType, f.commodity, f.offerName, f.level, f.amount, f.validFrom, f.validTo, f.notes, new Date().toISOString(), plan.id);
  res.json({ plan: getPlan(plan.id) });
});

commissionPlansRouter.delete('/:id', (req, res) => {
  const { plan } = assertPlan(req.user!, req.params.id);
  sqlite.prepare('DELETE FROM mandate_plans WHERE id = ?').run(plan.id);
  res.json({ ok: true });
});
