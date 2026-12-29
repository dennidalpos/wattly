// Moduli dell'installazione: elenco e scelta di quelli accesi. Si installano copiando la cartella, mai dal browser.
import { Router } from 'express';
import { z } from 'zod';
import { askPassword } from '../middleware/ask-password.js';
import { HttpError, requireAuth, requirePermission } from '../middleware/auth.js';
import { auditNow, contentDisposition, refuseOtherSites } from '../middleware/security.js';
import { MODULES_DIR } from '../db/connection.js';
import { activeModules } from '../plugins/index.js';
import { allOff, contentsOf, failureOf, type ModuleContents, moduleRows, programVersion, scanModules, setModuleEnabled } from '../plugins/loader.js';
import { exportChoices, type ExportedFile, exportModule, GROUP_IDS } from '../services/modules/module-export.js';
import { isAdminRole } from '../services/system/permissions.js';

export const modulesRouter = Router();
modulesRouter.use(requireAuth, requirePermission('settings.manage'));

function moduleList() {
  const rows = new Map(moduleRows().map((r) => [r.id, r]));
  const found = scanModules();
  const folders = new Set(found.map((f) => f.folder));
  const list = found.map(({ folder, manifest, problem }) => {
    const row = rows.get(folder);
    const active = activeModules.find((m) => m.id === folder);
    const enabled = Boolean(row?.enabled);
    // Di un modulo che ora non si può usare interessa il motivo della cartella; altrimenti l'ultimo errore
    const reason = problem ?? failureOf(folder) ?? (enabled ? null : row?.error ?? null);
    return {
      id: folder, name: manifest?.name ?? row?.name ?? folder, version: manifest?.version ?? '', description: manifest?.description ?? '',
      enabled, active: Boolean(active), usable: !problem, reason,
      /** Versione in funzione, se la cartella è stata aggiornata dopo l'avvio */
      runningVersion: active && active.version !== manifest?.version ? active.version : null,
      contents: active ? contentsOf(active.plugin) : row?.contents ? (JSON.parse(row.contents) as ModuleContents) : null
    };
  });
  // Accesi, ma la cartella non c'è più: si possono spegnere
  for (const r of rows.values()) {
    if (folders.has(r.id) || (!r.enabled && !activeModules.some((m) => m.id === r.id))) continue;
    list.push({ id: r.id, name: r.name, version: r.version, description: '', enabled: Boolean(r.enabled), active: activeModules.some((m) => m.id === r.id), usable: false,
      reason: 'La cartella del modulo non c\'è più', runningVersion: null, contents: r.contents ? (JSON.parse(r.contents) as ModuleContents) : null });
  }
  return { modules: list, folder: MODULES_DIR, allOff: allOff(), wattly: programVersion() };
}

modulesRouter.get('/', (_req, res) => { res.json(moduleList()); });

/** Vale dal prossimo avvio. */
modulesRouter.put('/:id', (req, res) => {
  const id = String(req.params.id);
  if (typeof req.body?.enabled !== 'boolean') throw new HttpError(400, 'Dati inviati non validi');
  const m = moduleList().modules.find((x) => x.id === id);
  if (!m) throw new HttpError(404, 'Modulo non trovato');
  if (req.body.enabled && !m.usable) throw new HttpError(409, `Questo modulo non si può accendere. ${m.reason}`);
  if (req.body.enabled !== m.enabled || (req.body.enabled && m.reason)) setModuleEnabled(id, req.body.enabled);
  res.json(moduleList());
});

// ---- Esportazione: il file può contenere i dati di tutti gli agenti e l'accesso di chi lo chiede, quindi solo l'Amministratore ----

modulesRouter.use('/:id/export', refuseOtherSites, (req, _res, next) => {
  if (!isAdminRole(req.user!.roleId)) throw new HttpError(403, 'Solo un Amministratore può esportare un modulo');
  next();
});

/** Che cosa si può mettere nel file, con quantità e peso. */
modulesRouter.get('/:id/export', (req, res) => { res.json(exportChoices(String(req.params.id), req.user!.id)); });

const exportSchema = z.object({ groups: z.array(z.enum(GROUP_IDS)).max(GROUP_IDS.length), filePassword: z.string().default(''), filePasswordAgain: z.string().default('') });

/** `filePassword` = quella con cui si apre il file; `password` = la propria di Wattly, chiesta solo per esportare il proprio accesso al portale. */
modulesRouter.post('/:id/export', async (req, res, next) => {
  const parsed = exportSchema.safeParse(req.body);
  if (!parsed.success) throw new HttpError(400, 'Dati inviati non validi');
  const { groups, filePassword, filePasswordAgain } = parsed.data;
  if (groups.includes('accesso') && !filePassword) throw new HttpError(400, 'Con il tuo accesso al portale il file deve avere una password', { field: 'filePassword' });
  if ((filePassword || filePasswordAgain) && (filePassword.length < 10 || filePassword.length > 200)) throw new HttpError(400, 'La password del file deve avere da 10 a 200 caratteri', { field: 'filePassword' });
  if (filePassword !== filePasswordAgain) throw new HttpError(400, 'Le due password del file non sono uguali', { field: 'filePasswordAgain' });
  if (groups.includes('accesso')) askPassword(req);

  const left = new AbortController();
  res.once('close', () => { left.abort(); });
  let file: ExportedFile;
  try { file = await exportModule(String(req.params.id), req.user!.id, { groups, password: filePassword }, left.signal); } catch (e) {
    if (left.signal.aborted) return; // pagina chiusa: nessuno a cui rispondere
    throw e;
  }
  if (left.signal.aborted) { await file.remove(); return; }
  auditNow(req, res, `contenuto=${['programma', ...file.groups].join(',')}&password=${filePassword ? 'si' : 'no'}`);
  res.setHeader('X-Wattly-Export', JSON.stringify({ missing: file.missing, unreadable: file.unreadable }));
  // dotfiles: la cartella dati può stare in un percorso con cartelle che iniziano con un punto
  res.sendFile(file.path, { dotfiles: 'allow', acceptRanges: false, etag: false, lastModified: false, cacheControl: false, headers: { 'Cache-Control': 'no-store', 'Content-Type': 'application/octet-stream', 'Content-Disposition': contentDisposition('attachment', file.name) } }, (err) => {
    void file.remove();
    if (err && !res.headersSent) next(err);
  });
});
