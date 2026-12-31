// Strumenti comuni ai test end-to-end: server su cartella dati temporanea, chiamate API con sessione, dati di prova.
// Nessun test usa il database reale.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';

export const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const requireServer = createRequire(path.join(APP, 'server', 'package.json'));

/** Le pagine di Wattly, per le prove che le aprono tutte: `server/test/site-map.test.ts` controlla che siano quelle dell'elenco del programma. */
export const PAGES = [
  '/', '/clienti', '/clienti/nuovo-da-documento', '/clienti/importa', '/clienti/mappa', '/clienti/da-sistemare',
  '/pratiche', '/pratiche/scadenze', '/pratiche/verifica', '/pratiche/moduli', '/pratiche/aggiorna-da-file',
  '/provvigioni', '/provvigioni/compensi', '/provvigioni/piani',
  '/offerte',
  '/fornitori', '/fornitori/agenzie', '/fornitori/mandati', '/portali/pratiche', '/portali/accessi',
  '/impostazioni/profilo', '/impostazioni/azienda', '/impostazioni/utenti', '/impostazioni/dati', '/impostazioni/moduli', '/impostazioni/informazioni'
];
/** Parti di una pagina che si aprono dal loro indirizzo: si aprono anche queste. */
export const PARTS = [
  '/pratiche/moduli?modulo=scheda', '/offerte?vista=storico',
  ...Object.entries({
    profilo: ['account', 'preferenze'], azienda: ['organizzazione', 'modelli', 'avvisi'], utenti: ['elenco', 'ruoli', 'passaggio'],
    dati: ['copie', 'registro'], informazioni: ['crediti', 'riferimenti']
  }).flatMap(([page, panels]) => panels.map((name) => `/impostazioni/${page}#${name}`))
];

/** Tutto ciò che la pagina scrive, anche nei menu chiusi, nei suggerimenti e nei campi: le frasi con la parola «portale». Il Portale Offerte è un sito pubblico, non quello di un'agenzia: il suo nome non conta. */
export const PORTAL_WORDS = `(() => {
  const found = new Set();
  const keep = (text) => { for (const m of String(text || '').replace(/\\s+/g, ' ').replace(/portale ?offerte/gi, '').matchAll(/.{0,50}portal[ei].{0,30}/gi)) found.add(m[0].trim()); };
  const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  while (walk.nextNode()) if (!walk.currentNode.parentElement.closest('script, style')) keep(walk.currentNode.textContent);
  for (const e of document.querySelectorAll('*')) for (const a of ['title', 'aria-label', 'placeholder', 'alt']) keep(e.getAttribute(a));
  for (const e of document.querySelectorAll('input, textarea')) keep(e.value);
  keep(document.title);
  return [...found];
})()`;

/** Oggi sull'orologio del PC, o `n` giorni più in là: AAAA-MM-GG, come il gestionale (shared/src/local-day.ts). */
export function localDay(n = 0) {
  const now = new Date();
  const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + n);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** Cartella dati temporanea; `withTemplates` copia i modelli PDA dell'installazione (file del programma, non dati dei clienti). */
export function tempDataDir(prefix, { withTemplates = false } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  if (withTemplates) {
    const src = path.join(APP, 'data', 'templates');
    if (fs.existsSync(src)) fs.cpSync(src, path.join(dir, 'templates'), { recursive: true });
  }
  return dir;
}

/** Cartella temporanea del server di prova: se viene chiuso mentre prepara i modelli PDF, i suoi file si tolgono con i dati. */
export function serverTempEnv(dataDir) {
  const tmp = `${dataDir}_tmp`;
  fs.mkdirSync(tmp, { recursive: true });
  return { TEMP: tmp, TMP: tmp, TMPDIR: tmp };
}

