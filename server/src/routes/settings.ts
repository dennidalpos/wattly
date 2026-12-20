import { Router } from 'express';
import { z } from 'zod';
import { requireAuth, requirePermission, can } from '../middleware/auth.js';
import { ADMIN_ONLY_SETTINGS, getSettings, saveSettings } from '../services/settings.js';

export const settingsRouter = Router();
settingsRouter.use(requireAuth);

settingsRouter.get('/', (req, res) => {
  const s: Record<string, unknown> = { ...getSettings() };
  if (!can(req.user, 'settings.manage')) for (const k of ADMIN_ONLY_SETTINGS) delete s[k];
  res.json({ settings: s });
});

/** Messaggi per i limiti dei campi: quelli di zod sono in inglese. */
const LIMITS: Record<string, string> = {
  orgName: 'Nome agenzia: da 2 a 80 caratteri',
  orgSubtitle: 'Sottotitolo: al massimo 120 caratteri',
  agencyName: 'Ragione sociale: al massimo 120 caratteri',
  expiryWarningDays: 'Avviso scadenze: da 15 a 365 giorni',
  backupDir: 'Cartella: al massimo 400 caratteri',
  backupKeep: 'Copie da tenere: da 1 a 365'
};

settingsRouter.put('/', requirePermission('settings.manage'), (req, res) => {
  const schema = z.object({
    orgName: z.string().trim().min(2).max(80).optional(),
    orgSubtitle: z.string().trim().max(120).optional(),
    agencyName: z.string().trim().max(120).optional(),
    autoSyncEnabled: z.boolean().optional(),
    autoSyncHour: z.number().int().min(0).max(23).optional(),
    expiryWarningDays: z.number().int().min(15).max(365).optional(),
    backupEnabled: z.boolean().optional(),
    backupHour: z.number().int().min(0).max(23).optional(),
    backupDir: z.string().trim().max(400).optional(),
    backupKeep: z.number().int().min(1).max(365).optional()
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    const field = String(parsed.error.issues[0]?.path[0] ?? '');
    res.status(400).json({ error: LIMITS[field] || 'Impostazioni non valide', field: field || undefined });
    return;
  }
  res.json({ settings: saveSettings(parsed.data) });
});
