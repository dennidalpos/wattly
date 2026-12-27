// Moduli dell'installazione: elenco e scelta di quelli accesi. Si installano copiando la cartella, mai dal browser.
import { Router } from 'express';
import { HttpError, requireAuth, requirePermission } from '../middleware/auth.js';
import { MODULES_DIR } from '../db/connection.js';
import { activeModules } from '../plugins/index.js';
import { allOff, contentsOf, failureOf, type ModuleContents, moduleRows, programVersion, scanModules, setModuleEnabled } from '../plugins/loader.js';

export const modulesRouter = Router();
modulesRouter.use(requireAuth, requirePermission('settings.manage'));

function moduleList() {
  const rows = new Map(moduleRows().map((r) => [r.id, r]));
  const found = scanModules();
  const folders = new Set(found.map((f) => f.folder));
  const list = found.map(({ folder, manifest, problem }) => {
    const row = rows.get(folder);
    const active = activeModules.find((m) => m.id === folder && !m.builtIn);
    const enabled = Boolean(row?.enabled);
    // Di un modulo che ora non si può usare interessa il motivo della cartella; altrimenti l'ultimo errore
    const reason = problem ?? failureOf(folder) ?? (enabled ? null : row?.error ?? null);
    return {
      id: folder, builtIn: false, name: manifest?.name ?? row?.name ?? folder, version: manifest?.version ?? '', description: manifest?.description ?? '',
      enabled, active: Boolean(active), usable: !problem, reason,
      /** Versione in funzione, se la cartella è stata aggiornata dopo l'avvio */
      runningVersion: active && active.version !== manifest?.version ? active.version : null,
      contents: active ? contentsOf(active.plugin) : row?.contents ? (JSON.parse(row.contents) as ModuleContents) : null
    };
  });
  // Accesi, ma la cartella non c'è più: si possono spegnere
  for (const r of rows.values()) {
    if (folders.has(r.id) || (!r.enabled && !activeModules.some((m) => m.id === r.id))) continue;
    list.push({ id: r.id, builtIn: false, name: r.name, version: r.version, description: '', enabled: Boolean(r.enabled), active: activeModules.some((m) => m.id === r.id), usable: false,
      reason: 'La cartella del modulo non c\'è più', runningVersion: null, contents: r.contents ? (JSON.parse(r.contents) as ModuleContents) : null });
  }
  const builtIn = activeModules.filter((m) => m.builtIn).map((m) => ({
    id: m.id, builtIn: true, name: m.name, version: m.version, description: '', enabled: true, active: true, usable: true, reason: null, runningVersion: null, contents: contentsOf(m.plugin)
  }));
  return { modules: [...builtIn, ...list], folder: MODULES_DIR, allOff: allOff(), wattly: programVersion() };
}

modulesRouter.get('/', (_req, res) => { res.json(moduleList()); });

/** Vale dal prossimo avvio. */
modulesRouter.put('/:id', (req, res) => {
  const id = String(req.params.id);
  if (typeof req.body?.enabled !== 'boolean') throw new HttpError(400, 'Dati inviati non validi');
  const m = moduleList().modules.find((x) => x.id === id && !x.builtIn);
  if (!m) throw new HttpError(404, 'Modulo non trovato');
  if (req.body.enabled && !m.usable) throw new HttpError(409, `Questo modulo non si può accendere. ${m.reason}`);
  if (req.body.enabled !== m.enabled || (req.body.enabled && m.reason)) setModuleEnabled(id, req.body.enabled);
  res.json(moduleList());
});
