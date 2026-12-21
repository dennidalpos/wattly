import { Router } from 'express';
import { sqlite } from '../db/connection.js';
import { assertClientAccess, can, HttpError, requireAuth, type AuthUser } from '../middleware/auth.js';
import { getMandate, listMandates, type MandateRow } from '../services/mandates.js';
import { applyPlansToMissing, findPlan, getPlan, plansOfMandate, validatePlan } from '../services/mandate-plans.js';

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
/** Mandati senza portale visibili all'utente. */
function manualMandates(user: AuthUser): MandateRow[] {
  return listMandates({ userId: can(user, 'mandates.manage') ? null : user.id }).filter((m) => !m.portalSync);
}

commissionPlansRouter.get('/', (req, res) => {
  const mandates = manualMandates(req.user!);
  const plans = mandates.flatMap((m) => plansOfMandate(m.id).map((p) => ({ ...p, mandateLabel: m.label, userId: m.userId, userName: m.userName })));
  res.json({
    plans,
    mandates: mandates
      .filter((m) => m.status !== 'CESSATO' || plans.some((p) => p.mandateId === m.id))
      .map((m) => ({ id: m.id, label: m.label, userId: m.userId, userName: m.userName, status: m.status, suppliers: m.suppliers }))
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
    const plan = mandate && mandate.userId === client.assignedAgentId
      ? findPlan(mandate.id, {
          supplierId: Number(q.supplierId) || null,
          commodity: String(q.commodity || 'LUCE'),
          offerName: String(q.offerName || '') || null,
          clientType: client.clientType,
          signDate: String(q.signDate || '') || null
        })
      : null;
    res.json({ plan });
  } catch (err) {
    next(err);
  }
});

commissionPlansRouter.post('/', (req, res) => {
  const b = req.body || {};
  if (!b.mandateId) throw new HttpError(400, 'Scegli il mandato', { field: 'mandateId' });
  const m = assertMandate(req.user!, b.mandateId);
  const f = validatePlan(m, b, null);
  const now = new Date().toISOString();
  const id = Number(
    sqlite
      .prepare(
        `INSERT INTO mandate_plans (mandate_id, supplier_id, client_type, commodity, offer_name, amount, valid_from, valid_to, notes, created_at, updated_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,?)`
      )
      .run(m.id, f.supplierId, f.clientType, f.commodity, f.offerName, f.amount, f.validFrom, f.validTo, f.notes, now, now).lastInsertRowid
  );
  res.status(201).json({ plan: getPlan(id) });
});

/** Applica i piani alle pratiche senza importo: un mandato, oppure tutti quelli visibili. `preview` conta senza scrivere. */
commissionPlansRouter.post('/apply', (req, res) => {
  const b = req.body || {};
  const mandates = b.mandateId ? [assertMandate(req.user!, b.mandateId)] : manualMandates(req.user!);
  res.json(applyPlansToMissing(mandates, b.preview === true));
});

commissionPlansRouter.put('/:id', (req, res) => {
  const { plan, mandate } = assertPlan(req.user!, req.params.id);
  const f = validatePlan(mandate, { ...plan, ...(req.body || {}) }, plan.id);
  sqlite
    .prepare(
      `UPDATE mandate_plans SET supplier_id = ?, client_type = ?, commodity = ?, offer_name = ?, amount = ?, valid_from = ?, valid_to = ?, notes = ?, updated_at = ?
       WHERE id = ?`
    )
    .run(f.supplierId, f.clientType, f.commodity, f.offerName, f.amount, f.validFrom, f.validTo, f.notes, new Date().toISOString(), plan.id);
  res.json({ plan: getPlan(plan.id) });
});

commissionPlansRouter.delete('/:id', (req, res) => {
  const { plan } = assertPlan(req.user!, req.params.id);
  sqlite.prepare('DELETE FROM mandate_plans WHERE id = ?').run(plan.id);
  res.json({ ok: true });
});
