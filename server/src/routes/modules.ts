// Moduli dell'installazione: elenco e scelta di quelli accesi. Si installano copiando la cartella o, per scelta del titolare, importando dal browser un
// file scritto da Wattly: solo l'Amministratore, con la sua password, e un modulo nuovo resta spento finché non lo si accende da qui. Lo stesso per eliminarne uno.
import fs from 'node:fs';
import path from 'node:path';
import { type NextFunction, type Request, type Response, Router } from 'express';
import { z } from 'zod';
import { askPassword } from '../middleware/ask-password.js';
import { HttpError, requireAuth, requirePermission } from '../middleware/auth.js';
import { auditNow, contentDisposition } from '../middleware/security.js';
import { APP_ROOT, MODULES_DIR } from '../db/connection.js';
import { activeModules } from '../plugins/index.js';
import { allOff, contentsOf, failureOf, type ModuleContents, moduleRows, programVersion, scanModules, setModuleEnabled } from '../plugins/loader.js';
import { cancelImport, confirmImport, openModule, previewImport, receiveModule } from '../services/modules/module-import.js';
import { knownModules, modulesWithData, previewRemoval, removeModule } from '../services/modules/module-remove.js';
import { exportChoices, exportModule, GROUP_IDS } from '../services/modules/module-export.js';
import { work } from '../services/system/jobs.js';
import { countImport } from '../services/system/long-work.js';
import { isAdminRole } from '../services/system/permissions.js';
import { refuseRestart } from '../services/system/restore.js';

export const modulesRouter = Router();
modulesRouter.use(requireAuth, requirePermission('settings.manage'));

function moduleList() {
  const rowsList = moduleRows();
  const rows = new Map(rowsList.map((r) => [r.id, r]));
  const found = scanModules();
  const withDataList = modulesWithData();
  const withDataSet = new Set(withDataList);
  const known = knownModules({ scanned: found, rows: rowsList, withData: withDataList });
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
      removable: !enabled && !active && known.has(folder),
      contents: active ? contentsOf(active.plugin) : row?.contents ? (JSON.parse(row.contents) as ModuleContents) : null
    };
  });
  // La cartella non c'è più: uno acceso si può spegnere, uno che ha lasciato qui dei dati si può eliminare con loro
  for (const id of new Set([...rows.keys(), ...withDataList])) {
    const r = rows.get(id);
    const [enabled, active] = [Boolean(r?.enabled), activeModules.some((m) => m.id === id)];
    if (folders.has(id) || (!enabled && !active && !withDataSet.has(id))) continue;
    list.push({ id, name: r?.name ?? id, version: r?.version ?? '', description: '', enabled, active, usable: false,
      reason: failureOf(id) ?? 'La cartella del modulo non c\'è più', runningVersion: null, removable: !enabled && !active && known.has(id), contents: r?.contents ? (JSON.parse(r.contents) as ModuleContents) : null });
  }
  return { modules: list, folder: MODULES_DIR, allOff: allOff(), wattly: programVersion() };
}

modulesRouter.get('/', (_req, res) => { res.json(moduleList()); });

/** Guida pubblica per costruire moduli personalizzabili (.md). */
modulesRouter.get('/guide', (_req, res, next) => {
  const filePath = path.join(APP_ROOT, 'docs', 'guida-moduli-personalizzabili.md');
  if (!fs.existsSync(filePath)) {
    res.status(404).json({ error: 'Guida moduli non trovata' });
    return;
  }
  res.setHeader('Content-Type', 'text/markdown; charset=utf-8');
  res.setHeader('Content-Disposition', contentDisposition('attachment', 'guida-moduli-personalizzabili-wattly.md'));
  res.sendFile(filePath, { dotfiles: 'allow' }, (err) => { if (err && !res.headersSent) next(err); });
});

/** Vale dal prossimo avvio. */
modulesRouter.put('/:id', (req, res) => {
  const id = String(req.params.id);
  if (typeof req.body?.enabled !== 'boolean') throw new HttpError(400, 'Dati inviati non validi');
  const found = scanModules().find((f) => f.folder === id);
  const m = moduleList().modules.find((x) => x.id === id);
  if (!m) throw new HttpError(404, 'Modulo non trovato');
  if (req.body.enabled && !m.usable) throw new HttpError(409, `Questo modulo non si può accendere. ${m.reason}`);
  if (req.body.enabled !== m.enabled || (req.body.enabled && m.reason)) setModuleEnabled(id, req.body.enabled, req.body.enabled ? found?.manifest ?? undefined : undefined);
  res.json(moduleList());
});

// ---- Esportazione: il file può contenere i dati di tutti gli agenti e l'accesso di chi lo chiede, quindi solo l'Amministratore ----

