// Prepara in installer/out/app i file che finiscono nell'installatore: Node, server e pagina compilati, dipendenze di produzione, e Wattly.exe
// con la sua finestra (desktop/prepara.mjs).
// Si usa da una copia pulita, nel workflow di rilascio e in installer/setup_locale.mjs: si ferma se trova dati o moduli privati.
// Uso, dopo `npm run build`:  node installer/prepara_pacchetto.mjs <cartella di Node> <cartella di Electron>
// Tutti e due per Windows x64, già estratti: versioni e SHA256 in .github/workflows/release.yml.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { prepareDesktop } from '../desktop/prepara.mjs';

const APP = path.resolve(import.meta.dirname, '..');
const NODE_DIR = path.resolve(process.argv[2] || '');
const ELECTRON_DIR = path.resolve(process.argv[3] || '');
const OUT = path.join(APP, 'installer', 'out', 'app');

const extra = ['data', 'documentazione', 'backup', 'moduli', 'server/src/private', 'server/dist/server/src/private', 'tests/private', 'docs/private']
  .filter((d) => fs.existsSync(path.join(APP, d)));
if (extra.length) throw new Error(`Non è un checkout pubblico pulito, pacchetto non creato. Presenti: ${extra.join(', ')}`);
if (!process.argv[2] || !fs.existsSync(path.join(NODE_DIR, 'node.exe'))) throw new Error('Indicare la cartella di Node per Windows x64 (con node.exe)');
if (!process.argv[3] || !fs.existsSync(path.join(ELECTRON_DIR, 'electron.exe'))) throw new Error('Indicare, dopo quella di Node, la cartella di Electron per Windows x64 (con electron.exe)');

fs.rmSync(OUT, { recursive: true, force: true });
/** Solo i file elencati qui entrano nel pacchetto (origine → destinazione). */
const copies = [
  [path.join(NODE_DIR, 'node.exe'), 'node/node.exe'],
  [path.join(NODE_DIR, 'LICENSE'), 'node/LICENSE'],
  [path.join(APP, 'server', 'dist'), 'server/dist'],
  [path.join(APP, 'server', 'package.json'), 'server/package.json'],
  [path.join(APP, 'server', 'package-lock.json'), 'server/package-lock.json'],
  [path.join(APP, 'web', 'dist'), 'web/dist'],
  [path.join(APP, 'shared', 'src', 'comuni-belfiore.ts'), 'shared/src/comuni-belfiore.ts'], // letto da build-moduli-v3.mjs
  [path.join(APP, 'docs', 'guida-moduli-personalizzabili.md'), 'docs/guida-moduli-personalizzabili.md'], // scaricabile da Impostazioni → Moduli
  [path.join(APP, 'scripts', 'tieni-acceso.mjs'), 'scripts/tieni-acceso.mjs'], // usato da avvia_installato.mjs
  ...['avvia_installato.mjs', 'ripristina_backup.ps1', 'crea_certificato_https.ps1'].map((f) => [path.join(APP, 'scripts', 'windows', f), `scripts/windows/${f}`]),
  [path.join(APP, 'LICENSE'), 'LICENSE']
];
for (const [from, to] of copies) {
  const dest = path.join(OUT, to);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.cpSync(from, dest, { recursive: true });
}

// Dipendenze di produzione dal lockfile, senza eseguire i loro script di installazione
const npm = spawnSync('npm ci --omit=dev --ignore-scripts --no-audit --no-fund', { cwd: path.join(OUT, 'server'), stdio: 'inherit', shell: true });
if (npm.status !== 0) throw new Error('Dipendenze di produzione non installate');

// Icona dei collegamenti e dell'installatore, dal logo della pagina: file .ico con immagini PNG
const { createCanvas, loadImage } = createRequire(path.join(APP, 'server', 'package.json'))('@napi-rs/canvas');
const svg = fs.readFileSync(path.join(APP, 'web', 'public', 'favicon.svg'), 'utf8');
const images = [];
for (const size of [16, 32, 48, 256]) {
  const logo = await loadImage(Buffer.from(svg.replace('<svg ', `<svg width="${size}" height="${size}" `)));
  const c = createCanvas(size, size);
  c.getContext('2d').drawImage(logo, 0, 0, size, size);
  images.push({ size, png: c.toBuffer('image/png') });
}
const head = Buffer.alloc(6 + 16 * images.length);
head.writeUInt16LE(1, 2);
head.writeUInt16LE(images.length, 4);
let offset = head.length;
images.forEach(({ size, png }, i) => {
  const at = 6 + 16 * i;
  head[at] = size % 256; // 0 vuol dire 256
  head[at + 1] = size % 256;
  head.writeUInt16LE(1, at + 4);
  head.writeUInt16LE(32, at + 6);
  head.writeUInt32LE(png.length, at + 8);
  head.writeUInt32LE(offset, at + 12);
  offset += png.length;
});
fs.writeFileSync(path.join(OUT, 'wattly.ico'), Buffer.concat([head, ...images.map((x) => x.png)]));

// Dopo l'icona e il resto: Wattly.exe la prende da lì
prepareDesktop(ELECTRON_DIR, OUT);
console.log(`Pacchetto pronto in ${OUT}`);