/** Copia una cartella. Non fs.cpSync: su GitHub (Windows, Node 22) con un accento nel percorso la copia non c'era, o il processo si chiudeva, senza nessun errore. */
export function copyDir(from, to) {
  fs.mkdirSync(to, { recursive: true });
  for (const f of fs.readdirSync(from, { withFileTypes: true })) {
    if (f.isDirectory()) copyDir(path.join(from, f.name), path.join(to, f.name)); else fs.copyFileSync(path.join(from, f.name), path.join(to, f.name));
  }
}
/** Mette in un programma finto lo script di ripristino con i file del server che usa, compilati come nella versione installata o sorgenti. Restituisce lo script. */
export function copyRestoreScript(program, { installed = false } = {}) {
  const from = path.join('server', 'src');
  const to = installed ? path.join('server', 'dist', 'server', 'src') : from;
  const script = path.join('scripts', 'windows', 'ripristina_backup.ps1');
  for (const [a, b] of [[script, script], ...[['services', 'system', 'restore-worker.mjs'], ['db', 'triggers.mjs']].map((f) => [path.join(from, ...f), path.join(to, ...f)])]) {
    fs.mkdirSync(path.dirname(path.join(program, b)), { recursive: true });
    fs.copyFileSync(path.join(APP, a), path.join(program, b));
  }
  return path.join(program, script);
}
/** Elimina le cartelle di prova con la copia di sicurezza e i file temporanei accanto; a server appena chiuso i file possono essere ancora in uso, quindi riprova. */
export async function removeData(...dirs) {
  for (const d of dirs.flatMap((x) => [x, `${x}_backup`, `${x}_tmp`])) {
    try { await fs.promises.rm(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); } catch (e) { console.error('Cartella di prova non eliminata:', d, e.message); }
  }
}

export function startServer(dataDir, port, env = {}) {
  const proc = spawn(process.execPath, [path.join(APP, 'server', 'node_modules', 'tsx', 'dist', 'cli.mjs'), 'server/src/index.ts'], {
    cwd: APP,
    env: { ...process.env, PORT: String(port), HOST: '127.0.0.1', APP_DATA_DIR: dataDir, ...serverTempEnv(dataDir), ...env },
    stdio: 'ignore'
  });
  const base = `http://127.0.0.1:${port}`;
  return {
    proc,
    base,
    async ready() {
      for (let i = 0; i < 120; i++) { try { if ((await fetch(base + '/api/health')).ok) return; } catch { /* attesa */ } await new Promise((r) => setTimeout(r, 500)); }
      throw new Error('server non avviato');
    },
    stop() {
      if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(proc.pid), '/T', '/F'], { stdio: 'ignore' });
      else proc.kill();
    }
  };
}

/**
 * Server che si può chiudere in ordine, come con Ctrl+C: `stop` aspetta che sia uscito, `kill` lo termina di colpo. Il segnale si simula dentro
 * il processo: su Windows un altro programma non può mandarlo. `compiled` = server/dist invece dei sorgenti.
 */
export function startOrderly(dataDir, port, env = {}, { compiled = false } = {}) {
  const signals = "data:text/javascript,process.on('message',(s)=>{if(!process.emit(s))process.exit(0)});process.channel?.unref()";
  const server = path.join(APP, 'server');
  const entry = compiled ? [path.join(server, 'dist', 'server', 'src', 'index.js')] : ['--import', 'tsx', path.join(server, 'src', 'index.ts')];
  const proc = spawn(process.execPath, ['--import', signals, ...entry], {
    cwd: compiled ? dataDir : server, env: { ...process.env, PORT: String(port), HOST: '127.0.0.1', APP_DATA_DIR: dataDir, ...serverTempEnv(dataDir), ...env }, stdio: ['ignore', 'ignore', 'ignore', 'ipc']
  });
  const exited = new Promise((resolve) => { proc.once('exit', (code) => { resolve(code); }); });
  const base = `http://127.0.0.1:${port}`;
  return {
    proc, base, exited,
    async ready() {
      for (let i = 0; i < 300; i++) {
        if (proc.exitCode !== null) throw new Error(`server uscito con ${proc.exitCode}`);
        try { if ((await fetch(base + '/api/health')).ok) return; } catch { /* attesa */ }
        await new Promise((r) => { setTimeout(r, 200); });
      }
      throw new Error('server non avviato');
    },
    async stop() { if (proc.exitCode === null && proc.signalCode === null) { proc.send('SIGTERM', () => {}); await exited; } },
    async kill() { proc.kill('SIGKILL'); await exited; }
  };
}

