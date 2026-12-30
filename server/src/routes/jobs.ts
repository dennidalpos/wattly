import { Router } from 'express';
import { requireAuth } from '../middleware/auth.js';
import { contentDisposition, safeFileType } from '../middleware/security.js';
import { dismissJob, jobFor, jobOutcome, listJobs, stopJob } from '../services/system/jobs.js';

/** Lavori lunghi di chi è collegato (services/system/jobs.ts): elenco, esito, file, stop. */
export const jobsRouter = Router();
jobsRouter.use(requireAuth);
jobsRouter.use((_req, res, next) => { res.setHeader('Cache-Control', 'no-store'); next(); });

jobsRouter.get('/', (req, res) => { res.json({ jobs: listJobs(req.user!.id) }); });
jobsRouter.get('/:id', (req, res) => { res.json({ job: jobOutcome(req.user!.id, String(req.params.id)) }); });
jobsRouter.post('/:id/stop', (req, res) => { res.json({ job: stopJob(req.user!.id, String(req.params.id)) }); });
jobsRouter.delete('/:id', (req, res) => { dismissJob(req.user!.id, String(req.params.id)); res.json({ ok: true }); });

/** Un file preparato si scarica una volta sola, poi si toglie dal disco; con lo scaricamento interrotto resta. */
jobsRouter.get('/:id/file', (req, res, next) => {
  const userId = req.user!.id, id = String(req.params.id);
  const { file } = jobFor(userId, id);
  if (!file) { res.status(404).json({ error: 'File non trovato' }); return; }
  res.setHeader('Content-Type', file.type ?? safeFileType(file.name).type);
  res.setHeader('Content-Disposition', contentDisposition('attachment', file.name));
  if (file.data) { res.end(file.data); return; }
  // dotfiles: la cartella dati può stare in un percorso con cartelle che iniziano con un punto
  res.sendFile(file.path!, { dotfiles: 'allow', acceptRanges: false, etag: false, lastModified: false, cacheControl: false }, (err) => {
    if (!err) { try { dismissJob(userId, id); } catch { /* già tolto */ } } else if (!res.headersSent) next(err);
  });
});