modulesRouter.use('/:id/export', (req, _res, next) => {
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

  const id = String(req.params.id);
  await work(req, res, { kind: 'module-export', about: id, stoppable: true }, async (c) => {
    const file = await exportModule(id, req.user!.id, { groups, password: filePassword }, c.signal);
    if (c.signal.aborted) { await file.remove(); throw new HttpError(409, 'Esportazione fermata'); }
    auditNow(req, res, `contenuto=${['programma', ...file.groups].join(',')}&password=${filePassword ? 'si' : 'no'}`);
    c.file({ name: file.name, path: file.path, type: 'application/octet-stream', remove: () => file.remove() });
    return { missing: file.missing, unreadable: file.unreadable };
  }, (result, file) => {
    res.setHeader('X-Wattly-Export', JSON.stringify(result));
    // dotfiles: la cartella dati può stare in un percorso con cartelle che iniziano con un punto
    res.sendFile(file!.path!, { dotfiles: 'allow', acceptRanges: false, etag: false, lastModified: false, cacheControl: false, headers: { 'Cache-Control': 'no-store', 'Content-Type': 'application/octet-stream', 'Content-Disposition': contentDisposition('attachment', file!.name) } }, (err) => {
      void file!.remove!();
      if (err && !res.headersSent) next(err);
    });
  });
});

// ---- Importazione: il file si carica, si apre, si guarda il riepilogo e si conferma (module-import.ts). Il codice lega ogni passo allo stesso file ----

modulesRouter.use('/import', (req, _res, next) => {
  if (!isAdminRole(req.user!.roleId)) throw new HttpError(403, 'Solo un Amministratore può importare un modulo');
  next();
});

/** Non durante un ripristino o un altro lavoro lungo, e nel frattempo un riavvio aspetta. */
const alone = [(_req: Request, _res: Response, next: NextFunction) => { refuseRestart(); next(); }, countImport];

function read<T>(schema: z.ZodType<T>, body: unknown): T {
  const parsed = schema.safeParse(body);
  if (!parsed.success) throw new HttpError(400, 'Dati inviati non validi');
  return parsed.data;
}
/** Risponde con il risultato di `run`, che si ferma se la pagina si chiude. */
async function whileOpen(res: Response, run: (signal: AbortSignal) => Promise<unknown>): Promise<void> {
  const left = new AbortController();
  res.once('close', () => { left.abort(); });
  let result: unknown;
  try { result = await run(left.signal); } catch (e) {
    if (left.signal.aborted) return; // nessuno a cui rispondere
    throw e;
  }
  res.json(result);
}

const code = z.string().max(64);
const choicesSchema = z.object({ groups: z.array(z.enum(GROUP_IDS)).max(GROUP_IDS.length), keep: z.enum(['mine', 'file']), agents: z.record(z.string().max(500), z.number().int()) });
const openSchema = z.object({ code, filePassword: z.string().max(200).default('') });
const previewSchema = z.object({ code, choices: choicesSchema });
const confirmSchema = previewSchema.extend({ check: z.string().max(100), trust: z.boolean().default(false), older: z.boolean().default(false) });

/** Il corpo della richiesta è il file così com'è: va sul disco un pezzo per volta. */
modulesRouter.post('/import', (req, _res, next) => { refuseRestart(); if (!req.is('application/octet-stream')) throw new HttpError(400, 'Dati inviati non validi'); next(); }, (req, res) =>
  whileOpen(res, (signal) => receiveModule(req.user!.id, req, Number(req.headers['content-length'] ?? 0), signal)));

modulesRouter.post('/import/open', alone, (req: Request, res: Response) => {
  const d = read(openSchema, req.body);
  return work(req, res, { kind: 'module-open', stoppable: true, holdsRestart: true, resume: { code: d.code } }, (c) => openModule(req.user!.id, d.code, d.filePassword, c.signal));
});

modulesRouter.post('/import/preview', async (req, res) => {
  const d = read(previewSchema, req.body);
  res.json(await previewImport(req.user!.id, d.code, d.choices));
});

modulesRouter.post('/import/confirm', alone, async (req: Request, res: Response) => {
  const d = read(confirmSchema, req.body);
  await work(req, res, { kind: 'module-import', holdsRestart: true, resume: { code: d.code } }, async () => {
    const done = await confirmImport(req.user!.id, d.code, d, () => { askPassword(req); });
    auditNow(req, res, `modulo=${done.module.id}&versione=${done.module.version}&contenuto=${['programma', ...done.choices.groups].join(',')}&scelta=${done.choices.keep === 'mine' ? 'miei' : 'file'}`);
    return done;
  });
});

modulesRouter.post('/import/cancel', async (req, res) => {
  await cancelImport(req.user!.id, read(z.object({ code }), req.body).code);
  res.json({ ok: true });
});

// ---- Eliminazione, con tutti i suoi dati (module-remove.ts) ----

const removal = (req: Request, _res: Response, next: NextFunction) => {
  if (!isAdminRole(req.user!.roleId)) throw new HttpError(403, 'Solo un Amministratore può eliminare un modulo');
  next();
};

/** Che cosa si perde e che cosa resta. */
modulesRouter.get('/:id/removal', removal, (req: Request, res: Response) => { res.json(previewRemoval(String(req.params.id))); });

modulesRouter.delete('/:id', removal, alone, async (req: Request, res: Response) => {
  const d = read(z.object({ check: z.string().max(100) }), req.body);
  await work(req, res, { kind: 'module-remove', about: String(req.params.id), holdsRestart: true }, async () => {
    const done = await removeModule(String(req.params.id), d.check, () => { askPassword(req); });
    auditNow(req, res, `versione=${done.module.version}&eliminati=${Object.entries(done.counts).map(([k, n]) => `${k}:${n}`).join(',')}`);
    return done;
  });
});