/** Tutto il registro del server, dal file più vecchio. */
export const readLogs = (dataDir) => fs.readdirSync(path.join(dataDir, 'logs')).sort().map((f) => fs.readFileSync(path.join(dataDir, 'logs', f), 'utf8')).join('');

/** Quanto è durato ogni passo della chiusura del server, dalle sue righe del registro (server/src/server.ts). null se mancano: non si è chiuso in ordine. */
export function closingTimes(lines) {
  const begin = /^(\S+) .*\[Wattly\] Chiusura in corso/m.exec(lines);
  const end = /^(\S+) .*\[Wattly\] Chiuso \(richieste (\d+) ms, modelli PDF (\d+) ms, database (\d+) ms\)/m.exec(lines);
  if (!begin || !end) return null;
  const [requests, templates, database] = end.slice(2).map(Number);
  const [from, to] = [Date.parse(begin[1]), Date.parse(end[1])];
  const other = to - from - requests - templates - database;
  return { from, to, requests, templates, database, other, steps: `richieste ${requests}, modelli PDF ${templates}, database ${database}, altro ${other}` };
}

/** Byte del WAL di un database acceso: quanto resta da scrivere quando si chiude. */
export const walSize = (dataDir) => { try { return fs.statSync(path.join(dataDir, 'wattly.db-wal')).size; } catch { return 0; } };

/**
 * Millisecondi che serve a questo disco per chiudere un database con un WAL di `bytes`, in `dir`: lo stesso lavoro del server che si chiude, senza
 * il server. Il più lento di tre, perché un disco lento lo è a tratti. Si misura subito dopo una chiusura lenta: ciò che il server ci ha messo in
 * più è suo.
 */
export function diskClosing(dir, bytes) {
  const times = [1, 2, 3].map((n) => {
    const file = path.join(dir, `confronto_${n}.db`);
    const db = new DatabaseSync(file);
    db.exec('PRAGMA journal_mode = WAL; PRAGMA wal_autocheckpoint = 0; CREATE TABLE prova (dati BLOB)');
    const add = db.prepare('INSERT INTO prova VALUES (randomblob(3000))');
    do add.run(); while (fs.statSync(`${file}-wal`).size < bytes);
    const from = performance.now();
    db.close();
    const ms = Math.round(performance.now() - from);
    fs.rmSync(file, { force: true });
    return ms;
  });
  return Math.max(...times);
}

/** Sessione API: conserva il cookie, restituisce { status, headers, body }. */
export function session(base, userAgent = 'E2E/1.0') {
  let cookie = '';
  let lastDone = Date.now();
  const s = {
    get cookie() { return cookie; },
    async call(method, url, body, headers = {}) {
      const isForm = body instanceof FormData;
      const doFetch = () => fetch(base + url, {
        method,
        headers: { 'User-Agent': userAgent, ...headers, ...(isForm || body === undefined ? {} : { 'Content-Type': 'application/json' }), ...(cookie ? { Cookie: cookie } : {}) },
        body: isForm ? body : body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body)
      });
      // Una GET può incontrare un socket keep-alive chiuso dopo una pausa lunga (es. backup/hash su runner lento): un solo retry
      const r = await doFetch().catch((e) => {
        if (method === 'GET' && ['ECONNRESET', 'UND_ERR_SOCKET'].includes(e?.cause?.code)) return doFetch();
        throw e;
      }).catch((e) => {
        // «fetch failed» da solo non dice quale chiamata, né se la connessione era ferma da troppo
        throw new Error(`${method} ${url}: ${e.cause?.code || e.message}, ${Date.now() - lastDone} ms dopo la risposta precedente`, { cause: e });
      });
      const sc = r.headers.getSetCookie?.().find((c) => c.startsWith('wattly_session='));
      if (sc) cookie = sc.split(';')[0];
      const ct = r.headers.get('content-type') || '';
      const out = { status: r.status, headers: r.headers };
      if (ct.includes('json')) out.body = await r.json();
      else if (ct.includes('text')) out.body = await r.text();
      else out.body = Buffer.from(await r.arrayBuffer());
      lastDone = Date.now();
      return out;
    },
    async login(login, password, newPassword) {
      cookie = '';
      const r = await s.call('POST', '/api/auth/login', { login, password });
      if (r.status !== 200) throw new Error(`login ${login}: ${r.status}`);
      if (newPassword) await s.call('POST', '/api/auth/change-password', { currentPassword: password, newPassword });
      return r;
    }
  };
  return s;
}

