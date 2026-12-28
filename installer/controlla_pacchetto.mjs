// Controlla i file del pacchetto (o del programma installato): ci sono quelli che servono e nessun dato, chiave, modulo o PDF.
// Uso:  node installer/controlla_pacchetto.mjs <cartella> [file in cui scrivere l'elenco]
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(process.argv[2]);
const files = fs.readdirSync(ROOT, { recursive: true, withFileTypes: true })
  .filter((e) => !e.isDirectory())
  .map((e) => path.relative(ROOT, path.join(e.parentPath, e.name)).replaceAll('\\', '/'))
  .sort();

const required = ['node/node.exe', 'node/LICENSE', 'server/dist/server/src/index.js', 'server/dist/server/src/pdf/build-moduli-v3.mjs',
  'server/node_modules/express/package.json', 'server/node_modules/@napi-rs/canvas-win32-x64-msvc/package.json',
  'server/node_modules/@tesseract.js-data/ita/package.json', 'web/dist/index.html', 'shared/src/comuni-belfiore.ts',
  'scripts/tieni-acceso.mjs', 'scripts/windows/avvia_installato.mjs', 'scripts/windows/ripristina_backup.ps1', 'LICENSE', 'wattly.ico'];
/** Tutto ciò che può stare nel pacchetto; unins000.* li aggiunge l'installatore. */
const allowed = /^(node\/(node\.exe|LICENSE)|server\/(dist\/(build\.json|server\/src\/.+|shared\/src\/.+)|node_modules\/.+|package(-lock)?\.json)|web\/dist\/.+|shared\/src\/comuni-belfiore\.ts|scripts\/tieni-acceso\.mjs|scripts\/windows\/(avvia_installato\.mjs|ripristina_backup\.ps1|crea_certificato_https\.ps1)|LICENSE|wattly\.ico|unins\d{3}\.(exe|dat|msg))$/;
const forbiddenFile = /(^|\/)(\.secret\.key|modulo\.json|\.env(\..*)?|[^/]*\.(pdf|db|db-wal|db-shm|sqlite|pfx|p12|pem|key|cer|crt|xlsx?|xlsm|docx?|log))$/i;
const forbiddenFolder = /(^|\/)(private|data|documentazione|backup|uploads|modulistica|portale|moduli|templates\/pda)\//i;

const problems = [];
for (const f of required) if (!files.includes(f)) problems.push(`manca ${f}`);
for (const f of files) {
  const own = !f.startsWith('server/node_modules/');
  if (!allowed.test(f)) problems.push(`non previsto: ${f}`);
  if (forbiddenFile.test(f)) problems.push(`tipo di file vietato: ${f}`);
  if (own && forbiddenFolder.test(f)) problems.push(`cartella vietata: ${f}`);
  if (own && !/\.(exe|ico|dat|msg)$/.test(f) && /-----BEGIN [A-Z ]*PRIVATE KEY-----/.test(fs.readFileSync(path.join(ROOT, f), 'latin1'))) problems.push(`chiave nel testo: ${f}`);
}
// Windows si ferma a 260 caratteri: circa 61 servono per la cartella del programma con un nome utente di 20
const longest = files.reduce((a, b) => (b.length > a.length ? b : a), '');
if (longest.length > 195) problems.push(`percorso troppo lungo (${longest.length}): ${longest}`);

if (process.argv[3]) fs.writeFileSync(process.argv[3], `${files.join('\n')}\n`);
const bytes = files.reduce((n, f) => n + fs.statSync(path.join(ROOT, f)).size, 0);
console.log(`${files.length} file, ${Math.round(bytes / 1048576)} MB, percorso più lungo ${longest.length} caratteri`);
for (const p of problems) console.error('ERR ', p);
console.log(problems.length ? 'CONTENUTO DEL PACCHETTO: ERRORI' : 'CONTENUTO DEL PACCHETTO: TUTTO OK');
process.exitCode = problems.length ? 1 : 0;
