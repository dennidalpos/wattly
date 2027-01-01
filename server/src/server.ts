import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import path from 'node:path';
import tls from 'node:tls';
import cookieParser from 'cookie-parser';
import express from 'express';
import { APP_ROOT, DATA_DIR, sqlite } from './db/connection.js';
import { installFileLogging } from './services/system/logging.js';
import { initDatabase, verifyDatabase } from './db/init.js';
import { settled, trialFailed, trialStopped } from './db/restore-exchange.js';
import { StartupStop } from './db/versions.js';
import { authRouter } from './routes/auth.js';
import { clientsRouter } from './routes/clients.js';
import { contractsRouter } from './routes/contracts.js';
import { dashboardRouter } from './routes/dashboard.js';
import { searchRouter } from './routes/search.js';
import { ioRouter } from './routes/io.js';
import { mediaRouter } from './routes/media.js';
import { recordFilesRouter } from './routes/record-files.js';
import { modulisticaRouter } from './routes/modulistica.js';
import { pdfFormsRouter } from './routes/pdf-forms.js';
import { pdaRouter } from './routes/pda.js';
import { supplierCatalogRouter } from './routes/supplier-catalog.js';
import { suppliersRouter } from './routes/suppliers.js';
import { supplyPointsRouter } from './routes/supply-points.js';
import { rolesRouter, usersRouter } from './routes/users.js';
import { utilsRouter } from './routes/utils.js';
import { systemRouter } from './routes/system.js';
import { extractionRouter } from './routes/extraction.js';
import { portalRouter } from './routes/portal.js';
import { settingsRouter } from './routes/settings.js';
import { preferencesRouter } from './routes/preferences.js';
import { auditLog, ensureAuditTable, errorHandler, refuseOtherSites, securityHeaders } from './middleware/security.js';
import { sameData } from './middleware/same-data.js';
import { auditRouter } from './routes/audit.js';
import { realignContractOwners, realignStatementOwners } from './services/clients/portfolio.js';
import { modulesRouter } from './routes/modules.js';
import { clearTempFiles } from './services/modules/module-export.js';
import { normalizeImportedFolders } from './services/files/folder-cleanup.js';
import { confirmStart, orderlyStop } from './plugins/start-guard.js';
import { startPortalScheduler } from './services/portals/portal-scheduler.js';
import { mandatesRouter } from './routes/mandates.js';
import { commissionPlansRouter } from './routes/commission-plans.js';
import { earningsRouter } from './routes/earnings.js';
import { issuesRouter } from './routes/issues.js';
import { jobsRouter } from './routes/jobs.js';
import { mapRouter } from './routes/map.js';
import { firstStepsRouter } from './routes/first-steps.js';
import { remindersRouter } from './routes/reminders.js';
import { startReminderScheduler } from './services/system/reminders.js';
import { startBackupScheduler } from './services/system/backup.js';
import { startAuditCleanup } from './services/system/audit-log.js';
import { startCatalogScheduler } from './services/suppliers/supplier-catalog.js';
import { refuseRestart } from './services/system/restore.js';
import { recordRestore, restoreArrived } from './services/system/restore-outcome.js';
import { INSTANCE, listenToLauncher, tellClosing, tellLauncher } from './services/system/launcher.js';
import { ensureUniversalTemplates, templatesReady } from './services/documents/pdf-templates.js';
import { listenMessage } from './listen-address.js';
import { checkPort, HOST, PORT } from './port.js';

function fatal(err: unknown) {
  // Porta occupata: non c'entrano i moduli. Per gli altri errori decide il prossimo avvio (plugins/start-guard.ts)
  if (['EADDRINUSE', 'EACCES'].includes((err as NodeJS.ErrnoException)?.code ?? '')) orderlyStop();
  // Dati di una copia appena ripristinata: chi tiene acceso il server lo riaccende e tornano quelli di prima (db/restore-exchange.ts)
  if (trialFailed(DATA_DIR, err)) console.error('[Ripristino] I dati della copia non si aprono: al prossimo avvio tornano quelli di prima');
  else if (settled.kind === 'trial') void tellLauncher({ wattly: 'restoring', on: false });
  if (err instanceof StartupStop) {
    console.error(err.message);
    // Per la finestra di avvia_installato.mjs: si esce quando il messaggio è partito
    void tellLauncher({ wattly: 'reason', text: err.message }).then(() => process.exit(1));
    return;
  }
  console.error('Fatal startup error:', err);
  void tellLauncher({ wattly: 'reason', text: '' }).then(() => process.exit(1));
}

let server: http.Server | https.Server | undefined;

