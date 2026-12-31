/**
 * Modules of the installation: one folder each in `<data>/moduli/<id>`, copied there by hand or imported from a file (`module-import.ts`), with
 * `modulo.json` and `index.js` (compiled JavaScript). They all start off; an administrator turns them on in Settings → Modules, from the next start (table `modules`).
 * A module that cannot be used never stops Wattly: it stays out, with its reason, and the others work. One that closes the program or never
 * ends loading is turned off, so the next start does not repeat it: see `start-guard.ts`.
 */
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { APP_ROOT, MODULES_DIR, sqlite } from '../db/connection.js';
import { isWebAddress } from '../../../shared/src/validators.js';
import { isRuleSource, readRuleValue, RULE_FIELD_OF } from '../../../shared/src/supplier-rule-fields.js';
import { entriesOf } from '../services/files/entries.js';
import { activeModules, type WattlyModule } from './index.js';
import { afterCode, beforeCode, settleLastStart, turnOff } from './start-guard.js';
import { TimeOver, withTimeLimit } from './watchdog.js';

const LOAD_LIMIT_MS = 10_000;
export const ID_RE = /^[a-z0-9][a-z0-9-]{1,39}$/;
const VERSION_RE = /^\d{1,5}\.\d{1,5}\.\d{1,5}$/;

export const allOff = (): boolean => process.env.WATTLY_NO_PRIVATE === '1';
let cachedProgramVersion: string | null = null;
export const programVersion = (): string => {
  if (cachedProgramVersion === null) {
    cachedProgramVersion = (JSON.parse(fs.readFileSync(path.join(APP_ROOT, 'server', 'package.json'), 'utf8')) as { version: string }).version;
  }
  return cachedProgramVersion;
};

/** Reason for the person who installs the module; other errors are defects of its code. */
export class ModuleProblem extends Error {}

export interface Manifest { id: string; name: string; version: string; wattly: string; description: string }
export interface FoundModule { folder: string; manifest: Manifest | null; problem: string | null }
/** What a module brings, read the last time it was loaded. */
export interface ModuleContents { suppliers: string[]; pda: number; portal: string | null; zones: boolean; bills: boolean }
export interface ModuleRow { id: string; enabled: number; enabledAt: string | null; name: string; version: string; contents: string | null; error: string | null }

/** Problems of this start, by module id: the choice of the user stays on, the next start tries again. */
const failures = new Map<string, string>();
export const failureOf = (id: string): string | null => failures.get(id) ?? null;
export const reportFailure = (id: string, reason: string): void => { failures.set(id, reason); };
export const forgetFailure = (id: string): void => { failures.delete(id); };

export const newer = (a: string, b: string): boolean => {
  const [x, y] = [a, b].map((v) => v.split('.').map(Number));
  const i = x.findIndex((n, k) => n !== y[k]);
  return i >= 0 && x[i] > y[i];
};

function readManifest(folder: string): Manifest {
  const dir = path.join(MODULES_DIR, folder);
  const file = path.join(dir, 'modulo.json');
  if (!fs.existsSync(file)) throw new ModuleProblem('Manca il file modulo.json');
  let text: string;
  try { text = fs.readFileSync(file, 'utf8'); } catch { throw new ModuleProblem('Il file modulo.json non si legge'); }
  return manifestOf(text);
}

/** From the text of `modulo.json`, also when the module is still in a file to import. */
export function manifestOf(json: string): Manifest {
  let m: Record<string, unknown>;
  try { m = JSON.parse(json.replace(/^\uFEFF/, '')) as Record<string, unknown>; } catch { throw new ModuleProblem('Il file modulo.json non si legge'); }
  const text = (k: string, max: number) => { const v = m?.[k]; return typeof v === 'string' && v.trim().length <= max ? v.trim() : ''; };
  const [id, name, version, wattly] = [text('id', 40), text('name', 80), text('version', 20), text('wattly', 20)];
  if (!ID_RE.test(id)) throw new ModuleProblem('In modulo.json l\'id manca o non va bene: lettere minuscole, numeri e trattini');
  if (!name) throw new ModuleProblem('In modulo.json manca il nome');
  if (!VERSION_RE.test(version) || !VERSION_RE.test(wattly)) throw new ModuleProblem('In modulo.json manca la versione del modulo o quella richiesta di Wattly (tre numeri, es. 1.0.0)');
  return { id, name, version, wattly, description: text('description', 300) };
}

