// Riavvio di Wattly e ripristino di una copia dalle Impostazioni: solo l'Amministratore, non è un permesso che si può dare ad altri.
import { Router } from 'express';
import { askPassword } from '../middleware/ask-password.js';
import { HttpError, requireAuth } from '../middleware/auth.js';
import { currentName } from '../services/system/backup.js';
import { canRestart, INSTANCE, restartServer } from '../services/system/launcher.js';
import { isAdminRole } from '../services/system/permissions.js';
import { listCopies, refuseRestart, restoreStatus, startRestore } from '../services/system/restore.js';
import { automaticsPaused, automaticsWaiting, lastRestore, markRestoreSeen } from '../services/system/restore-outcome.js';
import { exportProfile } from '../services/system/profile-file.js';
import { cancelProfileImport, confirmProfileRestore, openProfile, receiveProfile } from '../services/system/profile-restore.js';
import { auditNow } from '../middleware/security.js';

export const systemRouter = Router();
systemRouter.use(requireAuth);

/** Risponde prima di chiudersi, con `instance` del server che si chiude: quando /api/health ne dà un altro, Wattly è ripartito. */
systemRouter.post('/restart', (req, res) => {
  if (!isAdminRole(req.user!.roleId)) throw new HttpError(403, 'Solo un Amministratore può riavviare Wattly');
  if (!canRestart()) throw new HttpError(409, 'Da qui Wattly non si può riavviare, perché nessuno lo riaccenderebbe: chiudilo e riaprilo dal PC su cui gira');
  refuseRestart();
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
  if (last?.safety) last.safety = currentName(last.safety);
  res.json({ canRestart: canRestart(), ...restoreStatus(), last, waiting: Boolean(last) && automaticsPaused() && automaticsWaiting() });
});

/** Copie di una cartella: quella impostata, o quella indicata in `folder`. `refresh` = rileggila. */
systemRouter.get('/restore/copies', async (req, res) => {
  res.json(await listCopies(String(req.query.folder ?? '').trim().slice(0, 400), req.query.refresh === '1'));
});

/** Risponde quando la richiesta è accettata; poi la pagina segue /restore finché Wattly riparte. */
systemRouter.post('/restore', async (req, res) => {
  if (!canRestart()) throw new HttpError(409, 'Da qui Wattly non si può riavviare, e un ripristino finisce con un riavvio: chiudi Wattly e riaprilo come fai di solito, poi riprova');
  if (typeof req.body?.copy !== 'string' || !req.body.copy) throw new HttpError(400, 'Dati inviati non validi');
  askPassword(req);
  const started = await startRestore(String(req.body.folder ?? '').trim().slice(0, 400), req.body.copy, req.user!.fullName);
  res.status(202).json({ ...started, instance: INSTANCE });
});

/** Esito letto: avvisi email e letture automatiche dei portali ripartono e la cartella di sicurezza viene rimossa. */
systemRouter.post('/restore/seen', async (_req, res) => {
  await markRestoreSeen();
  res.json({ ok: true });
});

// ---------------- Backup e ripristino singoli profili (.wattly-profilo) ----------------

/** Esporta un singolo profilo completo: un utente esporta il proprio, un Amministratore qualsiasi profilo. */
systemRouter.post('/profiles/export', async (req, res, next) => {
  const stop = new AbortController();
  res.on('close', () => { if (!res.writableEnded) stop.abort(); });
  try {
    const requestedId = req.body?.userId ? Number(req.body.userId) : req.user!.id;
    const isAdmin = isAdminRole(req.user!.roleId);
    if (requestedId !== req.user!.id && !isAdmin) {
      throw new HttpError(403, 'Puoi esportare solo il tuo profilo');
    }
    const includePortalPassword = req.body?.includePortalPassword === true;
    const filePassword = String(req.body?.filePassword ?? '');
    if (filePassword && filePassword.length < 10) {
      throw new HttpError(400, 'La password del file deve avere almeno 10 caratteri', { field: 'filePassword' });
    }
    if (includePortalPassword) askPassword(req);
    const out = await exportProfile(requestedId, { includePortalPassword, filePassword, adminView: isAdmin }, stop.signal);
    auditNow(req, res, `user=${requestedId}&pwd=${includePortalPassword ? 1 : 0}`);
    res.setHeader('X-Wattly-Profile-Counts', JSON.stringify(out.counts));
    res.download(out.path, out.name, { dotfiles: 'allow' }, (err) => {
      void out.remove();
      if (err && !res.headersSent) next(err);
    });
  } catch (err) {
    if (!stop.signal.aborted) next(err);
  }
});

systemRouter.use('/profiles/import', (_req, _res, next) => {
  if (!isAdminRole(_req.user!.roleId)) throw new HttpError(403, 'Solo un Amministratore può ripristinare un profilo');
  next();
});

systemRouter.post('/profiles/import', async (req, res, next) => {
  const stop = new AbortController();
  res.on('close', () => { if (!res.writableEnded) stop.abort(); });
  try {
    const declared = Number(req.headers['content-length'] || 0);
    const r = await receiveProfile(req.user!.id, req, declared, stop.signal);
    res.json(r);
  } catch (err) {
    if (!stop.signal.aborted) next(err);
  }
});

systemRouter.post('/profiles/import/open', async (req, res, next) => {
  const stop = new AbortController();
  res.on('close', () => { if (!res.writableEnded) stop.abort(); });
  try {
    const code = String(req.body?.code || '');
    const filePassword = String(req.body?.filePassword || '');
    res.json(await openProfile(req.user!.id, code, filePassword, stop.signal));
  } catch (err) {
    if (!stop.signal.aborted) next(err);
  }
});

systemRouter.post('/profiles/import/confirm', async (req, res, next) => {
  try {
    const b = req.body || {};
    const code = String(b.code || '');
    const mode = b.mode === 'create' ? 'create' : 'existing';
    const strategy = b.strategy === 'replace' ? 'replace' : 'merge';
    const result = await confirmProfileRestore(req.user!.id, code, {
      mode,
      targetUserId: b.targetUserId ? Number(b.targetUserId) : null,
      newUsername: b.newUsername ? String(b.newUsername) : undefined,
      newPassword: b.newPassword ? String(b.newPassword) : undefined,
      strategy
    }, () => askPassword(req));
    res.json(result);
  } catch (err) {
    next(err);
  }
});

systemRouter.post('/profiles/import/cancel', async (req, res) => {
  await cancelProfileImport(req.user!.id, String(req.body?.code || ''));
  res.json({ ok: true });
});