// Chiusura ordinata, con Ctrl+C o chiesta da chi tiene acceso il server (scripts/tieni-acceso.mjs, che a Ctrl+C manda anche il suo
// messaggio): si finiscono le richieste e i modelli PDF in corso, poi si chiude il database. Con il codice di uscita per il riavvio
// (services/system/launcher.ts) chi lo tiene acceso lo riaccende.
// Durante l'avvio, anche mentre si carica un modulo, non c'è niente da finire: si chiude subito.
// Le richieste ripetute si ignorano: senza un ascoltatore terminerebbero il processo a metà chiusura (per questo `on` e non `once`).
// Se si chiude la finestra (SIGHUP) Windows termina il processo dopo pochi secondi: si aspetta al massimo 2 secondi.
let closing = false;
let hurry = () => {};
const hurried = new Promise<void>((resolve) => { hurry = resolve; });
async function shutdown(exitCode = 0, inHurry = false) {
  if (closing) return;
  closing = true;
  // Dieci secondi in tutto per le richieste in corso: anche quelle che la finestra di Wattly aspetta prima di lasciar libera la porta
  const requestsEnd = Date.now() + 10_000;
  // In fretta è la fine di Windows: chi risponderebbe è fermo ad aspettare questa uscita
  const told = tellClosing(exitCode !== 0, inHurry ? 1_000 : 9_000);
  console.log(exitCode ? '[Wattly] Chiusura in corso, poi Wattly riparte' : '[Wattly] Chiusura in corso');
  try { orderlyStop(); } catch (e) { console.error('[Moduli]', (e as Error).message); }
  trialStopped(DATA_DIR);
  // Quanto dura ogni passo, scritto nella riga finale: se la chiusura tarda si vede dove (tests/installed_start_e2e.mjs)
  let mark = performance.now();
  const lap = () => { const from = mark; mark = performance.now(); return Math.round(mark - from); };
  let requests = 0;
  let templates = 0;
  if (server) {
    const running = server;
    const wait = (ms: number) => new Promise<void>((resolve) => { setTimeout(resolve, ms); });
    await Promise.race([told, hurried]);
    running.keepAliveTimeout = 1; // finita l'ultima richiesta la connessione si chiude, non resta aperta ad aspettarne altre
    await Promise.race([new Promise<void>((resolve) => { running.close(() => resolve()); }), wait(requestsEnd - Date.now()), hurried]);
    running.closeAllConnections();
    requests = lap();
    await Promise.race([templatesReady(), wait(40_000), hurried]);
    templates = lap();
  }
  sqlite.close();
  console.log(`[Wattly] Chiuso (richieste ${requests} ms, modelli PDF ${templates} ms, database ${lap()} ms)`);
  process.exit(exitCode);
}
const shutdownNow = () => { setTimeout(hurry, 2_000); void shutdown(0, true); };

/** Impronta SHA-256 del certificato di questo server. Node lo dice solo a una connessione: se ne prepara una che non va da nessuna parte. */
function localCertificate(secure: tls.SecureContextOptions): string | undefined {
  const socket = new tls.TLSSocket(new net.Socket(), { isServer: true, secureContext: tls.createSecureContext(secure) });
  try { return (socket.getCertificate() as tls.PeerCertificate | null)?.fingerprint256; } finally { socket.destroy(); }
}

