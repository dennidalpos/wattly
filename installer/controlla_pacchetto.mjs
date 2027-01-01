// Controlla i file del pacchetto (o del programma installato): ci sono quelli che servono e nessun dato, chiave, modulo o PDF.
// Uso:  node installer/controlla_pacchetto.mjs <cartella> [file in cui scrivere l'elenco] [--zip]
// Con --zip è la versione senza installazione (prepara_zip.mjs): niente Electron né finestra, e nessun .exe oltre a node.exe.
import fs from 'node:fs';
import path from 'node:path';

const ZIP = process.argv.includes('--zip');
const [folder, list] = process.argv.slice(2).filter((a) => a !== '--zip');
const ROOT = path.resolve(folder);
const files = fs.readdirSync(ROOT, { recursive: true, withFileTypes: true })
  .filter((e) => !e.isDirectory())
  .map((e) => path.relative(ROOT, path.join(e.parentPath, e.name)).replaceAll('\\', '/'))
  .sort();

/**
 * Tutti i file di Electron nel pacchetto (desktop/prepara.mjs), uno per uno: una versione nuova che ne aggiunge o ne toglie ferma qui, e si
 * decide. Non ci sono electron.exe, che ora è Wattly.exe, né default_app.asar, che aprirebbe qualunque programma.
 */
const chromium = ['Wattly.exe', 'LICENSE', 'LICENSES.chromium.html', 'version', 'icudtl.dat', 'resources.pak', 'chrome_100_percent.pak', 'chrome_200_percent.pak',
  'snapshot_blob.bin', 'v8_context_snapshot.bin', 'd3dcompiler_47.dll', 'dxcompiler.dll', 'electron_wer.dll', 'ffmpeg.dll', 'vk_swiftshader.dll',
  'vk_swiftshader_icd.json', 'vulkan-1.dll', 'locales/en-US.pak', 'locales/it.pak'].map((f) => `electron/${f}`);
const windowFiles = [...chromium, 'electron/resources/app/package.json', 'desktop/main.mjs', 'desktop/finestra.mjs'];
/** Solo nello ZIP: i file da aprire con un doppio clic e chi crea i collegamenti. */
const zipFiles = ['Avvia Wattly.cmd', 'Chiudi Wattly.cmd', 'Collegamenti Wattly.cmd', 'LEGGIMI.txt', 'scripts/windows/collegamenti.mjs'];
const required = [...(ZIP ? zipFiles : windowFiles), 'node/node.exe', 'node/LICENSE', 'server/dist/server/src/index.js', 'server/dist/server/src/pdf/build-moduli-v3.mjs',
  'server/node_modules/express/package.json', 'server/node_modules/@napi-rs/canvas-win32-x64-msvc/package.json',
  'server/node_modules/@tesseract.js-data/ita/package.json', 'web/dist/index.html', 'shared/src/comuni-belfiore.ts', 'docs/guida-moduli-personalizzabili.md',
  'scripts/tieni-acceso.mjs', 'scripts/windows/avvia_installato.mjs', 'scripts/windows/ripristina_backup.ps1',
  'server/dist/server/src/services/system/restore-worker.mjs', 'server/dist/server/src/db/triggers.mjs', 'LICENSE', 'wattly.ico'];
/** Tutto ciò che può stare nel pacchetto; unins000.* li aggiunge l'installatore. */
const allowed = /^(electron\/resources\/app\/package\.json|desktop\/(main|finestra)\.mjs|node\/(node\.exe|LICENSE)|server\/(dist\/(build\.json|server\/src\/.+|shared\/src\/.+)|node_modules\/.+|package(-lock)?\.json)|web\/dist\/.+|shared\/src\/comuni-belfiore\.ts|docs\/guida-moduli-personalizzabili\.md|scripts\/tieni-acceso\.mjs|scripts\/windows\/(avvia_installato\.mjs|ripristina_backup\.ps1|crea_certificato_https\.ps1)|LICENSE|wattly\.ico|unins\d{3}\.(exe|dat|msg))$/;
const forbiddenFile = /(^|\/)(\.secret\.key|modulo\.json|\.env(\..*)?|[^/]*\.(pdf|db|db-wal|db-shm|sqlite|pfx|p12|pem|key|cer|crt|xlsx?|xlsm|docx?|log))$/i;
const forbiddenFolder = /(^|\/)(private|data|documentazione|backup|uploads|modulistica|portale|moduli|templates\/pda)\//i;

const problems = [];
for (const f of required) if (!files.includes(f)) problems.push(`manca ${f}`);
for (const f of files) {
  // Nei file di Chromium una chiave non è nostra; nome e numero li decide già l'elenco
  const own = !f.startsWith('server/node_modules/') && !chromium.includes(f);
  const fits = ZIP ? zipFiles.includes(f) || (allowed.test(f) && !/^(electron|desktop)\/|^unins/.test(f)) : allowed.test(f) || chromium.includes(f);
  if (!fits) problems.push(`non previsto: ${f}`);
  if (ZIP && /\.(exe|com|scr|msi)$/i.test(f) && f !== 'node/node.exe') problems.push(`programma non previsto nello ZIP: ${f}`);
  if (forbiddenFile.test(f)) problems.push(`tipo di file vietato: ${f}`);
  if (own && forbiddenFolder.test(f)) problems.push(`cartella vietata: ${f}`);
  if (own && !/\.(exe|ico|dat|msg)$/.test(f) && /-----BEGIN [A-Z ]*PRIVATE KEY-----/.test(fs.readFileSync(path.join(ROOT, f), 'latin1'))) problems.push(`chiave nel testo: ${f}`);
}
// Le funzioni di Electron che non servono sono spente (FUSES in desktop/prepara.mjs): qui si legge quello che c'è scritto davvero nel programma
if (files.includes('electron/Wattly.exe')) {
  const exe = fs.readFileSync(path.join(ROOT, 'electron', 'Wattly.exe'));
  const at = exe.indexOf('dL7pKGdnNz796PbbjQWNKmHXBZaB9tsX');
  const fuses = at < 0 ? 'non trovate' : exe.toString('latin1', at + 34, at + 34 + exe[at + 33]);
  if (fuses !== '010000001') problems.push(`funzioni di Wattly.exe diverse dal previsto: ${fuses}`);
}
// Windows si ferma a 260 caratteri: circa 61 servono per la cartella del programma con un nome utente di 20
const longest = files.reduce((a, b) => (b.length > a.length ? b : a), '');
if (longest.length > 195) problems.push(`percorso troppo lungo (${longest.length}): ${longest}`);

if (list) fs.writeFileSync(list, `${files.join('\n')}\n`);
const bytes = files.reduce((n, f) => n + fs.statSync(path.join(ROOT, f)).size, 0);
console.log(`${files.length} file, ${Math.round(bytes / 1048576)} MB, percorso più lungo ${longest.length} caratteri`);
for (const p of problems) console.error('ERR ', p);
console.log(problems.length ? 'CONTENUTO DEL PACCHETTO: ERRORI' : 'CONTENUTO DEL PACCHETTO: TUTTO OK');
process.exitCode = problems.length ? 1 : 0;
