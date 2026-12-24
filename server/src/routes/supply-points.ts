import { Router } from 'express';
import { eq } from 'drizzle-orm';
import { db } from '../db/connection.js';
import { supplyPoints, timelineEvents } from '../db/schema.js';
import { checkSupplyCode } from '../services/clients/client-identity.js';
import { assertClientAccess, HttpError, requireAuth } from '../middleware/auth.js';
import { validateCAP, validateGasProfile, validateProv } from '../../../shared/src/validators.js';
import { localDayOf } from '../../../shared/src/local-day.js';

export const supplyPointsRouter = Router();
supplyPointsRouter.use(requireAuth);

const TEXT_KEYS = ['via', 'civico', 'scalaInterno', 'cap', 'comune', 'provincia', 'titoloImmobile', 'catastoFoglio', 'catastoParticella', 'catastoSubalterno',
  'tipologiaCliente', 'mercatoAttuale', 'fornitoreAttuale', 'distributore', 'tensione', 'fasi', 'gasUsiJson', 'gasMatricola', 'gasClasseCalibro', 'gasRemi',
  'gasProfiloPrelievo', 'gasLettura', 'opzioneTariffaria', 'codiceUso', 'notes'] as const;
const UPPER_KEYS: readonly string[] = ['provincia', 'gasProfiloPrelievo', 'codiceUso'];
const NUMBER_KEYS = { potenzaImpegnataKw: 'Potenza impegnata', potenzaDisponibileKw: 'Potenza disponibile', consumoAnnuo: 'Consumo annuo', spesaAnnua: 'Spesa annua' } as const;
/** Usi del gas: riscaldamento, cottura, acqua calda, tecnologico, processo produttivo (come nella Scheda raccolta dati). */
const GAS_USES = ['risc', 'cottura', 'acqua', 'tec', 'proc'] as const;
const FORMATS = [
  ['cap', validateCAP, 'CAP non valido: sono 5 cifre.'],
  ['provincia', validateProv, 'Provincia inesistente: usa la sigla (es. MN), EE per l\'estero.'],
  ['gasProfiloPrelievo', validateGasProfile, 'Profilo di prelievo non valido (es. C3E1).']
] as const;

type SupplyFields = Partial<Record<(typeof TEXT_KEYS)[number], string | null> & Record<keyof typeof NUMBER_KEYS, number | null> & { indirizzoUgualePrincipale: boolean }>;

/** Numero scritto all'italiana: "3,5", "1.250,5". Per consumo e spesa anche "2.700" è duemilasettecento; per le potenze il punto è decimale. */
function italianNumber(raw: string, thousands: boolean): number {
  if (raw.includes(',') || (thousands && /^\d{1,3}(\.\d{3})+$/.test(raw))) return Number(raw.replace(/\./g, '').replace(',', '.'));
  return Number(raw);
}

/**
 * Campi dell'utenza presenti nella richiesta, in forma standard; quelli assenti non si toccano.
 * Come in client-identity.ts, i formati si controllano solo sui valori nuovi o cambiati.
 */
export function readSupplyFields(b: Record<string, unknown>, previous: Record<string, unknown> | null): SupplyFields {
  const out: SupplyFields = {};
  for (const k of TEXT_KEYS) {
    if (b[k] === undefined) continue;
    const v = String(b[k] ?? '').trim();
    out[k] = (UPPER_KEYS.includes(k) ? v.toUpperCase() : v) || null;
  }
  if (b.gasUsi !== undefined) {
    const uses = (b.gasUsi || {}) as Record<string, unknown>;
    out.gasUsiJson = GAS_USES.some((k) => uses[k]) ? JSON.stringify(Object.fromEntries(GAS_USES.map((k) => [k, Boolean(uses[k])]))) : null;
  }
  for (const [k, label] of Object.entries(NUMBER_KEYS) as Array<[keyof typeof NUMBER_KEYS, string]>) {
    if (b[k] === undefined) continue;
    const raw = String(b[k] ?? '').trim();
    // Il valore già salvato torna uguale (125,125 arriva come "125.125")
    const n = previous?.[k] === Number(raw) ? Number(raw) : italianNumber(raw, k === 'consumoAnnuo' || k === 'spesaAnnua');
    if (raw && (!Number.isFinite(n) || n < 0)) throw new HttpError(400, `${label}: serve un numero, zero o più.`, { field: k });
    out[k] = raw ? n : null;
  }
  for (const [k, valid, message] of FORMATS) {
    if (out[k] && out[k] !== previous?.[k] && !valid(out[k])) throw new HttpError(400, message, { field: k });
  }
  if (b.indirizzoUgualePrincipale != null) out.indirizzoUgualePrincipale = Boolean(b.indirizzoUgualePrincipale);
  return out;
}

