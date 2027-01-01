// Prepara la versione senza installazione: lo stesso pacchetto del Setup, senza la finestra (Electron) e con i file da aprire con un doppio clic
// (installer/zip). L'unico .exe è node.exe, firmato da chi lo pubblica: i nostri, senza firma, sono quelli che Windows e gli antivirus fermano.
// Uso, dopo prepara_pacchetto.mjs:  node installer/prepara_zip.mjs   →  installer/out/Wattly-<versione>-browser.zip e il suo .sha256
// Con WATTLY_BUILD=<numero> (setup_locale.mjs) il nome è Wattly-<versione>-build.<numero>-browser.zip; le versioni pubblicate non lo usano
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const HERE = import.meta.dirname;
const FROM = path.join(HERE, 'out', 'app');
const ROOT = path.join(HERE, 'out', 'zip');
// Senza il numero di versione: chi aggiorna estrae nello stesso punto, e i collegamenti restano buoni
const DIR = path.join(ROOT, 'Wattly');
if (!fs.existsSync(path.join(FROM, 'node', 'node.exe'))) throw new Error('Prima serve il pacchetto: node installer/prepara_pacchetto.mjs');

fs.rmSync(ROOT, { recursive: true, force: true });
fs.mkdirSync(DIR, { recursive: true });
for (const name of fs.readdirSync(FROM)) if (!['electron', 'desktop'].includes(name)) fs.cpSync(path.join(FROM, name), path.join(DIR, name), { recursive: true });
fs.copyFileSync(path.join(HERE, '..', 'scripts', 'windows', 'collegamenti.mjs'), path.join(DIR, 'scripts', 'windows', 'collegamenti.mjs'));
for (const name of fs.readdirSync(path.join(HERE, 'zip'))) {
  // A capo di Windows, qualunque siano nel checkout: con quelli di Unix cmd.exe può saltare le etichette. Il Blocco note riconosce gli accenti dal BOM
  const body = fs.readFileSync(path.join(HERE, 'zip', name), 'utf8').replace(/\r?\n/g, '\r\n');
  fs.writeFileSync(path.join(DIR, name), name.endsWith('.txt') ? `\uFEFF${body}` : body);
}

const { version } = JSON.parse(fs.readFileSync(path.join(HERE, '..', 'package.json'), 'utf8'));
const build = process.env.WATTLY_BUILD;
if (build && !/^\d+$/.test(build)) throw new Error(`WATTLY_BUILD non è un numero: ${build}`);
const name = `Wattly-${version}${build ? `-build.${build}` : ''}-browser.zip`;
const zip = path.join(HERE, 'out', name);
fs.rmSync(zip, { force: true });
// Il tar di Windows scrive anche gli ZIP; quello di Git, che può venire prima nel PATH, no
const r = spawnSync(path.join(process.env.SystemRoot, 'System32', 'tar.exe'), ['-a', '-c', '-f', zip, '-C', ROOT, 'Wattly'], { stdio: 'inherit' });
if (r.status !== 0) throw new Error('ZIP non creato');
const sha = crypto.createHash('sha256').update(fs.readFileSync(zip)).digest('hex');
fs.writeFileSync(`${zip}.sha256`, `${sha}  ${name}\n`);
console.log(`${name}: ${(fs.statSync(zip).size / 1048576).toFixed(1)} MB, SHA256 ${sha}`);
