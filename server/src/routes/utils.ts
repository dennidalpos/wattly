import { Router } from 'express';
import { findComuneByBelfiore, findComuneByName, findStatoEsteroByName, searchComuni } from '../../../shared/src/comuni-belfiore.js';
import { requireAuth } from '../middleware/auth.js';
import { checkVies } from '../services/clients/vies.js';

export const utilsRouter = Router();
utilsRouter.use(requireAuth);

utilsRouter.get('/comuni', (req, res) => {
  const q = String(req.query.q || '').trim();
  const limitRaw = parseInt(String(req.query.limit || '15'), 10);
  const limit = isNaN(limitRaw) ? 15 : Math.max(1, Math.min(limitRaw, 30));
  res.json({ comuni: searchComuni(q, limit) });
});

utilsRouter.get('/comuni/by-belfiore/:code', (req, res) => {
  const comune = findComuneByBelfiore(req.params.code);
  res.json({ comune });
});

utilsRouter.get('/comuni/by-name', (req, res) => {
  const name = String(req.query.name || '').trim();
  res.json({ comune: findComuneByName(name) || findStatoEsteroByName(name) });
});

/** Solo su richiesta dell'utente (pulsante "Verifica" accanto alla partita IVA). */
utilsRouter.post('/vies', async (req, res) => {
  res.json(await checkVies(req.body?.vatNumber));
});
