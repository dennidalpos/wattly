/**
 * Importa un modulo da un file scritto dall'esportazione. Il file non è fidato: si controlla tutto (module-reader.ts, module-content.ts) prima di
 * scrivere, e nessun codice del modulo gira qui.
 *
 * Il file si apre in una cartella provvisoria: finché si guarda il riepilogo, fuori da lì non cambia niente. Alla conferma righe e file cambiano
 * insieme, tutto o niente anche se Wattly si chiude a metà (module-change.ts).
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Transform, type Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { DATA_DIR, MODULES_DIR, sqlite } from '../../db/connection.js';
import { HttpError } from '../../middleware/auth.js';
import { activeModules } from '../../plugins/index.js';
import { moduleRows, newer, scanModules } from '../../plugins/loader.js';
import { moduleTree, runBackup } from '../system/backup.js';
import { applyContent, type Choices, type HashCache, type Outcome, type Placer } from './module-apply.js';
import { type BothTotals, changeTogether, exists, type Note, removeTemp, settleBefore, tempPath, tryOut, unsettled } from './module-change.js';
import { agentKey, type FileAgent, type ModuleContent, readContent } from './module-content.js';
import { GROUP_IDS, type GroupId } from './module-export.js';
import { MAX_BYTES } from './module-file.js';
import { decryptFile, type ModuleFile, needsPassword, unpack } from './module-reader.js';

/** Il file caricato può avere qualche byte in più dei dati: testata, elenco, indice. */
const MAX_UPLOAD = MAX_BYTES + 64 * 1024 ** 2;
const EXPIRES_MS = 30 * 60_000;

// ---- Una importazione per volta, di un utente ----

interface Session {
  code: string;
  userId: number;
  dir: string;
  /** Una richiesta ci sta lavorando */
  busy: boolean;
  expires?: NodeJS.Timeout;
  opened?: { file: ModuleFile; content: ModuleContent; hashes: HashCache };
}
let current: Session | null = null;
/** Vero mentre una richiesta ci lavora; non mentre si guarda il riepilogo. */
export const importing = (): boolean => Boolean(current?.busy);

async function discard(s: Session): Promise<void> {
  clearTimeout(s.expires);
  if (current === s) current = null;
  await removeTemp(s.code);
}

/** Il riepilogo vale solo per chi ha caricato il file, con il codice che ha ricevuto. */
function sessionOf(code: string, userId: number): Session {
  const s = current;
  if (s?.code !== code || s.userId !== userId) throw new HttpError(410, 'Questa importazione è scaduta: scegli di nuovo il file');
  if (s.busy) throw new HttpError(409, 'È già in corso un\'importazione: riprova quando è finita');
  return s;
}
/** Tiene occupata l'importazione finché `run` non ha finito, poi ricomincia il tempo per decidere. */
async function working<T>(s: Session, run: () => Promise<T> | T): Promise<T> {
  s.busy = true;
  clearTimeout(s.expires);
  try { return await run(); } finally {
    s.busy = false;
    if (current === s) s.expires = setTimeout(() => { void discard(s); }, EXPIRES_MS).unref();
  }
}
/** Disco pieno: si dice, invece di un errore generico. */
function explained(e: unknown): unknown {
  return (e as NodeJS.ErrnoException)?.code === 'ENOSPC' ? new HttpError(507, 'Spazio sul disco esaurito: liberane e riprova') : e;
}

const uploadOf = (s: Session) => path.join(s.dir, 'caricato');