async function bootstrap() {
  installFileLogging();
  for (const s of ['SIGTERM', 'SIGINT', 'SIGBREAK']) process.on(s, () => { void shutdown(); });
  process.on('SIGHUP', shutdownNow);
  listenToLauncher({ close: () => { void shutdown(); }, closeNow: shutdownNow, restart: (code) => { void shutdown(code); }, refuseRestart });
  await checkPort();
  await initDatabase();
  ensureAuditTable();
  verifyDatabase();
  recordRestore();
  await clearTempFiles();
  try { normalizeImportedFolders(); } catch (e) { console.error('[Cartelle] Riordino non riuscito:', (e as Error).message); }

  // Purge expired sessions on startup
  sqlite.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(new Date().toISOString());

  // Pratiche sempre intestate all'assegnatario del cliente
  const realigned = realignContractOwners();
  if (realigned > 0) console.log(`[Portafogli] Riallineate ${realigned} pratiche all'assegnatario del cliente`);
  // Estratti conto rimasti a chi aveva il mandato prima di un passaggio: non li vedeva più nessuno
  const statements = realignStatementOwners();
  if (statements > 0) console.log(`[Portafogli] Riallineati ${statements} estratti conto trimestrali a chi ha il mandato`);

  const app = express();
  // Dietro un proxy/tunnel (es. Cloudflare Tunnel, reverse proxy) impostare TRUST_PROXY
  // (es. "1" = un proxy, "loopback", oppure un elenco di IP) così req.ip è l'IP reale del client
  // e il blocco dei tentativi di accesso non tratta tutti i client come uno solo.
  const trustProxy = (process.env.TRUST_PROXY || '').trim();
  if (trustProxy) {
    app.set('trust proxy', /^\d+$/.test(trustProxy) ? Number(trustProxy) : trustProxy === 'true' ? true : trustProxy);
    console.log(`trust proxy attivo: ${trustProxy}`);
  }
  // Interfaccia e API sono servite dallo stesso indirizzo: nessun CORS (le richieste da altri siti non leggono le risposte)
  app.disable('x-powered-by');
  app.use(securityHeaders);
  app.use('/api', sameData);
  app.use(cookieParser());
  app.use(express.json({ limit: '10mb' }));
  app.use(auditLog);
  app.use('/api', refuseOtherSites); // dopo il registro: anche una richiesta rifiutata resta scritta

  app.get('/api/health', (_req, res) => {
    // `instance`: la pagina riconosce così il server nuovo dopo un riavvio
    res.json({ ok: true, time: new Date().toISOString(), instance: INSTANCE });
  });

  app.use('/api/auth', authRouter);
  app.use('/api/users', usersRouter);
  app.use('/api/roles', rolesRouter);
  app.use('/api/dashboard', dashboardRouter);
  app.use('/api/search', searchRouter);
  app.use('/api/clients', clientsRouter);
  app.use('/api/supply-points', supplyPointsRouter);
  app.use('/api/contracts', contractsRouter);
  app.use('/api/media', mediaRouter);
  app.use('/api/record-files', recordFilesRouter);
  app.use('/api/suppliers', suppliersRouter);
  app.use('/api/supplier-catalog', supplierCatalogRouter);
  app.use('/api/pdf-forms', pdfFormsRouter);
  app.use('/api/pda', pdaRouter);
  app.use('/api/io', ioRouter);
  app.use('/api/utils', utilsRouter);
  app.use('/api/modulistica', modulisticaRouter);
  app.use('/api/extraction', extractionRouter);
  app.use('/api/portal', portalRouter);
  app.use('/api/settings', settingsRouter);
  app.use('/api/modules', modulesRouter);
  app.use('/api/system', systemRouter);
  app.use('/api/preferences', preferencesRouter);
  app.use('/api/mandates', mandatesRouter);
  app.use('/api/commission-plans', commissionPlansRouter);
  app.use('/api/earnings', earningsRouter);
  app.use('/api/reminders', remindersRouter);
  app.use('/api/issues', issuesRouter);
  app.use('/api/map', mapRouter);
  app.use('/api/jobs', jobsRouter);
  app.use('/api/first-steps', firstStepsRouter);
  app.use('/api/audit', auditRouter);
  app.use('/api', (_req, res) => { res.status(404).json({ error: 'Risorsa API inesistente' }); });

  // Serve built React frontend in production/LAN mode
  const webDist = path.join(APP_ROOT, 'web', 'dist');
  if (fs.existsSync(webDist)) {
    app.use(express.static(webDist));
    app.get(/^(?!\/api\/).*/, (_req, res) => {
      res.sendFile('index.html', { root: webDist });
    });
  }

  app.use(errorHandler);

  // HTTPS facoltativo: certificato PFX in data/https/certificato.pfx (vedi crea_certificato_https.ps1)
  // oppure HTTPS_PFX / HTTPS_PASSPHRASE. Senza certificato il server resta in HTTP (rete dell'ufficio).
  const pfxPath = process.env.HTTPS_PFX || path.join(DATA_DIR, 'https', 'certificato.pfx');
  const passFile = path.join(DATA_DIR, 'https', 'password.txt');
  const passphrase = process.env.HTTPS_PASSPHRASE ?? (fs.existsSync(passFile) ? fs.readFileSync(passFile, 'utf8').trim() : undefined);
  const useHttps = fs.existsSync(pfxPath);
  const secure = useHttps ? { pfx: fs.readFileSync(pfxPath), passphrase } : null;
  server = secure ? https.createServer(secure, app) : http.createServer(app);
  // La finestra della versione installata accetta solo questo certificato (desktop/finestra.mjs): di solito Windows non lo conosce
  const certificate = secure ? localCertificate(secure) : undefined;
  // Dopo 5 secondi (il valore di Node) il server chiude una connessione ferma: se la richiesta successiva parte in quel momento, si perde
  server.keepAliveTimeout = 65_000;
  // Senza questo l'errore finirebbe tra quelli non gestiti (logging.ts), e il processo uscirebbe come se fosse andato tutto bene
  server.once('error', fatal);
  server.listen(PORT, HOST, () => {
    server!.off('error', fatal);
    console.log(listenMessage(HOST, PORT, useHttps));
    const at = server!.address();
    void tellLauncher({ wattly: 'listening', certificate, address: typeof at === 'object' ? at?.address : undefined });
    restoreArrived();
    confirmStart();
    startPortalScheduler();
    startBackupScheduler();
    startReminderScheduler();
    startAuditCleanup();
    startCatalogScheduler();
    ensureUniversalTemplates();
  });
}

bootstrap().catch(fatal);
