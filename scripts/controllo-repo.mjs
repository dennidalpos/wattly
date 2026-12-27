// Controllo prima di pubblicare: nel repository solo codice, testi e immagini nostre. Loghi, listini, modelli PDF dei
// fornitori, documenti e dati dei clienti stanno nei dati dell'installazione (data/), mai qui.
// Uso (dalla cartella del progetto): npm run controllo
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
/** File non di testo ammessi: opera nostra o fatti con i dati inventati della demo. */
const OURS = [/^docs\/images\/[\w-]+\.png$/, /^web\/public\/favicon\.svg$/];
const TEXT = /\.(?:tsx?|m?js|cjs|json|css|html|md|ya?ml|ps1|bat|cmd|sh|iss|txt|toml)$|(?:^|\/)(?:LICENSE|\.git(?:ignore|attributes)|\.editorconfig|\.npmrc|\.nvmrc|\.oxlintrc\.json)$/i;
const PRIVATE = /^(?:data|documentazione|backup)\/|(?:^|\/)(?:private|moduli)\/|(?:^|\/)modulo\.json$|\.(?:db|sqlite3?|pfx|pem|key|p12)$|(?:^|\/)\.env/i;
const MAX = 1024 * 1024;

let files;
try {
  // Anche i file nuovi non ancora aggiunti, esclusi quelli ignorati
  files = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], { cwd: APP, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).split('\0').filter(Boolean);
} catch { files = null; }

if (!files) console.log('Non è una cartella git: controllo saltato.');
const bad = [];
for (const f of files ?? []) {
  const full = path.join(APP, f);
  if (!fs.existsSync(full)) continue;
  if (PRIVATE.test(f)) { bad.push(`${f}: dati o chiavi private`); continue; }
  if (OURS.some((r) => r.test(f))) continue;
  if (!TEXT.test(f)) { bad.push(`${f}: immagine, documento o file non previsto (se è opera nostra, aggiungerlo a OURS)`); continue; }
  if (fs.statSync(full).size > MAX && !f.endsWith('package-lock.json')) bad.push(`${f}: oltre 1 MB`);
  // Un'immagine vera incorporata in un file di testo; quelle minuscole delle prove passano
  if (/data:(?:image|application|font)\/[\w.+-]+;base64,[A-Za-z0-9+/]{2000}/.test(fs.readFileSync(full, 'utf8'))) bad.push(`${f}: contiene un'immagine o un documento incorporato`);
}
for (const b of bad) console.log('ERR', b);
console.log(bad.length ? `REPOSITORY: ${bad.length} FILE DA TOGLIERE` : 'REPOSITORY: TUTTO OK');
process.exitCode = bad.length ? 1 : 0;