/** Primo accesso amministratore su base nuova: sceglie la password, che solo da questo PC si può, ed entra con quella. */
export async function adminSession(base, ua) {
  const s = session(base, ua);
  const password = 'AdminProva2027';
  const r = await s.call('POST', '/api/auth/setup', { password, confirm: password });
  if (r.status !== 200) throw new Error(`prima password: ${r.status}`);
  await s.call('POST', '/api/auth/logout');
  await s.login('admin', password);
  return s;
}

/**
 * Portale scritto nel database di prova: di suo lo registra un modulo all'avvio, e le prove pubbliche di solito non ne hanno.
 * Con `adapter: 'solo-link'` è uno dei vecchi portali di solo collegamento, che dalle pagine non si vedono più.
 */
export function addDataPortal(dataDir, { name, baseUrl = 'https://portale.example.com', config = {}, active = 1, adapter = 'filament-report' }) {
  const db = new DatabaseSync(path.join(dataDir, 'wattly.db'));
  db.exec('PRAGMA busy_timeout = 5000;');
  const now = new Date().toISOString();
  const { lastInsertRowid } = db.prepare("INSERT INTO portals (slug, name, base_url, adapter, config_json, active, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
    .run(name.toLowerCase().replace(/[^a-z0-9]+/g, '-'), name, baseUrl, adapter, JSON.stringify(config), active, now, now);
  db.close();
  return Number(lastInsertRowid);
}

/** Ambiente del server per una prova con un modulo: anche se fuori è scritto di lasciarli tutti spenti. */
export const MODULES_ON = { WATTLY_NO_PRIVATE: '' };

/**
 * Dati nuovi con un modulo finto già acceso, che legge i portali di tipo `filament-report`, e il suo primo portale: senza un modulo in
 * funzione i portali non si vedono. Va chiamata prima di avviare il server, con MODULES_ON. Restituisce l'id del portale.
 */
export function addPortalModule(dataDir, portal) {
  const folder = path.join(dataDir, 'moduli', 'lettore');
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(path.join(folder, 'modulo.json'), JSON.stringify({ id: 'lettore', name: 'Lettore di prova', version: '1.0.0', wattly: '1.0.0' }));
  fs.writeFileSync(path.join(folder, 'index.js'), "export default { portal: { adapter: 'filament-report', testLogin: async () => ({ ok: true, code: 'OK' }), startSync: () => undefined, getJob: () => undefined } };");
  // Database creato e modulo acceso con il codice del programma, senza avviare il server una volta in più
  const code = "const { initDatabase } = await import('./src/db/init.ts'); await initDatabase(); (await import('./src/plugins/loader.ts')).setModuleEnabled('lettore', true);";
  // Il nome in fondo serve a init.ts, che guarda come è stato avviato
  const r = spawnSync(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', code, 'prova'], {
    cwd: path.join(APP, 'server'), env: { ...process.env, ...MODULES_ON, APP_DATA_DIR: dataDir, ...serverTempEnv(dataDir) }, encoding: 'utf8'
  });
  if (r.status !== 0) throw new Error(`modulo di prova non acceso: ${r.stderr}`);
  return addDataPortal(dataDir, portal);
}

