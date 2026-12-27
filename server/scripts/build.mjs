// Compila il server in server/dist (avvio con `node`, senza tradurre TypeScript a ogni avvio).
// Uso: npm --prefix server run build
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SERVER = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIST = path.join(SERVER, 'dist');
fs.rmSync(DIST, { recursive: true, force: true });
const tsc = spawnSync(process.execPath, [path.join(SERVER, 'node_modules', 'typescript', 'bin', 'tsc'), '-p', 'tsconfig.build.json'], { cwd: SERVER, stdio: 'inherit' });
if (tsc.status !== 0) { console.error('Compilazione del server non riuscita'); process.exit(tsc.status || 1); }
// File JavaScript già pronti (non toccati da tsc). I sorgenti dei moduli dell'installazione (src/private) non fanno parte del programma
const PRIVATE = path.join(SERVER, 'src', 'private');
let copied = 0;
function copyJs(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (p === PRIVATE) continue;
    if (e.isDirectory()) copyJs(p);
    else if (/\.(mjs|cjs)$/.test(e.name)) {
      const out = path.join(DIST, 'server', path.relative(SERVER, p));
      fs.mkdirSync(path.dirname(out), { recursive: true });
      fs.copyFileSync(p, out);
      copied++;
    }
  }
}
copyJs(path.join(SERVER, 'src'));
fs.writeFileSync(path.join(DIST, 'build.json'), JSON.stringify({ builtAt: new Date().toISOString() }));
console.log(`Server compilato in ${DIST} (${copied} file .mjs copiati)`);
