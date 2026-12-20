import { Router } from 'express';
import { eq } from 'drizzle-orm';
import { db } from '../db/connection.js';
import { supplyPoints, timelineEvents } from '../db/schema.js';
import { checkSupplyCode } from '../services/client-identity.js';
import { assertClientAccess, requireAuth } from '../middleware/auth.js';

export const supplyPointsRouter = Router();
supplyPointsRouter.use(requireAuth);

supplyPointsRouter.post('/', async (req, res, next) => {
  try {
    const body = req.body || {};
    const clientId = Number(body.clientId);
    if (!clientId) { res.status(400).json({ error: 'clientId obbligatorio' }); return; }
    const client = await assertClientAccess(clientId, req.user!);
    if (!client) { res.status(404).json({ error: 'Cliente non trovato o accesso negato' }); return; }

    const now = new Date().toISOString();
    const commodity = body.commodity === 'GAS' ? 'GAS' : 'LUCE';
    const code = checkSupplyCode(body.code, commodity, { user: req.user!, clientId, confirmed: body.confermaVoltura === true });
    const inserted = await db
      .insert(supplyPoints)
      .values({
        clientId,
        commodity,
        code,
        indirizzoUgualePrincipale: body.indirizzoUgualePrincipale ?? true,
        via: body.via || null,
        civico: body.civico || null,
        scalaInterno: body.scalaInterno || null,
        cap: body.cap || null,
        comune: body.comune || null,
        provincia: body.provincia ? String(body.provincia).toUpperCase() : null,
        titoloImmobile: body.titoloImmobile || null,
        catastoFoglio: body.catastoFoglio || null,
        catastoParticella: body.catastoParticella || null,
        catastoSubalterno: body.catastoSubalterno || null,
        tipologiaCliente: body.tipologiaCliente || null,
        mercatoAttuale: body.mercatoAttuale || 'LIBERO',
        fornitoreAttuale: body.fornitoreAttuale || null,
        distributore: body.distributore || null,
        potenzaImpegnataKw: body.potenzaImpegnataKw !== '' && body.potenzaImpegnataKw != null ? Number(body.potenzaImpegnataKw) : null,
        potenzaDisponibileKw: body.potenzaDisponibileKw !== '' && body.potenzaDisponibileKw != null ? Number(body.potenzaDisponibileKw) : null,
        tensione: body.tensione || null,
        fasi: body.fasi || null,
        consumoAnnuo: body.consumoAnnuo !== '' && body.consumoAnnuo != null ? Number(body.consumoAnnuo) : null,
        spesaAnnua: body.spesaAnnua !== '' && body.spesaAnnua != null ? Number(body.spesaAnnua) : null,
        gasUsiJson: body.gasUsi ? JSON.stringify(body.gasUsi) : (body.gasUsiJson || null),
        gasMatricola: body.gasMatricola || null,
        gasClasseCalibro: body.gasClasseCalibro || null,
        gasRemi: body.gasRemi || null,
        gasProfiloPrelievo: body.gasProfiloPrelievo ? String(body.gasProfiloPrelievo).toUpperCase() : null,
        gasLettura: body.gasLettura || null,
        opzioneTariffaria: body.opzioneTariffaria || null,
        codiceUso: body.codiceUso ? String(body.codiceUso).trim().toUpperCase() : null,
        notes: body.notes || null,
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
    if (existing.length === 0) { res.status(404).json({ error: 'Utenza non trovata' }); return; }

    const client = await assertClientAccess(existing[0].clientId, req.user!);
    if (!client) { res.status(403).json({ error: 'Accesso negato' }); return; }

    const b = req.body || {};
    const commodity = b.commodity ?? existing[0].commodity;
    const code = b.code !== undefined
      ? checkSupplyCode(b.code, commodity, { user: req.user!, clientId: existing[0].clientId, supplyPointId: id, previousCode: existing[0].code, confirmed: b.confermaVoltura === true })
      : existing[0].code;
    await db
      .update(supplyPoints)
      .set({
        commodity,
        code,
        indirizzoUgualePrincipale: b.indirizzoUgualePrincipale ?? existing[0].indirizzoUgualePrincipale,
        via: b.via !== undefined ? b.via : existing[0].via,
        civico: b.civico !== undefined ? b.civico : existing[0].civico,
        scalaInterno: b.scalaInterno !== undefined ? b.scalaInterno : existing[0].scalaInterno,
        cap: b.cap !== undefined ? b.cap : existing[0].cap,
        comune: b.comune !== undefined ? b.comune : existing[0].comune,
        provincia: b.provincia !== undefined ? (b.provincia ? String(b.provincia).toUpperCase() : null) : existing[0].provincia,
        titoloImmobile: b.titoloImmobile !== undefined ? b.titoloImmobile : existing[0].titoloImmobile,
        catastoFoglio: b.catastoFoglio !== undefined ? b.catastoFoglio : existing[0].catastoFoglio,
        catastoParticella: b.catastoParticella !== undefined ? b.catastoParticella : existing[0].catastoParticella,
        catastoSubalterno: b.catastoSubalterno !== undefined ? b.catastoSubalterno : existing[0].catastoSubalterno,
        tipologiaCliente: b.tipologiaCliente !== undefined ? b.tipologiaCliente : existing[0].tipologiaCliente,
        mercatoAttuale: b.mercatoAttuale !== undefined ? b.mercatoAttuale : existing[0].mercatoAttuale,
        fornitoreAttuale: b.fornitoreAttuale !== undefined ? b.fornitoreAttuale : existing[0].fornitoreAttuale,
        distributore: b.distributore !== undefined ? b.distributore : existing[0].distributore,
        potenzaImpegnataKw: b.potenzaImpegnataKw !== undefined ? (b.potenzaImpegnataKw === '' || b.potenzaImpegnataKw === null ? null : Number(b.potenzaImpegnataKw)) : existing[0].potenzaImpegnataKw,
        potenzaDisponibileKw: b.potenzaDisponibileKw !== undefined ? (b.potenzaDisponibileKw === '' || b.potenzaDisponibileKw === null ? null : Number(b.potenzaDisponibileKw)) : existing[0].potenzaDisponibileKw,
        tensione: b.tensione !== undefined ? b.tensione : existing[0].tensione,
        fasi: b.fasi !== undefined ? b.fasi : existing[0].fasi,
        consumoAnnuo: b.consumoAnnuo !== undefined ? (b.consumoAnnuo === '' || b.consumoAnnuo === null ? null : Number(b.consumoAnnuo)) : existing[0].consumoAnnuo,
        spesaAnnua: b.spesaAnnua !== undefined ? (b.spesaAnnua === '' || b.spesaAnnua === null ? null : Number(b.spesaAnnua)) : existing[0].spesaAnnua,
        gasUsiJson: b.gasUsi !== undefined ? JSON.stringify(b.gasUsi) : (b.gasUsiJson !== undefined ? b.gasUsiJson : existing[0].gasUsiJson),
        gasMatricola: b.gasMatricola !== undefined ? b.gasMatricola : existing[0].gasMatricola,
        gasClasseCalibro: b.gasClasseCalibro !== undefined ? b.gasClasseCalibro : existing[0].gasClasseCalibro,
        gasRemi: b.gasRemi !== undefined ? b.gasRemi : existing[0].gasRemi,
        gasProfiloPrelievo: b.gasProfiloPrelievo !== undefined ? (b.gasProfiloPrelievo ? String(b.gasProfiloPrelievo).toUpperCase() : null) : existing[0].gasProfiloPrelievo,
        gasLettura: b.gasLettura !== undefined ? b.gasLettura : existing[0].gasLettura,
        opzioneTariffaria: b.opzioneTariffaria !== undefined ? (b.opzioneTariffaria || null) : existing[0].opzioneTariffaria,
        codiceUso: b.codiceUso !== undefined ? (b.codiceUso ? String(b.codiceUso).trim().toUpperCase() : null) : existing[0].codiceUso,
        notes: b.notes !== undefined ? b.notes : existing[0].notes,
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
    if (existing.length === 0) { res.status(404).json({ error: 'Utenza non trovata' }); return; }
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
    eventDate: now.slice(0, 10),
    eventType: 'NOTA',
    title: `Utenza ${code} aggiunta come voltura/subentro`,
    description: 'Lo stesso codice è presente anche in un\'altra scheda cliente.',
    createdByUserId: userId,
    createdAt: now
  });
}
