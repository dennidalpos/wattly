// Riavvio di Wattly e ripristino di una copia dalle Impostazioni: solo l'Amministratore, non è un permesso che si può dare ad altri.
import { Router, type Request } from 'express';
import { sqlite } from '../db/connection.js';
import { verifyPassword } from '../db/init.js';
import { HttpError, requireAuth } from '../middleware/auth.js';
import { attemptKey, forgetFailures, refuseLocked, registerFailure } from '../middleware/login-attempts.js';
import { canRestart, INSTANCE, restartServer } from '../services/system/launcher.js';
import { refuseDuringLongWork } from '../services/system/long-work.js';
import { isAdminRole } from '../services/system/permissions.js';
import { listCopies, restoreRunning, restoreStatus, startRestore } from '../services/system/restore.js';
import { automaticsPaused, automaticsWaiting, lastRestore, markRestoreSeen } from '../services/system/restore-outcome.js';

export const systemRouter = Router();
systemRouter.use(requireAuth);

/** Risponde prima di chiudersi, con `instance` del server che si chiude: quando /api/health ne dà un altro, Wattly è ripartito. */
systemRouter.post('/restart', (req, res) => {
  if (!isAdminRole(req.user!.roleId)) throw new HttpError(403, 'Solo un Amministratore può riavviare Wattly');
  if (!canRestart()) throw new HttpError(409, 'Da qui Wattly non si può riavviare, perché nessuno lo riaccenderebbe: chiudilo e riaprilo dal PC su cui gira');
  if (restoreRunning()) throw new HttpError(409, 'È in corso un ripristino: Wattly riparte da solo quando ha finito');
  refuseDuringLongWork();
  console.log('[Wattly] Riavvio chiesto dalle Impostazioni');
  res.once('close', restartServer);
  res.json({ instance: INSTANCE });
});

systemRouter.use('/restore', (req, _res, next) => {
  if (!isAdminRole(req.user!.roleId)) throw new HttpError(403, 'Solo un Amministratore può ripristinare una copia');
  next();
});

/** A che punto è un ripristino, ed esito dell'ultimo. */
systemRouter.get('/restore', (_req, res) => {
  const last = lastRestore();
  res.json({ canRestart: canRestart(), ...restoreStatus(), last, waiting: Boolean(last) && automaticsPaused() && automaticsWaiting() });
});

/** Copie di una cartella: quella impostata, o quella indicata in `folder`. `refresh` = rileggila. */
systemRouter.get('/restore/copies', async (req, res) => {
  res.json(await listCopies(String(req.query.folder ?? '').trim().slice(0, 400), req.query.refresh === '1'));
});

/** La password di chi è collegato, con lo stesso conto dei tentativi dell'accesso. */
function askPassword(req: Request): void {
  const u = sqlite.prepare('SELECT username, email, password_hash as hash FROM users WHERE id = ?').get(req.user!.id) as { username: string | null; email: string | null; hash: string };
  const key = attemptKey(req, (u.username ?? u.email ?? '').toLowerCase());
  refuseLocked(key);
  if (!verifyPassword(String(req.body?.password ?? ''), u.hash)) {
    registerFailure(key);
    throw new HttpError(400, 'Password errata', { field: 'password' });
  }
  forgetFailures(key);
}

/** Risponde quando la richiesta è accettata; poi la pagina segue /restore finché Wattly riparte. */
systemRouter.post('/restore', async (req, res) => {
  if (!canRestart()) throw new HttpError(409, 'Da qui Wattly non si può riavviare, e un ripristino finisce con un riavvio: chiudi Wattly e riaprilo come fai di solito, poi riprova');
  if (typeof req.body?.copy !== 'string' || !req.body.copy) throw new HttpError(400, 'Dati inviati non validi');
  askPassword(req);
  const started = await startRestore(String(req.body.folder ?? '').trim().slice(0, 400), req.body.copy, req.user!.fullName);
  res.status(202).json({ ...started, instance: INSTANCE });
});

/** Esito letto: avvisi email e letture automatiche dei portali ripartono. */
systemRouter.post('/restore/seen', (_req, res) => {
  markRestoreSeen();
  res.json({ ok: true });
});
