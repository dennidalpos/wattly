import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import path from 'node:path';
import cookieParser from 'cookie-parser';
import express from 'express';
import { APP_ROOT, DATA_DIR, TEMPLATES_DIR, sqlite } from './db/connection.js';
import { installFileLogging } from './services/logging.js';
import { initDatabase, verifyDatabase } from './db/init.js';
import { authRouter } from './routes/auth.js';
import { clientsRouter } from './routes/clients.js';
import { contractsRouter } from './routes/contracts.js';
import { dashboardRouter } from './routes/dashboard.js';
import { ioRouter } from './routes/io.js';
import { mediaRouter } from './routes/media.js';
import { modulisticaRouter } from './routes/modulistica.js';
import { pdfFormsRouter } from './routes/pdf-forms.js';
import { pdaRouter } from './routes/pda.js';
import { suppliersRouter } from './routes/suppliers.js';
import { supplyPointsRouter } from './routes/supply-points.js';
import { rolesRouter, usersRouter } from './routes/users.js';
import { utilsRouter } from './routes/utils.js';
import { extractionRouter } from './routes/extraction.js';
import { portalRouter } from './routes/portal.js';
import { settingsRouter } from './routes/settings.js';
import { preferencesRouter } from './routes/preferences.js';
import { auditLog, ensureAuditTable, errorHandler, securityHeaders } from './middleware/security.js';
import { responseLanguage } from './middleware/language.js';
import { auditRouter } from './routes/audit.js';
import { realignContractOwners } from './services/portfolio.js';
import { plugin } from './plugins/index.js';
// @ts-expect-error ESM mjs module
import { buildUniversalTemplates } from './pdf/build-moduli-v3.mjs';
import { mandatesRouter } from './routes/mandates.js';
import { commissionPlansRouter } from './routes/commission-plans.js';
import { startBackupScheduler } from './services/backup.js';

const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || '0.0.0.0';

async function bootstrap() {
  installFileLogging();
  await initDatabase();
  ensureAuditTable();
  verifyDatabase();

  // Purge expired sessions on startup
  sqlite.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(new Date().toISOString());

  // Pratiche sempre intestate all'assegnatario del cliente
  const realigned = realignContractOwners();
  if (realigned > 0) console.log(`[Portafogli] Riallineate ${realigned} pratiche all'assegnatario del cliente`);

  // Ensure v3.0 PDF templates exist on disk
  const privTpl = path.join(TEMPLATES_DIR, 'modulo-privati-luce-gas-v3.pdf');
  const busTpl = path.join(TEMPLATES_DIR, 'modulo-business-luce-gas-v3.pdf');
  if (!fs.existsSync(privTpl) || !fs.existsSync(busTpl)) {
    try {
      buildUniversalTemplates({}, TEMPLATES_DIR);
    } catch (err) {
      console.warn('Avviso rigenerazione template PDF:', (err as Error).message);
    }
  }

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
  app.use(responseLanguage);
  app.use(cookieParser());
  app.use(express.json({ limit: '10mb' }));
  app.use(auditLog);

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, time: new Date().toISOString() });
  });

  app.use('/api/auth', authRouter);
  app.use('/api/users', usersRouter);
  app.use('/api/roles', rolesRouter);
  app.use('/api/dashboard', dashboardRouter);
  app.use('/api/clients', clientsRouter);
  app.use('/api/supply-points', supplyPointsRouter);
  app.use('/api/contracts', contractsRouter);
  app.use('/api/media', mediaRouter);
  app.use('/api/suppliers', suppliersRouter);
  app.use('/api/pdf-forms', pdfFormsRouter);
  app.use('/api/pda', pdaRouter);
  app.use('/api/io', ioRouter);
  app.use('/api/utils', utilsRouter);
  app.use('/api/modulistica', modulisticaRouter);
  app.use('/api/extraction', extractionRouter);
  app.use('/api/portal', portalRouter);
  app.use('/api/settings', settingsRouter);
  app.use('/api/preferences', preferencesRouter);
  app.use('/api/mandates', mandatesRouter);
  app.use('/api/commission-plans', commissionPlansRouter);
  app.use('/api/audit', auditRouter);
  app.use('/api', (_req, res) => { res.status(404).json({ error: 'Risorsa API inesistente' }); });

  // Serve built React frontend in production/LAN mode
  const webDist = path.join(APP_ROOT, 'web', 'dist');
  if (fs.existsSync(webDist)) {
    app.use(express.static(webDist));
    app.get(/^(?!\/api\/).*/, (_req, res) => {
      res.sendFile(path.join(webDist, 'index.html'));
    });
  }

  app.use(errorHandler);

  // HTTPS facoltativo: certificato PFX in data/https/certificato.pfx (vedi crea_certificato_https.ps1)
  // oppure HTTPS_PFX / HTTPS_PASSPHRASE. Senza certificato il server resta in HTTP (rete dell'ufficio).
  const pfxPath = process.env.HTTPS_PFX || path.join(DATA_DIR, 'https', 'certificato.pfx');
  const passFile = path.join(DATA_DIR, 'https', 'password.txt');
  const passphrase = process.env.HTTPS_PASSPHRASE ?? (fs.existsSync(passFile) ? fs.readFileSync(passFile, 'utf8').trim() : undefined);
  const useHttps = fs.existsSync(pfxPath);
  const server = useHttps ? https.createServer({ pfx: fs.readFileSync(pfxPath), passphrase }, app) : http.createServer(app);
  server.listen(PORT, HOST, () => {
    console.log(`[Wattly] In ascolto su ${useHttps ? 'https' : 'http'}://${HOST}:${PORT}`);
    plugin.portal?.startScheduler();
    startBackupScheduler();
  });}

bootstrap().catch((err) => {
  console.error('Fatal startup error:', err);
  process.exit(1);
});
