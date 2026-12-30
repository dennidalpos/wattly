import { Router } from 'express';
import { findComuneByBelfiore, findComuneByName, findStatoEsteroByName, provincesOfComune, searchComuni } from '../../../shared/src/comuni-belfiore.js';
import { birthProvinceOk, isPastProvince, validateProv } from '../../../shared/src/validators.js';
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

/** Verifica autorevole offline ISTAT/Belfiore di comuni/province e codici Belfiore dei CF. */
utilsRouter.post('/validate-places', (req, res) => {
  const rawPlaces = Array.isArray(req.body?.places) ? req.body.places : [];
  const rawBelf = Array.isArray(req.body?.belfiore) ? req.body.belfiore : [];
  const places: Record<string, { known: boolean; ok: boolean; expectedProvs: string[] }> = {};
  for (const item of rawPlaces.slice(0, 30)) {
    const key = String(item?.key || '').trim();
    if (!key) continue;
    const comune = String(item?.comune || '').trim();
    const prov = String(item?.prov || '').trim().toUpperCase();
    if (!comune) {
      places[key] = { known: false, ok: true, expectedProvs: [] };
      continue;
    }
    if (prov === 'EE') {
      const est = findStatoEsteroByName(comune);
      places[key] = { known: Boolean(est), ok: true, expectedProvs: est ? ['EE'] : [] };
      continue;
    }
    const provs = provincesOfComune(comune);
    if (provs.length === 0) {
      const est = findStatoEsteroByName(comune);
      if (est) {
        places[key] = { known: true, ok: !prov || prov === 'EE', expectedProvs: ['EE'] };
      } else {
        places[key] = { known: false, ok: true, expectedProvs: [] };
      }
      continue;
    }
    const ok = !prov || !validateProv(prov) || isPastProvince(prov) || (item?.birth === true ? birthProvinceOk(prov, provs) : provs.includes(prov));
    places[key] = { known: true, ok, expectedProvs: provs };
  }
  const belfiore: Record<string, { belf: string; nome: string; prov: string } | null> = {};
  for (const raw of rawBelf.slice(0, 10)) {
    const code = String(raw || '').trim().toUpperCase();
    if (!/^[A-Z]\d{3}$/.test(code)) continue;
    const found = findComuneByBelfiore(code);
    belfiore[code] = found ? { belf: found.belf, nome: found.nome, prov: found.prov } : null;
  }
  res.json({ places, belfiore });
});

/** Solo su richiesta dell'utente (pulsante "Verifica" accanto alla partita IVA). */
utilsRouter.post('/vies', async (req, res) => {
  res.json(await checkVies(req.body?.vatNumber));
});
