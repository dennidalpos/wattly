// Prepara Wattly prima dell'avvio (usato da avvia_app.bat):
// installa i componenti se mancano e ricompila interfaccia e server se i sorgenti sono più recenti della versione compilata.
// Uso (dalla cartella del progetto):  node scripts/prepara-avvio.mjs   [--forza  per ricompilare tutto]
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const force = process.argv.includes('--forza');
const run = (args, cwd = APP) => {
  // Su Windows npm è un file .cmd e richiede la shell: comando in un'unica stringa (gli argomenti sono fissi, scritti qui sotto)
  const r = process.platform === 'win32'
    ? spawnSync(`npm ${args.join(' ')}`, { cwd, stdio: 'inherit', shell: true })
    : spawnSync('npm', args, { cwd, stdio: 'inherit' });
  if (r.status !== 0) { console.error(`Comando non riuscito: npm ${args.join(' ')}`); process.exit(r.status || 1); }
};
function newest(dir) {
  let t = 0;
  if (!fs.existsSync(dir)) return 0;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.name === 'node_modules' || e.name === 'dist') continue;
    const p = path.join(dir, e.name);
    t = Math.max(t, e.isDirectory() ? newest(p) : fs.statSync(p).mtimeMs);
  }
  return t;
}
const mtime = (p) => (fs.existsSync(p) ? fs.statSync(p).mtimeMs : 0);

for (const part of ['server', 'web']) {
  const lock = path.join(APP, part, 'package-lock.json');
  const installed = path.join(APP, part, 'node_modules', '.package-lock.json');
  if (!fs.existsSync(installed) || mtime(lock) > mtime(installed)) {
    console.log(`Installo i componenti (${part})...`);
    run(['install', '--no-audit', '--no-fund'], path.join(APP, part));
  }
}
const shared = newest(path.join(APP, 'shared', 'src'));
// La pagina contiene anche la versione di Wattly e l'elenco delle librerie (vite.config.ts): contano anche i file che li dichiarano
const webFiles = ['package.json', 'server/package-lock.json', 'web/package-lock.json', 'web/index.html', 'web/vite.config.ts', 'web/postcss.config.js'];
const webSrc = Math.max(newest(path.join(APP, 'web', 'src')), newest(path.join(APP, 'web', 'public')), shared, ...webFiles.map((f) => mtime(path.join(APP, f))));
if (force || mtime(path.join(APP, 'web', 'dist', 'index.html')) < webSrc) {
  console.log("Compilo l'interfaccia...");
  run(['--prefix', 'web', 'run', 'build']);
}
const serverSrc = Math.max(newest(path.join(APP, 'server', 'src')), shared);
if (force || mtime(path.join(APP, 'server', 'dist', 'build.json')) < serverSrc) {
  console.log('Compilo il server...');
  run(['--prefix', 'server', 'run', 'build']);
}
console.log('Wattly pronto.');
