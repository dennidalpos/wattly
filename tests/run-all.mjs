// Verifica completa del gestionale: lint, controllo dei tipi (server e interfaccia), test unitari, tutte le prove end-to-end.
// Nessuna prova usa il database reale: ognuna avvia il server su una cartella dati temporanea e una porta dedicata.
// Uso (dalla cartella del progetto):  npm run verifica   (oppure npm run test:e2e)
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pdaOut = fs.mkdtempSync(path.join(os.tmpdir(), 'pda_e2e_'));
const tsc = (dir) => [path.join(APP, dir === 'desktop' ? 'server' : dir, 'node_modules', 'typescript', 'bin', 'tsc'), '--noEmit', '-p', path.join(APP, dir)];
const steps = [
  { name: 'Lint', args: [path.join(APP, 'node_modules', 'oxlint', 'bin', 'oxlint'), '--type-aware', '--max-warnings=0'], expectCode: 0 },
  { name: 'Contenuto del repository', args: ['scripts/controllo-repo.mjs'], expect: 'REPOSITORY: TUTTO OK' },
  { name: 'Tipi server', args: tsc('server'), expectCode: 0 },
  { name: 'Tipi interfaccia', args: tsc('web'), expectCode: 0 },
  { name: 'Tipi finestra di Windows', args: tsc('desktop'), expectCode: 0 },
  { name: 'Test unitari', cwd: path.join(APP, 'server'), args: ['--import', 'tsx', '--test', 'test/*.test.ts'], expectCode: 0 },
  // I 4 passi con browser/Electron/multi-server partono subito (porte distinte) e ne gira al massimo uno per volta (heavy) per evitare contesa CPU su runner CI
  { name: 'Interfaccia nel browser (1/2)', heavy: true, args: ['tests/ui_e2e.mjs'], env: { UI_SHARD: '1/2', UI_PORTA: '3430' }, expect: 'INTERFACCIA E2E: TUTTO OK' },
  { name: 'Interfaccia nel browser (2/2)', heavy: true, args: ['tests/ui_e2e.mjs'], env: { UI_SHARD: '2/2', UI_PORTA: '3490' }, expect: 'INTERFACCIA E2E: TUTTO OK' },
  { name: 'Ripristino chiesto dalla pagina: server e interruzioni', heavy: true, args: ['tests/restore_server_e2e.mjs'], expect: 'RIPRISTINO DAL SERVER E2E: TUTTO OK' },
  // Senza Electron si salta: chi lavora sui sorgenti non lo scarica (WATTLY_ELECTRON, vedi il file)
  { name: 'Finestra di Windows', heavy: true, args: ['tests/desktop_e2e.mjs'], expect: 'FINESTRA E2E: TUTTO OK' },
  { name: 'Moduli: accesi, spenti, rotti e aggiornati', args: ['tests/modules_e2e.mjs'], expect: 'MODULI E2E: TUTTO OK' },
  { name: 'Riavvio chiesto dalle Impostazioni', args: ['tests/restart_e2e.mjs'], expect: 'RIAVVIO E2E: TUTTO OK' },
  { name: 'Prima password: solo da questo PC, una volta sola', args: ['tests/first_setup_e2e.mjs'], expect: 'PRIMA PASSWORD E2E: TUTTO OK' },
  { name: 'Login locale, mandati e isolamento', args: ['tests/auth_mandates_e2e.mjs'], expect: 'AUTH E2E: TUTTO OK' },
  { name: 'Scheda raccolta dati (PDF andata e ritorno)', args: ['tests/pdf_forms_e2e.mjs'], expect: 'MODULO PDF E2E: TUTTO OK' },
  { name: 'Nuovo cliente da bolletta', args: ['tests/new_client_from_bill_e2e.mjs'], expect: 'NUOVO DA BOLLETTA E2E: TUTTO OK' },
  { name: 'Sicurezza e backup', args: ['tests/security_e2e.mjs'], expect: 'SICUREZZA E2E: TUTTO OK' },
  { name: 'Avvisi email delle scadenze', args: ['tests/reminders_e2e.mjs'], expect: 'AVVISI E2E: TUTTO OK' },
  // Senza l'OCR di Windows si salta
  { name: 'Leggi testo da un\'immagine', args: ['tests/image_text_e2e.mjs'], expect: 'TESTO DA IMMAGINE E2E: TUTTO OK' },
  { name: 'Import da Excel/CSV e fornitori doppi', args: ['tests/import_e2e.mjs'], expect: 'IMPORT E2E: TUTTO OK' },
  { name: 'Stati delle pratiche da file', args: ['tests/status_import_e2e.mjs'], expect: 'STATI DA FILE E2E: TUTTO OK' },
  { name: 'Controlli in inserimento (CF, P.IVA, POD/PDR)', args: ['tests/identity_e2e.mjs'], expect: 'IDENTITA E2E: TUTTO OK' },
  { name: 'Lavori lunghi sul server', args: ['tests/jobs_e2e.mjs'], expect: 'LAVORI E2E: TUTTO OK' },
  { name: 'Blocco per inattività con la password', args: ['tests/lock_e2e.mjs'], expect: 'BLOCCO E2E: TUTTO OK' },
  { name: 'Schermate di accesso', args: ['tests/login_scenes_e2e.mjs'], expect: 'SCHERMATE E2E: TUTTO OK' },
  { name: 'Validazioni e classificazione dei documenti', args: ['tests/validation_docs_e2e.mjs'], expect: 'VALIDAZIONE E DOCUMENTI E2E: TUTTO OK' },
  { name: 'Clienti e pratiche dopo le modifiche', args: ['tests/clients_contracts_e2e.mjs'], expect: 'CLIENTI E PRATICHE E2E: TUTTO OK' },
  { name: 'Eliminazioni, documenti dei mandati, fornitori e controlli', args: ['tests/records_e2e.mjs'], expect: 'ARCHIVI E2E: TUTTO OK' },
  { name: 'Piani provvigionali dei mandati senza portale', args: ['tests/commission_plans_e2e.mjs'], expect: 'PIANI PROVVIGIONALI E2E: TUTTO OK' },
  { name: 'Registro compensi ed estratti conto trimestrali', args: ['tests/earnings_e2e.mjs'], expect: 'COMPENSI E2E: TUTTO OK' },
  { name: 'Utenti, ruoli e permessi, codici agente', args: ['tests/users_roles_e2e.mjs'], expect: 'RUOLI E2E: TUTTO OK' },
  { name: 'Profilo fiscale agente e metodo di lavoro', args: ['tests/agent_profile_e2e.mjs'], expect: 'PROFILO AGENTE E2E: TUTTO OK' },
  { name: 'Regole operative e avvisi del profilo agente', args: ['tests/agent_rules_e2e.mjs'], expect: 'REGOLE AGENTE E2E: TUTTO OK' },
  { name: 'Dati mostrati a chi vede tutti gli agenti', args: ['tests/agent_view_e2e.mjs'], expect: 'VISTA PER AGENTE E2E: TUTTO OK' },
  { name: 'Primi passi salvati sul server', args: ['tests/first_steps_e2e.mjs'], expect: 'PRIMI PASSI E2E: TUTTO OK' },
  { name: 'Avvio dai sorgenti', args: ['tests/source_start_e2e.mjs'], expect: 'AVVIO SORGENTI E2E: TUTTO OK' },
  { name: 'Avvio e chiusura della versione installata', args: ['tests/installed_start_e2e.mjs'], expect: 'AVVIO INSTALLATO E2E: TUTTO OK' },
  { name: 'Versione in ZIP: collegamenti e avvii', args: ['tests/zip_links_e2e.mjs'], expect: 'COLLEGAMENTI ZIP E2E: TUTTO OK' },
  { name: 'Riavvio visto dalla pagina', args: ['tests/restart_page_e2e.mjs'], expect: 'PAGINA RIAVVIO E2E: TUTTO OK' },
  { name: 'Ripristino da una copia', args: ['tests/restore_e2e.mjs'], expect: 'RIPRISTINO E2E: TUTTO OK' },
  { name: 'Ripristino chiesto dalla pagina: interfaccia', args: ['tests/restore_page_e2e.mjs'], expect: 'PAGINA RIPRISTINO E2E: TUTTO OK' },
  { name: 'Profilo di un utente: esportazione e ripristino', args: ['tests/profile_e2e.mjs'], expect: 'PROFILO E2E: TUTTO OK' },
  { name: 'Moduli: esportazione in un file', args: ['tests/module_file_e2e.mjs'], expect: 'FILE DEL MODULO E2E: TUTTO OK' },
  { name: 'Moduli: importazione da un file', args: ['tests/module_import_e2e.mjs'], expect: 'IMPORTAZIONE DEL MODULO E2E: TUTTO OK' },
  { name: 'Moduli: eliminazione con i dati', args: ['tests/module_remove_e2e.mjs'], expect: 'ELIMINAZIONE DEL MODULO E2E: TUTTO OK' },
  { name: 'Modulo del portale tolto: nessuna pagina lo nomina', args: ['tests/no_portal_e2e.mjs'], expect: 'SENZA PORTALE E2E: TUTTO OK' },
  { name: 'Documenti e PDA superati: solo nello Storico', args: ['tests/superseded_documents_e2e.mjs'], expect: 'DOCUMENTI SUPERATI E2E: TUTTO OK' },
  { name: 'Anteprima dei documenti, accesso, velo e console', args: ['tests/viewer_look_e2e.mjs'], expect: 'ANTEPRIMA E ASPETTO E2E: TUTTO OK' },
  { name: 'Screenshot, annotazioni e bozza email di supporto', args: ['tests/support_capture_e2e.mjs'], expect: 'SUPPORTO SCREENSHOT E2E: TUTTO OK' }
];

