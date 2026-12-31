import { Router, type Request } from 'express';
import { z } from 'zod';
import { requireAuth, requirePermission, can } from '../middleware/auth.js';
import { backupDirProblem } from '../services/system/backup.js';
import { changeTextCase } from '../db/text-case.js';
import { TEXT_CASES } from '../../../shared/src/text-case.js';
import { isAdminRole } from '../services/system/permissions.js';
import { BACKUP_SETTINGS, getSettings, saveSettings, LOGO_DATA_URL_RE, LOGO_MAX_BYTES } from '../services/system/settings.js';

export const settingsRouter = Router();
settingsRouter.use(requireAuth);

/** Il logo non viaggia con le impostazioni (è grande): si legge da /api/auth/org-logo, qui basta sapere se c'è. La durata del registro è in /api/audit. */
function publicSettings(req: Request) {
  const { orgLogo, auditMonths: _auditMonths, ...rest } = getSettings();
  const s: Record<string, unknown> = { ...rest, hasLogo: Boolean(orgLogo) };
  if (!can(req.user, 'settings.manage') && !can(req.user, 'backup.manage')) for (const k of BACKUP_SETTINGS) delete s[k];
  return s;
}

settingsRouter.get('/', (req, res) => {
  res.json({ settings: publicSettings(req) });
});

/** Messaggi per i limiti dei campi: quelli di zod sono in inglese. */
const LIMITS: Record<string, string> = {
  orgName: 'Nome agenzia: da 2 a 80 caratteri, oppure vuoto',
  orgSubtitle: 'Sottotitolo: al massimo 120 caratteri',
  agencyName: 'Ragione sociale: al massimo 120 caratteri',
  expiryWarningDays: 'Avviso scadenze: da 15 a 365 giorni',
  waitingDraftDays: 'Bozze da firmare: da 1 a 365 giorni',
  waitingSignedDays: 'Pratiche firmate da caricare: da 1 a 365 giorni',
  waitingProcessDays: 'Pratiche in lavorazione o in verifica: da 1 a 365 giorni',
  backupDir: 'Cartella: al massimo 400 caratteri',
  backupKeep: 'Copie da tenere: da 1 a 365',
  orgLogo: 'Logo: immagine PNG, JPEG, WebP o SVG fino a 512 KB'
};

settingsRouter.put('/', requirePermission('settings.manage', 'backup.manage'), (req, res) => {
  const schema = z.object({
    orgName: z.string().trim().max(80).refine((v) => v.length !== 1).optional(),
    orgSubtitle: z.string().trim().max(120).optional(),
    agencyName: z.string().trim().max(120).optional(),
    autoSyncEnabled: z.boolean().optional(),
    autoSyncHour: z.number().int().min(0).max(23).optional(),
    mapsEnabled: z.boolean().optional(),
    worksAlone: z.boolean().optional(),
    textCase: z.enum(TEXT_CASES).optional(),
    expiryWarningDays: z.number().int().min(15).max(365).optional(),
    waitingDraftDays: z.number().int().min(1).max(365).optional(),
    waitingSignedDays: z.number().int().min(1).max(365).optional(),
    waitingProcessDays: z.number().int().min(1).max(365).optional(),
    backupEnabled: z.boolean().optional(),
    backupHour: z.number().int().min(0).max(23).optional(),
    backupDir: z.string().trim().max(400).optional(),
    backupKeep: z.number().int().min(1).max(365).optional(),
    orgLogo: z.string().max(Math.ceil(LOGO_MAX_BYTES * 4 / 3) + 64).refine((v) => v === '' || LOGO_DATA_URL_RE.test(v)).optional()
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    const field = String(parsed.error.issues[0]?.path[0] ?? '');
    res.status(400).json({ error: LIMITS[field] || 'Impostazioni non valide', field: field || undefined });
    return;
  }
  // Con il solo permesso delle copie si salvano solo le loro impostazioni
  if (!can(req.user, 'settings.manage') && Object.keys(parsed.data).some((k) => !(BACKUP_SETTINGS as readonly string[]).includes(k))) {
    res.status(403).json({ error: 'Il tuo ruolo non ha il permesso per questa operazione' });
    return;
  }
  const { backupDir } = parsed.data;
  if (backupDir !== undefined && backupDir !== getSettings().backupDir.trim()) {
    // Nella cartella vanno database, chiave delle password e file: chi la sposta decide dove finiscono, anche su un altro PC. Non basta il permesso
    if (!isAdminRole(req.user!.roleId)) { res.status(403).json({ error: 'Solo un Amministratore può cambiare la cartella delle copie', field: 'backupDir' }); return; }
    const problem = backupDir ? backupDirProblem(backupDir) : null;
    if (problem) { res.status(400).json({ error: problem, field: 'backupDir' }); return; }
  }
  const { textCase, ...rest } = parsed.data;
  if (textCase && textCase !== getSettings().textCase) changeTextCase(textCase);
  saveSettings(rest);
  res.json({ settings: publicSettings(req) });
});