/** Salva il file caricato, un pezzo per volta. Prende il posto di quello che la stessa persona aveva caricato prima. */
export async function receiveModule(userId: number, source: Readable, declared: number, signal: AbortSignal): Promise<{ code: string; locked: boolean }> {
  if (declared > MAX_UPLOAD) throw new HttpError(413, 'File o dati troppo grandi');
  const before = current;
  if (before && (before.busy || before.userId !== userId)) throw new HttpError(409, 'È già in corso un\'importazione: riprova quando è finita');
  const code = crypto.randomBytes(16).toString('hex');
  const s: Session = { code, userId, dir: path.join(DATA_DIR, tempPath(code)), busy: false };
  current = s;
  return working(s, async () => {
    try {
      if (before) await discard(before);
      settleBefore();
      fs.mkdirSync(s.dir, { recursive: true, mode: 0o700 });
      let bytes = 0;
      const limit = new Transform({ transform(piece: Buffer, _enc, done) {
        bytes += piece.length;
        if (bytes > MAX_UPLOAD) done(new HttpError(413, 'File o dati troppo grandi')); else done(null, piece);
      } });
      await pipeline(source, limit, fs.createWriteStream(uploadOf(s), { flags: 'wx', mode: 0o600 }), { signal });
      return { code, locked: await needsPassword(uploadOf(s)) };
    } catch (e) {
      await discard(s);
      throw explained(e);
    }
  });
}

/** Apre il file e lo controlla tutto. Con la password sbagliata si può riprovare; per ogni altro errore il file si butta. */
export async function openModule(userId: number, code: string, password: string, signal: AbortSignal): Promise<ImportPreview> {
  const s = sessionOf(code, userId);
  if (s.opened) throw new HttpError(410, 'Questa importazione è scaduta: scegli di nuovo il file');
  return working(s, async () => {
    const clear = path.join(s.dir, 'aperto');
    try {
      const locked = await needsPassword(uploadOf(s));
      if (locked && !password) throw new HttpError(400, 'Questo file ha una password: scrivila', { field: 'filePassword' });
      if (locked) await decryptFile(uploadOf(s), clear, password, signal);
      const file = await unpack(locked ? clear : uploadOf(s), s.dir, signal);
      const content = readContent(file);
      installedOf(file);
      s.opened = { file, content, hashes: new Map() };
      // Restano solo i file scompattati: il resto occuperebbe il disco altre due volte
      await Promise.all([clear, uploadOf(s)].map((f) => fs.promises.rm(f, { force: true, maxRetries: 5, retryDelay: 100 })));
      return previewOf(s, { groups: GROUP_IDS.filter((g) => file.groups.has(g)), keep: 'mine', agents: proposedAgents(content) });
    } catch (e) {
      if (e instanceof HttpError && e.details?.field === 'filePassword') await fs.promises.rm(clear, { force: true, maxRetries: 5, retryDelay: 100 });
      else await discard(s);
      throw explained(e);
    }
  });
}

export async function cancelImport(userId: number, code: string): Promise<void> {
  const s = current;
  if (s && s.code === code && s.userId === userId && !s.busy) await discard(s);
}

// ---- Che cosa c'è già qui ----

interface Installed { version: string; /** Acceso, o ancora in funzione fino al riavvio: i file nuovi girerebbero subito */ on: boolean }

/** Il modulo già installato con lo stesso id, o null. Uno diverso, o una cartella che non si capisce, non si sostituisce. */
function installedOf({ manifest }: ModuleFile): Installed | null {
  const names = fs.existsSync(MODULES_DIR) ? fs.readdirSync(MODULES_DIR) : [];
  const folder = names.find((n) => n.toLowerCase() === manifest.id);
  const row = moduleRows().find((r) => r.id === manifest.id);
  const other = (name: string) => new HttpError(409, `Qui c'è già un altro modulo con lo stesso id «${manifest.id}»: si chiama «${name}», quello del file «${manifest.name}». Non si può importare`);
  const sameName = (name: string) => name.trim().toLowerCase() === manifest.name.trim().toLowerCase();
  if (folder === undefined) {
    if (row && !sameName(row.name)) throw other(row.name);
    return null;
  }
  const found = folder === manifest.id ? scanModules().find((m) => m.folder === folder) : undefined;
  let readable = Boolean(found?.manifest) && !fs.lstatSync(path.join(MODULES_DIR, folder)).isSymbolicLink();
  // Con un collegamento dentro, togliere la versione di prima potrebbe toccare altro
  try { moduleTree(path.join(MODULES_DIR, folder)); } catch { readable = false; }
  if (!found?.manifest || !readable) throw new HttpError(409, `La cartella «${folder}» tra i moduli c'è già, ma non è un modulo che si legge: controllala o toglila, poi riprova`);
  if (!sameName(found.manifest.name)) throw other(found.manifest.name);
  return { version: found.manifest.version, on: Boolean(row?.enabled) || activeModules.some((m) => m.id === manifest.id) };
}

