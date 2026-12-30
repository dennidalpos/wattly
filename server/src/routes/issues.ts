import { Router } from 'express';
import { assertClientAccess, requireAuth } from '../middleware/auth.js';
import { scopeOf, viewerOf } from '../services/clients/data-scope.js';
import { acceptIssue, issueGroups, type IssueGroup } from '../services/clients/issues.js';

export const issuesRouter = Router();
issuesRouter.use(requireAuth);

const publicGroup = ({ keys: _keys, ...g }: IssueGroup) => g;

/** Tutti i clienti dell'utente, oppure uno solo (`clientId`) senza badare al portale o mandato scelto. */
issuesRouter.get('/', (req, res) => {
  const clientId = Number(req.query.clientId) || undefined;
  res.json({ issues: issueGroups(clientId ? req.user! : viewerOf(req), clientId ? null : scopeOf(req), clientId).map(publicGroup) });
});

issuesRouter.post('/accept', async (req, res) => {
  const clientId = Number(req.body?.clientId);
  if (!Number.isInteger(clientId) || clientId < 1 || !(await assertClientAccess(clientId, req.user!))) { res.status(404).json({ error: 'Cliente non trovato' }); return; }
  const changed = acceptIssue(req.user!, req.body?.wholeClient ? null : scopeOf(req), clientId, String(req.body?.code || ''), req.body?.accepted !== false);
  res.json({ ok: true, changed });
});
