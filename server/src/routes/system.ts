// Riavvio di Wattly dalle Impostazioni: solo l'Amministratore, non è un permesso che si può dare ad altri.
import { Router } from 'express';
import { HttpError, requireAuth } from '../middleware/auth.js';
import { canRestart, INSTANCE, restartServer } from '../services/system/launcher.js';
import { refuseDuringLongWork } from '../services/system/long-work.js';
import { isAdminRole } from '../services/system/permissions.js';

export const systemRouter = Router();
systemRouter.use(requireAuth);

/** Risponde prima di chiudersi, con `instance` del server che si chiude: quando /api/health ne dà un altro, Wattly è ripartito. */
systemRouter.post('/restart', (req, res) => {
  if (!isAdminRole(req.user!.roleId)) throw new HttpError(403, 'Solo un Amministratore può riavviare Wattly');
  if (!canRestart()) throw new HttpError(409, 'Da qui Wattly non si può riavviare, perché nessuno lo riaccenderebbe: chiudilo e riaprilo dal PC su cui gira');
  refuseDuringLongWork();
  console.log('[Wattly] Riavvio chiesto dalle Impostazioni');
  res.once('close', restartServer);
  res.json({ instance: INSTANCE });
});