/** Why this program cannot run the module, or null. */
export function versionProblem(m: Manifest, wattly = programVersion()): string | null {
  return newer(m.wattly, wattly) ? `Serve Wattly ${m.wattly} o più recente: questa è la versione ${wattly}` : null;
}

/** The backup does not follow links (symbolic links, junctions), so a module cannot be or contain one. */
const hasLinks = (dir: string): boolean => fs.lstatSync(dir).isSymbolicLink() || entriesOf(dir).some(({ name, s, error }) => {
  if (error) throw error;
  return s.isSymbolicLink() || (s.isDirectory() && hasLinks(path.join(dir, name)));
});
function linkProblem(dir: string): string | null {
  try { return hasLinks(dir) ? 'La cartella è un collegamento, o ne contiene: copia qui i file veri, altrimenti le copie di sicurezza non li salvano' : null; } catch (e) { return `La cartella non si legge: ${(e as Error).message}`; }
}

/** Folders in `moduli`, each with its manifest or the reason why it cannot be used. No code of the modules runs. */
export function scanModules(): FoundModule[] {
  let folders: string[];
  try {
    folders = fs.readdirSync(MODULES_DIR).filter((f) => f !== 'node_modules' && !f.startsWith('.') && fs.statSync(path.join(MODULES_DIR, f), { throwIfNoEntry: false })?.isDirectory()).sort();
  } catch { return []; }
  const wattly = programVersion();
  const found = folders.map((folder): FoundModule => {
    try { return { folder, manifest: readManifest(folder), problem: null }; } catch (e) {
      return { folder, manifest: null, problem: e instanceof ModuleProblem ? e.message : `La cartella non si legge: ${(e as Error).message}` };
    }
  });
  for (const f of found) {
    const m = f.manifest;
    if (!m) continue;
    const links = linkProblem(path.join(MODULES_DIR, f.folder));
    if (m.id !== f.folder) {
      f.problem = found.some((o) => o.folder === m.id && o.manifest?.id === m.id)
        ? `Stesso id del modulo nella cartella «${m.id}»: tieni una sola delle due cartelle`
        : `La cartella deve chiamarsi come l'id del modulo: «${m.id}»`;
    } else if (links) f.problem = links;
    else if (!fs.statSync(path.join(MODULES_DIR, f.folder, 'index.js'), { throwIfNoEntry: false })?.isFile()) f.problem = 'Manca il file index.js';
    else f.problem = versionProblem(m, wattly);
  }
  return found;
}

export const moduleRows = (): ModuleRow[] =>
  sqlite.prepare('SELECT id, enabled, enabled_at as enabledAt, name, version, contents_json as contents, error FROM modules ORDER BY enabled_at, id').all() as unknown as ModuleRow[];

/** The user's choice, from the next start. Turning on again also clears why Wattly had turned it off. */
export function setModuleEnabled(id: string, enabled: boolean, manifest?: Manifest): void {
  if (enabled) {
    const m = manifest ?? scanModules().find((f) => f.folder === id && !f.problem)!.manifest!;
    sqlite.prepare(`INSERT INTO modules (id, enabled, enabled_at, name, version) VALUES (?, 1, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET enabled_at = CASE WHEN enabled = 1 THEN enabled_at ELSE excluded.enabled_at END, enabled = 1, name = excluded.name, version = excluded.version, error = NULL,
        loading_at = NULL, started_at = NULL, bad_starts = 0, confirmed_version = NULL`)
      .run(id, new Date().toISOString(), m.name, m.version);
  } else sqlite.prepare('UPDATE modules SET enabled = 0, error = NULL, loading_at = NULL, started_at = NULL, bad_starts = 0 WHERE id = ?').run(id);
  failures.delete(id);
}

const API = Symbol.for('wattly.modules');

/**
 * `import … from 'wattly'` in a module: Node looks for that name in the `node_modules` folders above the file, so one with the names of
 * `api.ts` is written in `moduli` at every start. It only passes on the objects of the running program. No Node hooks: `registerHooks` came after 22.13.
 */