supplyPointsRouter.post('/', async (req, res, next) => {
  try {
    const body = req.body || {};
    const clientId = Number(body.clientId);
    if (!clientId) { res.status(400).json({ error: 'clientId obbligatorio' }); return; }
    const client = await assertClientAccess(clientId, req.user!);
    if (!client) { res.status(404).json({ error: 'Cliente non trovato o accesso negato' }); return; }

    const now = new Date().toISOString();
    const commodity = body.commodity === 'GAS' ? 'GAS' : 'LUCE';
    const fields = readSupplyFields(body, null);
    const code = checkSupplyCode(body.code, commodity, { user: req.user!, clientId, confirmed: body.confermaVoltura === true });
    const inserted = await db
      .insert(supplyPoints)
      .values({
        clientId,
        commodity,
        code,
        ...fields,
        mercatoAttuale: fields.mercatoAttuale || 'LIBERO',
        createdAt: now,
        updatedAt: now
      })
      .returning();
    if (code && body.confermaVoltura === true) await noteVoltura(clientId, code, req.user!.id, now);

    res.status(201).json({ supplyPoint: inserted[0] });
  } catch (err) {
    next(err);
  }
});

supplyPointsRouter.put('/:id', async (req, res, next) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (isNaN(id)) { res.status(400).json({ error: 'ID non valido' }); return; }
    const existing = await db.select().from(supplyPoints).where(eq(supplyPoints.id, id)).limit(1);
    if (existing.length === 0) { res.status(404).json({ error: 'Fornitura non trovata' }); return; }

    const client = await assertClientAccess(existing[0].clientId, req.user!);
    if (!client) { res.status(403).json({ error: 'Accesso negato' }); return; }

    const b = req.body || {};
    const commodity = existing[0].commodity;
    // Le pratiche collegate sono di questa commodity: per l'altra serve un'utenza nuova
    if (b.commodity !== undefined && b.commodity !== commodity) throw new HttpError(400, 'Una fornitura luce non può diventare gas, e viceversa: aggiungi una nuova fornitura.', { field: 'commodity' });
    const fields = readSupplyFields(b, existing[0]);
    const code = b.code !== undefined
      ? checkSupplyCode(b.code, commodity, { user: req.user!, clientId: existing[0].clientId, supplyPointId: id, previousCode: existing[0].code, confirmed: b.confermaVoltura === true })
      : existing[0].code;
    await db
      .update(supplyPoints)
      .set({
        code,
        ...fields,
        updatedAt: new Date().toISOString()
      })
      .where(eq(supplyPoints.id, id));
    if (code && b.confermaVoltura === true && code !== existing[0].code) await noteVoltura(existing[0].clientId, code, req.user!.id, new Date().toISOString());

    const updated = await db.select().from(supplyPoints).where(eq(supplyPoints.id, id)).limit(1);
    res.json({ supplyPoint: updated[0] });
  } catch (err) {
    next(err);
  }
});

supplyPointsRouter.delete('/:id', async (req, res, next) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (isNaN(id)) { res.status(400).json({ error: 'ID non valido' }); return; }
    const existing = await db.select().from(supplyPoints).where(eq(supplyPoints.id, id)).limit(1);
    if (existing.length === 0) { res.status(404).json({ error: 'Fornitura non trovata' }); return; }
    const client = await assertClientAccess(existing[0].clientId, req.user!);
    if (!client) { res.status(403).json({ error: 'Accesso negato' }); return; }

    await db.delete(supplyPoints).where(eq(supplyPoints.id, id));
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

/** Nota in cronologia quando un POD/PDR già presente in un'altra scheda viene aggiunto dopo conferma. */
async function noteVoltura(clientId: number, code: string, userId: number, now: string) {
  await db.insert(timelineEvents).values({
    clientId,
    eventDate: localDayOf(now),
    eventType: 'NOTA',
    title: `Fornitura ${code} aggiunta come voltura/subentro`,
    description: 'Lo stesso codice è presente anche in un\'altra scheda cliente.',
    createdByUserId: userId,
    createdAt: now
  });
}