/** Vero se il programma installato ha gli stessi file, byte per byte. */
function sameProgram(file: ModuleFile): boolean {
  const dir = path.join(MODULES_DIR, file.manifest.id);
  const wanted = new Map([...file.hashes].filter(([n]) => n.startsWith('programma/')).map(([n, h]) => [n.slice('programma/'.length), h]));
  try {
    const here = [...moduleTree(dir)].filter(([, folder]) => !folder).map(([f]) => f);
    return here.length === wanted.size && here.every((f) => crypto.createHash('sha256').update(fs.readFileSync(path.join(dir, f))).digest('hex') === wanted.get(f.split(path.sep).join('/')));
  } catch { return false; }
}

// ---- Riepilogo ----

interface AgentInFile extends FileAgent { key: string; plans: number; rows: number; accounts: number }
interface ImportPreview {
  module: { id: string; name: string; version: string; description: string; files: number };
  installed: Installed | null;
  sameProgram: boolean;
  older: boolean;
  present: GroupId[];
  choices: { groups: GroupId[]; keep: Choices['keep']; agents: Record<string, number> };
  agents: AgentInFile[];
  users: Array<{ id: number; name: string; email: string | null }>;
  outcome: Outcome;
  totals: BothTotals;
  /** Impronta di tutto ciò che si è visto: la conferma vale solo se è ancora così */
  check: string;
}

const activeUsers = () => sqlite.prepare('SELECT id, full_name as name, email FROM users WHERE active = 1 ORDER BY full_name, id').all() as unknown as ImportPreview['users'];

function agentsOf(content: ModuleContent): AgentInFile[] {
  const out = new Map<string, AgentInFile>();
  const add = (a: FileAgent, part: 'plans' | 'rows' | 'accounts') => {
    const key = agentKey(a);
    const x = out.get(key) ?? { ...a, key, plans: 0, rows: 0, accounts: 0 };
    x[part]++;
    out.set(key, x);
  };
  for (const p of content.impostazioni?.plans ?? []) add(p.agent, 'plans');
  for (const r of content.pratiche?.rows ?? []) add(r.agent, 'rows');
  for (const acc of content.accesso?.accounts ?? []) if (acc.agent) add(acc.agent, 'accounts');
  return [...out.values()];
}
/** Abbinamento proposto: prima per email, poi per nome completo univoco (case-insensitive). */
function proposedAgents(content: ModuleContent): Map<string, number> {
  const allUsers = activeUsers();
  const byEmail = new Map(allUsers.flatMap((u) => (u.email ? [[u.email.trim().toLowerCase(), u.id]] : [])));
  const byName = new Map<string, number[]>();
  for (const u of allUsers) {
    const n = u.name.trim().toLowerCase();
    if (n) byName.set(n, [...(byName.get(n) ?? []), u.id]);
  }
  const out = new Map<string, number>();
  for (const a of agentsOf(content)) {
    const emailId = byEmail.get(a.email?.trim().toLowerCase() ?? '');
    const nameMatches = byName.get(a.name?.trim().toLowerCase() ?? '') ?? [];
    const id = emailId ?? (nameMatches.length === 1 ? nameMatches[0] : undefined);
    if (id !== undefined && ![...out.values()].includes(id)) out.set(a.key, id);
  }
  return out;
}