// Ogni prova parte da dati nuovi, quindi senza moduli; quelle private di questa installazione, se ci sono, accendono i propri.
const privateSteps = path.join(APP, 'tests', 'private', 'steps.mjs');
if (fs.existsSync(privateSteps)) steps.push(...(await import(pathToFileURL(privateSteps).href)).default(pdaOut));

// Ogni prova ha porta e cartella dati proprie (anche i modelli PDF, D15): si possono eseguire insieme.
// VERIFICA_PARALLELE=1 le esegue una alla volta (utile per leggere un errore o su PC lenti).
const PARALLEL = Math.max(1, Number(process.env.VERIFICA_PARALLELE) || Math.min(4, Math.max(1, Math.floor(os.cpus().length / 2))));
const STEP_TIMEOUT = 15 * 60 * 1000;

/** Chiude il passo e i processi avviati da lui (il server di prova), altrimenti resterebbero aperti dopo il tempo limite. */
function killTree(child) {
  if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
  else child.kill('SIGKILL');
}

function runStep(s) {
  return new Promise((resolve) => {
    const t0 = Date.now();
    const child = spawn(process.execPath, s.args, { cwd: s.cwd || APP, env: { ...process.env, ...s.env }, stdio: ['ignore', 'pipe', 'pipe'] });
    const chunks = [];
    child.stdout.on('data', (d) => chunks.push(d));
    child.stderr.on('data', (d) => chunks.push(d));
    const timer = setTimeout(() => { chunks.push(Buffer.from('\nTempo massimo superato')); killTree(child); }, STEP_TIMEOUT);
    let ended = false;
    const end = (code) => {
      if (ended) return;
      ended = true;
      clearTimeout(timer);
      const out = Buffer.concat(chunks).toString('utf8');
      const pass = s.expect ? out.includes(s.expect) && code === 0 : code === s.expectCode;
      // Una prova saltata non è fallita, ma non ha controllato niente: non si scrive «OK»
      const why = / \(saltato: .*\)/.exec(out)?.[0] ?? '';
      if (pass && why) skipped.push(s.name);
      console.log(`${pass ? why ? 'SALTATA' : 'OK ' : 'ERR'} ${s.name} (${Math.round((Date.now() - t0) / 1000)}s)${why}`);
      if (!pass) {
        // Le prove di un passo girano insieme: l'errore può stare molto prima delle ultime righe. Di ogni ERR precedente
        // si stampano anche le righe di dettaglio, fino al controllo successivo
        const lines = out.split('\n');
        let inError = false;
        console.log(lines.filter((l, i) => {
          if (/^(OK |ERR)/.test(l)) inError = l.startsWith('ERR');
          return inError || i >= lines.length - 30;
        }).join('\n'));
      }
      resolve(pass);
    };
    child.on('error', (e) => { chunks.push(Buffer.from(String(e))); end(-1); });
    child.on('close', end);
  });
}

