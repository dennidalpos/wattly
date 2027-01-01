// Crea il Setup su questo PC, con gli stessi passi e le stesse versioni di .github/workflows/release.yml: Node ed Electron si scaricano una volta
// sola in setup/strumenti e se ne controlla lo SHA256; Inno Setup 7.1 deve essere già installato (WATTLY_INNO = cartella di ISCC.exe, se è altrove).
// Compila l'ultimo commit in una copia temporanea: dati, moduli privati e modifiche senza commit non entrano. Non installa e non prova niente:
// la prova su PC puliti la fa il workflow. Insieme crea lo ZIP senza installazione (prepara_zip.mjs). Risultato in setup/<versione>_<commit>_locale,
// coi nomi Wattly-<versione>-build.<numero>-Setup.exe e Wattly-<versione>-build.<numero>-browser.zip (numero = conteggio dei commit). Uso: npm run setup, oppure installer\crea_setup.ps1,
// che crea il Setup e cancella le build locali precedenti.
import { spawn, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const APP = path.resolve(import.meta.dirname, '..');
const TOOLS = path.join(APP, 'setup', 'strumenti');
const began = Date.now();
const say = (text) => { console.log(`[${String(Math.round((Date.now() - began) / 1000)).padStart(3)} s] ${text}`); };
const sha256 = (file) => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const git = (...args) => {
  const r = spawnSync('git', args, { cwd: APP, encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`git ${args[0]}: ${r.stderr || r.error?.message}`);
  return r.stdout.trim();
};

/** Versioni e impronte stanno solo nel workflow. */
const workflow = fs.readFileSync(path.join(APP, '.github', 'workflows', 'release.yml'), 'utf8');
const pinned = (name) => {
  const value = new RegExp(`^  ${name}: (\\S+)$`, 'm').exec(workflow)?.[1];
  if (!value) throw new Error(`${name} non trovato in .github/workflows/release.yml`);
  return value;
};

/** Cartella dello strumento già estratto, scaricato e controllato se manca. */
async function tool(name, url, sha) {
  const dir = path.join(TOOLS, name);
  if (fs.existsSync(dir)) return dir;
  say(`Scarico ${name}...`);
  const zip = `${dir}.zip`;
  const partial = `${dir}.parziale`;
  fs.mkdirSync(TOOLS, { recursive: true });
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${url}: risposta ${r.status}`);
  fs.writeFileSync(zip, Buffer.from(await r.arrayBuffer()));
  const got = sha256(zip);
  if (got !== sha) {
    fs.rmSync(zip);
    throw new Error(`${url}: SHA256 ${got}, atteso ${sha}`);
  }
  fs.rmSync(partial, { recursive: true, force: true });
  fs.mkdirSync(partial);
  // Il tar di Windows apre anche gli ZIP; quello di Git, che può venire prima nel PATH, no
  const x = spawnSync(path.join(process.env.SystemRoot, 'System32', 'tar.exe'), ['-xf', zip, '-C', partial], { stdio: 'inherit' });
  if (x.status !== 0) throw new Error(`${name}: ZIP non estratto`);
  fs.renameSync(partial, dir);
  fs.rmSync(zip);
  return dir;
}

function findInno() {
  const places = [process.env.WATTLY_INNO, path.join(process.env.LOCALAPPDATA ?? '', 'Programs', 'Inno Setup 7'),
    path.join(process.env['ProgramFiles(x86)'] ?? '', 'Inno Setup 7'), path.join(process.env.ProgramFiles ?? '', 'Inno Setup 7')];
  const found = places.filter(Boolean).map((d) => path.join(d, 'ISCC.exe')).find((f) => fs.existsSync(f));
  if (!found) throw new Error(`Inno Setup non trovato: installarlo da https://jrsoftware.org/isdl.php (versione usata per pubblicare: ${pinned('INNO_VERSION')})`);
  return found;
}

/** Esegue un comando nella copia; quello che scrive si vede solo se non riesce. */
const run = (command, args, cwd, env) => new Promise((resolve, reject) => {
  const options = { cwd, env, stdio: ['ignore', 'pipe', 'pipe'] };
  // Su Windows npm è un file .cmd e richiede la shell: comando in un'unica stringa (gli argomenti sono fissi, scritti qui sotto)
  const p = command === 'npm' ? spawn(`npm ${args.join(' ')}`, { ...options, shell: true }) : spawn(command, args, options);
  let out = '';
  for (const s of [p.stdout, p.stderr]) s.on('data', (d) => { out += d; });
  p.once('error', reject);
  p.once('close', (code) => {
    if (code === 0) resolve(out);
    else reject(new Error(`${path.basename(command)} ${args.join(' ')}\n${out}`));
  });
});

async function main() {
  if (process.platform !== 'win32' || process.arch !== 'x64') throw new Error('Il Setup si crea solo su Windows x64');
  const iscc = findInno();
  const commit = git('rev-parse', '--short', 'HEAD');
  if (git('status', '--porcelain')) console.log('ATTENZIONE: ci sono modifiche senza commit, che non entrano nel Setup.');

  const nodeName = `node-v${pinned('NODE_VERSION')}-win-x64`;
  const electronName = `electron-v${pinned('ELECTRON_VERSION')}-win32-x64`;
  const NODE = path.join(await tool(nodeName, `https://nodejs.org/dist/v${pinned('NODE_VERSION')}/${nodeName}.zip`, pinned('NODE_SHA256')), nodeName);
  const ELECTRON = await tool(electronName, `https://github.com/electron/electron/releases/download/v${pinned('ELECTRON_VERSION')}/${electronName}.zip`, pinned('ELECTRON_SHA256'));

  const COPY = fs.mkdtempSync(path.join(os.tmpdir(), 'wattly_setup_'));
  try {
    git('clone', '--quiet', '--no-hardlinks', APP, COPY);
    git('-C', COPY, 'checkout', '--quiet', '--detach', commit);
    const { version } = JSON.parse(fs.readFileSync(path.join(COPY, 'package.json'), 'utf8'));
    const build = git('-C', COPY, 'rev-list', '--count', 'HEAD');
    say(`Wattly ${version} (build ${build}), commit ${commit}: installo i componenti...`);
    // Si compila con il Node che va nel pacchetto. Porta 0: un Wattly acceso in un'altra cartella non c'entra con questa copia
    const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(path|port|app_data_dir|npm_.*)$/i.test(k)));
    Object.assign(env, { PATH: `${NODE};${process.env.PATH}`, PORT: '0' });
    const node = path.join(NODE, 'node.exe');
    await Promise.all(['server', 'web'].map((d) => run('npm', ['ci', '--no-audit', '--no-fund', '--prefix', d], COPY, env)));
    say('Compilo pagina e server...');
    await Promise.all(['build:web', 'build:server'].map((s) => run('npm', ['run', s], COPY, env)));
    say('Preparo il pacchetto...');
    await run(node, ['installer/prepara_pacchetto.mjs', NODE, ELECTRON], COPY, env);
    const content = await run(node, ['installer/controlla_pacchetto.mjs', 'installer/out/app', 'installer/out/contents.txt'], COPY, env);
    console.log(content.trim());
    say('Creo il Setup (è il passo più lungo) e lo ZIP...');
    const [, zipped] = await Promise.all([
      run(iscc, ['/Qp', `/DAppVersion=${version}`, `/DAppBuild=${build}`, 'installer\\wattly.iss'], COPY, env),
      run(node, ['installer/prepara_zip.mjs'], COPY, { ...env, WATTLY_BUILD: build })
        .then(async (made) => made + await run(node, ['installer/controlla_pacchetto.mjs', 'installer/out/zip/Wattly', 'installer/out/contents-zip.txt', '--zip'], COPY, env))
    ]);
    console.log(zipped.trim());

    const name = `Wattly-${version}-build.${build}-Setup.exe`;
    const OUT = path.join(APP, 'setup', `${version}_${commit}_locale`);
    fs.rmSync(OUT, { recursive: true, force: true });
    fs.mkdirSync(OUT, { recursive: true });
    const zip = `Wattly-${version}-build.${build}-browser.zip`;
    for (const f of [name, 'contents.txt', zip, `${zip}.sha256`, 'contents-zip.txt']) fs.copyFileSync(path.join(COPY, 'installer', 'out', f), path.join(OUT, f));
    const sha = sha256(path.join(OUT, name));
    fs.writeFileSync(path.join(OUT, `${name}.sha256`), `${sha}  ${name}\n`);
    say(`Pronto: ${path.join(OUT, name)}`);
    console.log(`${(fs.statSync(path.join(OUT, name)).size / 1048576).toFixed(1)} MB, SHA256 ${sha}`);
  } finally {
    fs.rmSync(COPY, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
  }
}

try {
  await main();
} catch (e) {
  console.error(`SETUP NON CREATO: ${e.message}`);
  process.exitCode = 1;
}
