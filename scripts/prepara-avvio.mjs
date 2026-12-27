// Prepara Wattly prima dell'avvio (usato da avvia_app.bat):
// installa i componenti e ricompila interfaccia e server se mancano o se i file da cui dipendono sono cambiati.
// Con Wattly acceso si ferma: ricompilerebbe i file che il server sta usando.
// Uso (dalla cartella del progetto):  node scripts/prepara-avvio.mjs   [--forza  per ricompilare tutto]
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { fermaSeAcceso } from './porta-libera.mjs';

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const force = process.argv.includes('--forza');
const run = (args, cwd = APP) => {
  // Su Windows npm è un file .cmd e richiede la shell: comando in un'unica stringa (gli argomenti sono fissi, scritti qui sotto)
  const r = process.platform === 'win32'
    ? spawnSync(`npm ${args.join(' ')}`, { cwd, stdio: 'inherit', shell: true })
    : spawnSync('npm', args, { cwd, stdio: 'inherit' });
  if (r.status !== 0) { console.error(`Comando non riuscito: npm ${args.join(' ')}`); process.exit(r.status || 1); }
};

/** File di una cartella (o il file stesso), relativi ad APP; ciò che non esiste non conta, e nemmeno i sorgenti dei moduli dell'installazione. */
function filesIn(rel) {
  if (rel === 'server/src/private') return [];
  const stat = fs.statSync(path.join(APP, rel), { throwIfNoEntry: false });
  if (!stat) return [];
  return stat.isDirectory() ? fs.readdirSync(path.join(APP, rel)).flatMap((name) => filesIn(`${rel}/${name}`)) : [rel];
}
/** Impronta di percorsi e contenuti: le date non bastano, i file estratti da uno ZIP di GitHub hanno quella del commit. */
function fingerprint(paths) {
  const hash = crypto.createHash('sha256');
  for (const f of paths.flatMap(filesIn).sort()) {
    hash.update(`${f}\0${crypto.createHash('sha256').update(fs.readFileSync(path.join(APP, f))).digest('hex')}\n`);
  }
  return hash.digest('hex');
}
const readJson = (p) => { try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return {}; } };
/**
 * Esegue `action` se l'impronta di `paths` non è quella salvata in `file`, e la salva solo se è riuscita (altrimenti `run` esce).
 * Il file sta con ciò che descrive: `npm run build` lo elimina, e il primo avvio dopo ripete il passo una volta.
 */
function step(file, paths, message, action, always = false) {
  const target = path.join(APP, file);
  const before = fingerprint(paths);
  if (!always && readJson(target).impronta === before) return;
  console.log(message);
  // Un passo interrotto a metà va ripetuto, anche se poi i sorgenti tornano quelli di prima
  if (fs.existsSync(target)) fs.writeFileSync(target, JSON.stringify({ ...readJson(target), impronta: undefined }));
  action();
  fs.writeFileSync(target, JSON.stringify({ ...readJson(target), impronta: before }));
}

/** Componenti installati nelle versioni richieste. npm scrive l'elenco di ciò che ha installato alla fine; quelli facoltativi (altri sistemi) possono mancare. */
function installed(part) {
  const wanted = readJson(path.join(APP, part, 'package-lock.json')).packages;
  const present = readJson(path.join(APP, part, 'node_modules', '.package-lock.json')).packages;
  return Boolean(wanted && present) && Object.entries(wanted).every(([name, p]) => !name
    || (present[name] ? present[name].version === p.version && present[name].integrity === p.integrity : p.optional || p.devOptional));
}

await fermaSeAcceso();

// Come in server/src/db/connection.ts, ma prima di installare e compilare
const DATA = process.env.APP_DATA_DIR ? path.resolve(process.env.APP_DATA_DIR) : path.join(APP, 'data');
if (!fs.existsSync(DATA) && ['pronto', 'in_corso'].some((s) => fs.existsSync(`${DATA}_ripristino_${s}`))) {
  console.error('Un ripristino si è interrotto e la cartella dei dati manca: Wattly non parte per non crearne una vuota. I dati non sono persi.');
  console.error('Rilanciare lo stesso comando di ripristino (scripts\\windows\\ripristina_backup.ps1 -Backup "<cartella delle copie>"), poi avviare Wattly.');
  process.exit(1);
}

for (const part of ['server', 'web']) {
  if (installed(part)) continue;
  console.log(`Installo i componenti (${part})...`);
  run(['install', '--no-audit', '--no-fund'], path.join(APP, part));
}
// La pagina contiene anche la versione di Wattly e l'elenco delle librerie (vite.config.ts): contano anche i file che li dichiarano
step('web/dist/.wattly.json', ['web/src', 'web/public', 'shared/src', 'package.json', 'server/package-lock.json', 'web/package-lock.json',
  'web/index.html', 'web/vite.config.ts', 'web/postcss.config.js', 'web/tsconfig.json'], "Compilo l'interfaccia...",
() => run(['--prefix', 'web', 'run', 'build']), force);
// L'impronta del server sta in build.json, scritto da server/scripts/build.mjs alla fine della compilazione
step('server/dist/build.json', ['server/src', 'shared/src', 'server/package-lock.json', 'server/tsconfig.json', 'server/tsconfig.build.json',
  'server/scripts/build.mjs'], 'Compilo il server...', () => run(['--prefix', 'server', 'run', 'build']), force);
console.log('Wattly pronto.');