// I modelli PDF dell'installazione non devono cambiare durante le prove (D15)
const realTemplates = path.join(APP, 'data', 'templates');
const templatesState = () => (fs.existsSync(realTemplates)
  ? fs.readdirSync(realTemplates).sort().map((f) => `${f}:${fs.statSync(path.join(realTemplates, f)).mtimeMs}`).join('|')
  : '');
const templatesBefore = templatesState();

// Le prove eliminano le loro cartelle temporanee (demo e schermate possono essere aperte nel frattempo)
const tempDirs = () => fs.readdirSync(os.tmpdir()).filter((f) => /^(\.?wattly_(?!demo_|schermate_)|identity_e2e_|moduli-v3-)/.test(f));
const tempBefore = new Set(tempDirs());

const start = Date.now();
let failed = 0;
const skipped = [];
const queue = [...steps];
let heavyBusy = false;
const pick = () => {
  const i = queue.findIndex((s) => !s.heavy || !heavyBusy);
  if (i < 0) return null;
  const [s] = queue.splice(i, 1);
  if (s.heavy) heavyBusy = true;
  return s;
};
await Promise.all(Array.from({ length: PARALLEL }, async () => {
  for (let s = pick(); s; s = pick()) {
    const ok = await runStep(s);
    if (!ok) failed++;
    if (s.heavy) heavyBusy = false;
  }
}));
const templatesOk = templatesState() === templatesBefore;
if (!templatesOk) failed++;
console.log(`${templatesOk ? 'OK ' : 'ERR'} Modelli PDF dell'installazione non toccati`);
// Edge può tenere aperto un file del suo profilo ancora per qualche secondo: quelle cartelle si riprovano, le altre sono di una prova che non pulisce
for (const f of tempDirs().filter((d) => d.startsWith('wattly_browser_') && !tempBefore.has(d))) {
  for (const end = Date.now() + 15000; ; await new Promise((r) => { setTimeout(r, 500); })) {
    try { fs.rmSync(path.join(os.tmpdir(), f), { recursive: true, force: true }); break; } catch { if (Date.now() > end) break; }
  }
}
const leftDirs = tempDirs().filter((f) => !tempBefore.has(f));
if (leftDirs.length) failed++;
console.log(`${leftDirs.length ? 'ERR' : 'OK '} Cartelle temporanee eliminate${leftDirs.length ? `: restano ${leftDirs.join(', ')}` : ''}`);
fs.rmSync(pdaOut, { recursive: true, force: true });
if (skipped.length) console.log(`Prove saltate: ${skipped.length} (${skipped.join(', ')})`);
console.log(`Durata: ${Math.round((Date.now() - start) / 1000)}s (${PARALLEL} prove insieme)`);
console.log(failed ? `VERIFICA: ${failed} PASSI CON ERRORI` : 'VERIFICA: TUTTO OK');
process.exitCode = failed ? 1 : 0;
