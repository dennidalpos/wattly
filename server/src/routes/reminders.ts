import { Router } from 'express';
import { z } from 'zod';
import { requireAuth, requirePermission } from '../middleware/auth.js';
import { getMailSettings, lastReminders, reminderPreview, saveMailSettings, sendReminders, sendTestMail } from '../services/system/reminders.js';
import { automaticsPaused } from '../services/system/restore-outcome.js';

/** Avvisi email delle scadenze: impostazioni della casella, prova e invio (solo chi gestisce le impostazioni). */
export const remindersRouter = Router();
remindersRouter.use(requireAuth, requirePermission('settings.manage'));

const status = () => ({ settings: getMailSettings(), last: lastReminders(), preview: reminderPreview(), paused: automaticsPaused() });

remindersRouter.get('/', (_req, res) => { res.json(status()); });

const LIMITS: Record<string, string> = {
  host: 'Server di posta: solo il nome, es. smtp.example.com',
  port: 'Porta: da 1 a 65535',
  from: 'Mittente: email non valida',
  appUrl: 'Indirizzo del gestionale: deve iniziare con http:// o https://',
  password: 'Password: al massimo 200 caratteri'
};

remindersRouter.put('/', (req, res) => {
  const parsed = z.object({
    enabled: z.boolean(),
    hour: z.number().int().min(0).max(23),
    host: z.string().trim().max(200).regex(/^[A-Za-z0-9.:-]*$/),
    port: z.number().int().min(1).max(65535),
    security: z.enum(['ssl', 'starttls', 'none']),
    user: z.string().trim().max(200),
    from: z.union([z.literal(''), z.string().trim().email().max(200)]),
    appUrl: z.string().trim().max(200).regex(/^(https?:\/\/[^\s"<>]+)?$/),
    password: z.string().max(200).optional()
  }).safeParse(req.body);
  if (!parsed.success) {
    const field = String(parsed.error.issues[0]?.path[0] ?? '');
    res.status(400).json({ error: LIMITS[field] || 'Impostazioni non valide', field: field || undefined });
    return;
  }
  const { password, ...s } = parsed.data;
  if (s.enabled && (!s.host || !s.from)) {
    res.status(400).json({ error: 'Per attivare gli avvisi servono server di posta e mittente', field: s.host ? 'from' : 'host' });
    return;
  }
  saveMailSettings(s, password);
  res.json(status());
});

remindersRouter.post('/test', async (req, res) => {
  const to = z.string().trim().email().safeParse(req.body?.to);
  if (!to.success) { res.status(400).json({ error: 'Email non valida', field: 'to' }); return; }
  try {
    await sendTestMail(to.data);
    res.json({ ok: true });
  } catch (e) {
    res.status(502).json({ error: (e as Error).message });
  }
});

remindersRouter.post('/run', async (_req, res) => {
  const run = await sendReminders('manuale');
  if (run.ok) res.json(run);
  else res.status(502).json({ error: run.error });
});