async function offerProgram(): Promise<void> {
  const api = { ...(await import('./api.js')) };
  (globalThis as Record<symbol, unknown>)[API] = api;
  const dir = path.join(MODULES_DIR, 'node_modules', 'wattly');
  const write = (file: string, text: string) => { if (!fs.existsSync(file) || fs.readFileSync(file, 'utf8') !== text) fs.writeFileSync(file, text); };
  fs.mkdirSync(dir, { recursive: true });
  write(path.join(MODULES_DIR, 'package.json'), '{ "private": true, "type": "module" }\n');
  write(path.join(dir, 'package.json'), '{ "name": "wattly", "type": "module", "exports": "./index.js" }\n');
  write(path.join(dir, 'index.js'), `// Scritto da Wattly a ogni avvio\nexport const { ${Object.keys(api).sort().join(', ')} } = globalThis[Symbol.for('wattly.modules')];\n`);
}

export const SUPPLIER_SLUG_RE = /^[a-z0-9-]+$/;
/** Which part of the rules of a supplier Wattly could not use, or null. */
export function wrongRule(rules: Record<string, unknown>): string | null {
  const { sources } = rules;
  if (sources !== undefined && !(Array.isArray(sources) && sources.every(isRuleSource))) return 'sources';
  for (const [k, field] of RULE_FIELD_OF) if (readRuleValue(field, rules[k]) === null) return k;
  return null;
}

/** Only what would break Wattly later: the shape of each part, not its content. */
function checkPlugin(p: unknown): asserts p is WattlyModule {
  const wrong = (part: string) => new ModuleProblem(`Il modulo non è fatto come Wattly si aspetta: ${part}`);
  const isObject = (x: unknown): x is Record<string, unknown> => Boolean(x) && typeof x === 'object';
  const list = (x: unknown, ok: (item: Record<string, unknown>) => boolean) => x === undefined || (Array.isArray(x) && x.every((i) => isObject(i) && ok(i)));
  const texts = (o: Record<string, unknown>, ...keys: string[]) => keys.every((k) => typeof o[k] === 'string' && o[k]);
  const named = (x: unknown) => list(x, (i) => texts(i, 'name') && i.re instanceof RegExp);
  if (!isObject(p)) throw wrong('index.js senza export default');
  if (!list(p.suppliers, (s) => texts(s, 'slug', 'name') && SUPPLIER_SLUG_RE.test(String(s.slug)) && isObject(s.rules)) || !uniqueKeys(p.suppliers, 'slug')) throw wrong('suppliers');
  for (const s of (p.suppliers ?? []) as Array<{ slug: string; rules: Record<string, unknown> }>) {
    const bad = wrongRule(s.rules);
    if (bad) throw wrong(`suppliers, ${s.slug}, ${bad}`);
  }
  if (!list(p.pdaTemplates, (t) => texts(t, 'id', 'supplierSlug', 'supplierLabel', 'label', 'segment', 'mode', 'file', 'sourceFileName') && path.basename(String(t.file)) === t.file
    && ['commodities', 'previewPages', 'fields'].every((k) => Array.isArray(t[k]))) || !uniqueKeys(p.pdaTemplates, 'id')) throw wrong('pdaTemplates');
  if (!named(p.supplierPatterns)) throw wrong('supplierPatterns');
  const h = p.billHints;
  if (h !== undefined && !(isObject(h) && named(h.distributors) && (h.issuerTaxIds === undefined || h.issuerTaxIds instanceof Set)
    && [h.issuerEmailDomain, h.issuerEmailLocal].every((r) => r === undefined || r instanceof RegExp))) throw wrong('billHints');
  const c = p.portal;
  if (c !== undefined && !(isObject(c) && ID_RE.test(String(c.adapter)) && c.adapter !== 'solo-link' && ['testLogin', 'startSync', 'getJob'].every((k) => typeof c[k] === 'function')
    && ['importContractsFile', 'hiddenPlans'].every((k) => c[k] === undefined || typeof c[k] === 'function'))) throw wrong('portal');
  if (c?.site !== undefined && !(isObject(c.site) && typeof c.site.name === 'string' && c.site.name.trim().length >= 2 && typeof c.site.url === 'string' && isWebAddress(c.site.url))) {
    throw new ModuleProblem('Il portale del modulo è scritto male (portal.site): servono un nome di almeno 2 caratteri e un indirizzo completo, es. https://portale.example.com');
  }
  if (p.territorial !== undefined && !(isObject(p.territorial) && typeof p.territorial.check === 'function')) throw wrong('territorial');
}
const uniqueKeys = (x: unknown, key: string): boolean => { const all = ((x ?? []) as Array<Record<string, unknown>>).map((i) => i[key]); return new Set(all).size === all.length; };