/** Le scelte arrivate dalla pagina, solo se hanno senso per questo file. */
function checkedChoices(content: ModuleContent, c: ImportPreview['choices']): Choices {
  const known = new Set(agentsOf(content).map((a) => a.key));
  const users = new Set(activeUsers().map((u) => u.id));
  const agents = new Map(Object.entries(c.agents));
  if ([...agents].some(([key, id]) => !known.has(key) || !users.has(id))) throw new HttpError(400, 'Dati inviati non validi');
  // Le righe di due agenti sotto la stessa persona si confonderebbero, e il portale non le rileggerebbe
  if (new Set(agents.values()).size !== agents.size) throw new HttpError(400, 'Ogni agente del file va abbinato a una persona diversa', { field: 'agents' });
  return { groups: GROUP_IDS.filter((g) => c.groups.includes(g) && content[g]), keep: c.keep, agents };
}

function previewOf(s: Session, choices: Choices): ImportPreview {
  const { file, content, hashes } = s.opened!;
  const installed = installedOf(file);
  const { manifest } = file;
  const { result: outcome, totals } = tryOut(() => applyContent(manifest.name, file, content, choices, s.userId, { place: (entry) => `prova/${entry}`, drop: () => {} }, hashes));
  const seen = {
    module: { id: manifest.id, name: manifest.name, version: manifest.version, description: manifest.description, files: [...file.hashes.keys()].filter((n) => n.startsWith('programma/')).length },
    installed, sameProgram: installed !== null && sameProgram(file), older: installed !== null && newer(installed.version, manifest.version),
    present: GROUP_IDS.filter((g) => content[g]), choices: { groups: choices.groups, keep: choices.keep, agents: Object.fromEntries([...choices.agents].sort(([a], [b]) => (a < b ? -1 : 1))) },
    outcome, totals
  };
  return { ...seen, agents: agentsOf(content), users: activeUsers(), check: crypto.createHash('sha256').update(JSON.stringify(seen)).digest('hex') };
}

export async function previewImport(userId: number, code: string, choices: ImportPreview['choices']): Promise<ImportPreview> {
  const s = sessionOf(code, userId);
  if (!s.opened) throw new HttpError(410, 'Questa importazione è scaduta: scegli di nuovo il file');
  const { content } = s.opened;
  return working(s, () => previewOf(s, checkedChoices(content, choices)));
}

// ---- Conferma ----

interface Confirmation { check: string; choices: ImportPreview['choices']; trust: boolean; older: boolean }

/** `askPassword` si chiama solo quando il resto va bene, così una scelta che manca non consuma un tentativo. Da lì in poi nessun'altra richiesta si infila in mezzo. */
export async function confirmImport(userId: number, code: string, c: Confirmation, askPassword: () => void): Promise<ImportPreview> {
  const s = sessionOf(code, userId);
  if (!s.opened) throw new HttpError(410, 'Questa importazione è scaduta: scegli di nuovo il file');
  const choices = checkedChoices(s.opened.content, c.choices);
  const seen = await working(s, () => {
    const p = previewOf(s, choices);
    if (p.check !== c.check) throw new HttpError(409, 'I dati sono cambiati dopo il riepilogo: guardalo di nuovo, poi conferma', { code: 'RIEPILOGO_CAMBIATO' });
    if (p.installed?.on && !c.trust) throw new HttpError(400, 'Il modulo è acceso: conferma che ti fidi di chi ti ha dato il file', { field: 'trust' });
    if (p.older && !c.older) throw new HttpError(400, 'Il file ha una versione più vecchia di quella installata: conferma che la vuoi', { field: 'older' });
    askPassword();
    const saved = runBackup('prima di importare un modulo');
    if (!saved.ok) throw new HttpError(500, `La copia di sicurezza non è riuscita, quindi non si importa niente: ${saved.error}`);
    write(s, choices, p);
    return p;
  });
  if (current === s) await discard(s);
  console.log(`[Moduli] Importato ${seen.module.id} ${seen.module.version}`);
  return seen;
}