/** Id di un ruolo di sistema (admin, backoffice, agent). */
export async function roleId(admin, slug) {
  return (await admin.call('GET', '/api/roles')).body.roles.find((r) => r.slug === slug).id;
}

/** Testo della bolletta di prova (nessun dato reale). */
function fakeBillLines({ name = 'MARIO ROSSI', cf = 'RSSMRA80A01F205X', pod = 'IT001E12345678', pdr = '00881234567890', via = 'VIA ROMA 10', cap = '46100', comune = 'MANTOVA', prov = 'MN', issued } = {}) {
  return [
    'FATTURA - BOLLETTA DI ENERGIA ELETTRICA E GAS',
    'Fornitore: Alfa Energia S.p.A.',
    ...(issued ? [`Data di emissione: ${issued}`] : []),
    `Intestatario: ${name}`,
    `Codice fiscale: ${cf}`,
    `Indirizzo di fornitura: ${via} - ${cap} ${comune} (${prov})`,
    `Codice POD: ${pod}`,
    'Tipologia prezzo: Monoraria',
    'Potenza impegnata: 3 kW',
    'Tensione: 220 V - monofase',
    'Consumo annuo: 2.400 kWh',
    `Codice PDR: ${pdr}`,
    'Consumo annuo gas: 1.100 Smc',
    "Tipologia d'uso: Uso cottura cibi e/o produzione di acqua calda sanitaria e riscaldamento",
    'Offerta: Prova Fissa 12 mesi',
    'Periodo di fatturazione: 01/10/2026 - 30/11/2026',
    'Totale da pagare: 123,45 euro   Scadenza: 15/12/2026'
  ];
}

/** Bolletta PDF di prova con testo leggibile. */
export async function fakeBillPdf(data) {
  const { PDFDocument, StandardFonts } = requireServer('pdf-lib');
  const doc = await PDFDocument.create();
  const page = doc.addPage([595, 842]);
  const font = await doc.embedFont(StandardFonts.Helvetica);
  fakeBillLines(data).forEach((l, i) => page.drawText(l, { x: 40, y: 800 - i * 22, size: 11, font }));
  return Buffer.from(await doc.save());
}

/** La stessa bolletta come foto: PNG diritta, JPEG girata di un quarto, PDF scansionato (solo immagine). */
export async function fakeBillImages(data) {
  const { createCanvas } = requireServer('@napi-rs/canvas');
  const { PDFDocument } = requireServer('pdf-lib');
  const page = createCanvas(1240, 1754);
  const g = page.getContext('2d');
  g.fillStyle = '#f4f2ee';
  g.fillRect(0, 0, 1240, 1754);
  g.fillStyle = '#222222';
  g.font = '24px Arial, Helvetica, sans-serif';
  fakeBillLines(data).forEach((l, i) => g.fillText(l, 80, 120 + i * 50));
  const turned = createCanvas(1754, 1240);
  const t = turned.getContext('2d');
  t.translate(1754, 0);
  t.rotate(Math.PI / 2);
  t.drawImage(page, 0, 0);
  const png = page.toBuffer('image/png');
  const doc = await PDFDocument.create();
  doc.addPage([595, 842]).drawImage(await doc.embedPng(png), { x: 0, y: 0, width: 595, height: 842 });
  return { png, turnedJpeg: turned.toBuffer('image/jpeg'), scanPdf: Buffer.from(await doc.save()) };
}

export function checker() {
  let ok = true;
  const check = (cond, label, extra = '') => { console.log(cond ? 'OK  ' : 'ERR ', label, extra); if (!cond) ok = false; };
  return { check, get ok() { return ok; }, fail() { ok = false; } };
}