/** What cannot stay on together: the connector of the same kind of portal, the same PDA template. A supplier in common can (`module-rules.ts`). */
function checkConflicts(p: WattlyModule): void {
  for (const m of activeModules) {
    if (p.portal && m.plugin.portal?.adapter === p.portal.adapter) throw new ModuleProblem(`In conflitto con il modulo «${m.name}»: leggono tutti e due i portali di tipo ${p.portal.adapter}`);
    const same = p.pdaTemplates?.find((t) => m.plugin.pdaTemplates?.some((o) => o.id === t.id));
    if (same) throw new ModuleProblem(`In conflitto con il modulo «${m.name}»: hanno tutti e due la PDA ${same.id}`);
  }
}

export const contentsOf = (p: WattlyModule): ModuleContents => ({
  suppliers: (p.suppliers ?? []).map((s) => s.name).sort((a, b) => a.localeCompare(b, 'it')),
  pda: p.pdaTemplates?.length ?? 0,
  portal: p.portal?.adapter ?? null,
  zones: Boolean(p.territorial),
  bills: Boolean(p.supplierPatterns?.length || p.billHints)
});

async function loadOne({ id, name, version }: Manifest): Promise<void> {
  beforeCode(id, name, version);
  let plugin: WattlyModule | null = null;
  try {
    const mod = await withTimeLimit(LOAD_LIMIT_MS, () => import(pathToFileURL(path.join(MODULES_DIR, id, 'index.js')).href) as Promise<{ default?: unknown }>);
    checkPlugin(mod.default);
    plugin = mod.default;
    checkConflicts(plugin);
    activeModules.push({ id, name, version, plugin });
    console.log(`[Moduli] ${name} ${version}: acceso`);
  } catch (e) {
    if (e instanceof TimeOver) {
      console.error(`[Moduli] ${id}: il caricamento non finisce, modulo spento`);
      afterCode(id);
      turnOff(id, `Spento da Wattly: il caricamento non è finito entro ${LOAD_LIMIT_MS / 1000} secondi`);
      return;
    }
    const problem = e instanceof ModuleProblem ? e.message : `Errore nel codice del modulo: ${String((e as Error)?.message ?? e).split('\n')[0].slice(0, 300)}`;
    console.error(`[Moduli] ${id}: ${problem}`, e instanceof ModuleProblem ? '' : e);
    failures.set(id, problem);
  }
  afterCode(id);
  if (plugin) sqlite.prepare('UPDATE modules SET contents_json = ? WHERE id = ?').run(JSON.stringify(contentsOf(plugin)), id);
}

async function loadAll(): Promise<void> {
  if (allOff()) return;
  settleLastStart();
  try { fs.mkdirSync(MODULES_DIR, { recursive: true }); } catch (e) { console.error('[Moduli]', (e as Error).message); }
  const on = moduleRows().filter((m) => m.enabled);
  if (!on.length) return;
  const found = scanModules();
  const ready: Manifest[] = [];
  for (const { id } of on) {
    const f = found.find((x) => x.folder === id);
    // Set before loading: the import of this module was interrupted and could not be settled, so its folder may be half changed
    const problem = failures.get(id) ?? (f ? f.problem : 'La cartella del modulo non c\'è più');
    if (!problem) { ready.push(f!.manifest!); continue; }
    failures.set(id, problem);
    console.error(`[Moduli] ${id}: ${problem}`);
  }
  if (!ready.length) return;
  try { await offerProgram(); } catch (e) {
    // Al posto di quei file ci può essere qualunque cosa, e un modulo che importa da 'wattly' la eseguirebbe: non se ne carica nessuno
    console.error('[Moduli] Cartella dei moduli non scrivibile:', (e as Error).message);
    for (const { id } of ready) failures.set(id, 'Wattly non riesce a scrivere nella cartella dei moduli');
    return;
  }
  for (const m of ready) await loadOne(m);
}

let loading: Promise<void> | undefined;
/** Once per process, after the database is up to date. */
export const loadModules = (): Promise<void> => (loading ??= loadAll());