/** Tutto di seguito, senza lasciare spazio ad altre richieste. */
function write(s: Session, choices: Choices, seen: ImportPreview): void {
  const { file, content, hashes } = s.opened!;
  const { id } = file.manifest;
  const note: Note = { id: s.code, module: id, moves: [], drop: [] };
  if (!seen.sameProgram) {
    if (seen.installed) note.moves.push({ from: path.join('moduli', id), to: tempPath(s.code, 'prima') });
    note.moves.push({ from: tempPath(s.code, 'programma'), to: path.join('moduli', id) });
  }
  try {
    changeTogether(note, () => {
      applyContent(file.manifest.name, file, content, choices, s.userId, placerOf(s, note), hashes);
      // Un modulo nuovo resta spento, anche se il database ne ricorda uno acceso che aveva perso la cartella
      if (!seen.installed) sqlite.prepare('UPDATE modules SET enabled = 0, error = NULL, loading_at = NULL, started_at = NULL, bad_starts = 0, confirmed_version = NULL WHERE id = ?').run(id);
    });
  } catch (e) {
    if (!unsettled()) for (const base of ['modulistica', 'portale']) fs.rmSync(path.join(s.dir, base), { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    throw explained(e);
  } finally {
    // La cartella di prima può essere ancora fra i file provvisori: non si toglie niente, ci pensa il prossimo avvio
    if (unsettled()) current = null;
  }
}

/** I file che servono si preparano nell'alberatura canonica di `modulistica/` o `portale/` e si spostano uno a uno (mai `importati_<hash>`). */
function placerOf(s: Session, note: Note): Placer {
  const placed = new Map<string, string>();
  const usedTargets = new Set<string>();
  let replacedIdx = 0;
  return {
    place(entry, base, name, subdirs = []) {
      const folderRel = subdirs.join('/');
      const key = `${base}|${folderRel}|${entry}|${name.toLowerCase()}`;
      const known = placed.get(key);
      if (known) return known;
      const ext = path.extname(name);
      const stem = name.slice(0, name.length - ext.length) || 'file';
      let targetName = name;
      let stored = [...subdirs, targetName].join('/');
      for (let i = 2; usedTargets.has(`${base}|${stored.toLowerCase()}`) || (exists(path.join(DATA_DIR, base, ...stored.split('/'))) && !note.moves.some((m) => m.to === path.join(base, ...stored.split('/')))); i++) {
        // Se il file già sul disco ha lo stesso identico contenuto non serve duplicarlo
        const existingFull = path.join(DATA_DIR, base, ...stored.split('/'));
        const fromFull = path.join(s.dir, ...entry.split('/'));
        if (!usedTargets.has(`${base}|${stored.toLowerCase()}`) && exists(existingFull)) {
          try {
            if (fs.statSync(existingFull).size === fs.statSync(fromFull).size && fs.readFileSync(existingFull).equals(fs.readFileSync(fromFull))) {
              placed.set(key, stored);
              usedTargets.add(`${base}|${stored.toLowerCase()}`);
              return stored;
            }
          } catch { /* si genera un nome distinto */ }
        }
        targetName = `${stem}_${i}${ext}`;
        stored = [...subdirs, targetName].join('/');
      }
      usedTargets.add(`${base}|${stored.toLowerCase()}`);
      const stagedRel = tempPath(s.code, base, ...subdirs, targetName);
      const stagedFull = path.join(DATA_DIR, stagedRel);
      fs.mkdirSync(path.dirname(stagedFull), { recursive: true });
      const from = path.join(s.dir, ...entry.split('/'));
      try { fs.linkSync(from, stagedFull); } catch { fs.copyFileSync(from, stagedFull); }
      const destRel = path.join(base, ...subdirs, targetName);
      const destFull = path.join(DATA_DIR, destRel);
      if (exists(destFull)) {
        const backupRel = tempPath(s.code, 'sostituiti', String(++replacedIdx));
        note.moves.push({ from: destRel, to: backupRel });
      }
      note.moves.push({ from: stagedRel, to: destRel });
      placed.set(key, stored);
      return stored;
    },
    drop(at) { const rel = path.relative(DATA_DIR, at); if (!note.drop.includes(rel)) note.drop.push(rel); }
  };
}
