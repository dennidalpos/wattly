/**
 * Protezioni HTTP comuni (audit 19/12/2026): intestazioni di sicurezza, tipo dei file serviti, gestione errori,
 * registro delle attività. Nessuna dipendenza esterna.
 */
import path from 'node:path';
import type { NextFunction, Request, Response } from 'express';
import { inTransaction, sqlite } from '../db/connection.js';
import { pruneAudit } from '../services/system/audit-log.js';
import { HttpError } from './auth.js';

/** Intestazioni per tutte le risposte. La CSP vale per l'interfaccia (script solo dal server stesso). */
export function securityHeaders(req: Request, res: Response, next: NextFunction) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Referrer-Policy', 'same-origin');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=()');
  res.setHeader(
    'Content-Security-Policy',
    [
      "default-src 'self'",
      "script-src 'self'",
      "style-src 'self' 'unsafe-inline'",
      // Unico sito esterno ammesso: le immagini della mappa (Impostazioni → Azienda la spegne)
      "img-src 'self' data: blob: https://tile.openstreetmap.org",
      "font-src 'self' data:",
      "connect-src 'self' blob:",
      "frame-src 'self' blob:",
      "object-src 'none'",
      "base-uri 'self'",
      "form-action 'self'",
      "frame-ancestors 'self'"
    ].join('; ')
  );
  if (req.secure) res.setHeader('Strict-Transport-Security', 'max-age=15552000');
  next();
}

/**
 * Rifiuta le modifiche chieste da una pagina di un altro programma o sito, che nel browser di chi è collegato userebbero il suo accesso: per
 * i cookie un'altra porta dello stesso PC è lo stesso sito. Origine e sito di partenza li scrive il browser, e una pagina non li può cambiare;
 * senza HTTPS manda solo l'origine. Uno script non manda nessuno dei due e passa. X-Forwarded-Host è il nome chiesto a un proxy davanti a Wattly.
 */
export function refuseOtherSites(req: Request, _res: Response, next: NextFunction): void {
  if (req.method === 'GET' || req.method === 'HEAD') { next(); return; }
  const { origin, host } = req.headers;
  const site = req.get('sec-fetch-site');
  const names = [host, ...(req.get('x-forwarded-host') ?? '').split(',')].map((n) => n?.trim().toLowerCase());
  const same = site ? site === 'same-origin' : !origin || (URL.canParse(origin) && names.includes(new URL(origin).host));
  if (!same) throw new HttpError(403, 'Richiesta arrivata da un\'altra pagina o da un altro programma: apri Wattly e riprova da lì');
  next();
}

/**
 * Tipo con cui servire un file caricato: deciso dall'estensione (lista chiusa), mai da quanto dichiarato dal browser.
 * `inline` solo per PDF e immagini; tutto il resto si scarica.
 */
const SAFE_TYPES: Record<string, { type: string; inline: boolean }> = {
  '.pdf': { type: 'application/pdf', inline: true },
  '.jpg': { type: 'image/jpeg', inline: true },
  '.jpeg': { type: 'image/jpeg', inline: true },
  '.png': { type: 'image/png', inline: true },
  '.webp': { type: 'image/webp', inline: true },
  '.bmp': { type: 'image/bmp', inline: true },
  '.heic': { type: 'image/heic', inline: false },
  '.doc': { type: 'application/msword', inline: false },
  '.docx': { type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', inline: false },
  '.xls': { type: 'application/vnd.ms-excel', inline: false },
  '.xlsx': { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', inline: false }
};

export function safeFileType(fileName: string): { type: string; inline: boolean } {
  return SAFE_TYPES[path.extname(fileName || '').toLowerCase()] || { type: 'application/octet-stream', inline: false };
}

/** Content-Disposition con nome file sicuro (RFC 6266/5987). */
export function contentDisposition(kind: 'inline' | 'attachment', fileName: string): string {
  const ascii = String(fileName || 'file').replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_');
  return `${kind}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(fileName || 'file')}`;
}

/** Errori: i messaggi delle eccezioni applicative arrivano all'utente, i dettagli tecnici restano nel registro del server. */
export function errorHandler(err: unknown, req: Request, res: Response, _next: NextFunction) {
  const { status, body } = describeError(err, `${req.method} ${req.originalUrl}`);
  res.status(status).json(body);
}

/** Stato e corpo della risposta per un errore; `where` va nel registro del server insieme agli errori inattesi. */
export function describeError(err: unknown, where: string): { status: number; body: Record<string, unknown> } {
  const say = (code: number, error: string) => ({ status: code, body: { error } });
  if (err instanceof HttpError) return { status: err.status, body: { ...err.details, error: err.message } };
  const e = err as { status?: number; statusCode?: number; type?: string; code?: string; message?: string };
  const status = e?.status || e?.statusCode;
  if (e?.type === 'entity.parse.failed') return say(400, 'Dati inviati non validi');
  if (e?.type === 'entity.too.large' || e?.code === 'LIMIT_FILE_SIZE') return say(413, 'File o dati troppo grandi');
  if (e?.code && String(e.code).startsWith('LIMIT_')) return say(400, 'Caricamento non valido');
  // Il messaggio di sistema contiene il percorso del file sul server
  if (e?.code === 'ENOENT' && status === 404) return say(404, 'File non trovato');
  if (status && status >= 400 && status < 500) return say(status, e.message || 'Richiesta non valida');
  console.error(`[API ERROR] ${where}`, err);
  return say(500, 'Errore interno del server: riprovare; se si ripete, avvisare l\'amministratore');
}

// ---------------- Registro attività ----------------

export function ensureAuditTable() {
  sqlite.exec(`CREATE TABLE IF NOT EXISTS audit_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    at TEXT NOT NULL,
    user_id INTEGER,
    user_name TEXT,
    method TEXT NOT NULL,
    path TEXT NOT NULL,
    status INTEGER NOT NULL,
    ip TEXT
  );
  CREATE INDEX IF NOT EXISTS idx_audit_at ON audit_log(at);`);
  const old = pruneAudit();
  if (old) console.log(`[Registro attività] Cancellati ${old} eventi più vecchi della durata scelta`);
}

// La ricerca di una posizione sulla mappa e il riepilogo di un modulo da importare non modificano dati dell'agenzia: tante righe coprirebbero le altre
const SKIP_AUDIT = [/^\/api\/preferences/, /^\/api\/health/, /^\/api\/map\/(locate|suggest)$/, /^\/api\/modules\/import\/preview$/, /^\/api\/jobs\//];

function insertAudit(req: Request, name: string | null, url: string, status: number): void {
  sqlite
    .prepare('INSERT INTO audit_log (at, user_id, user_name, method, path, status, ip) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(new Date().toISOString(), req.user?.id ?? null, name, req.method, url.slice(0, 300), status, req.ip || null);
}
function writeAudit(req: Request, name: string | null, url: string, status: number): void {
  try {
    insertAudit(req, name, url, status);
  } catch (e) {
    console.error('[Registro attività] scrittura non riuscita:', (e as Error).message);
  }
}

/**
 * Per un'operazione di cui interessa anche che cosa si è scelto: la rotta la registra da sé, con la scelta dopo il «?» (la legge AuditLogPage), e
 * auditLog non la ripete. Prima di mandare un file: uno scaricamento interrotto non finisce, ma una parte dei dati è già uscita.
 */
export function auditNow(req: Request, res: Response, choice: string): void {
  writeAudit(req, req.user?.fullName ?? null, `${req.baseUrl}${req.path}?${choice}`, 200);
  res.locals.audited = true;
  res.locals.auditedChoice = true;
}

/** Esito di un lavoro che continua dopo la risposta, se la rotta non l'ha già registrato con la sua scelta. */
export function auditJob(req: Request, res: Response, status: number): void {
  if (!res.locals.auditedChoice) writeAudit(req, req.user?.fullName ?? null, `${req.baseUrl}${req.path}`, status);
}

/** Come auditNow per chi cancella dal registro stesso: la modifica e la sua riga si salvano insieme, oppure nessuna delle due. */
export function auditWith<T>(req: Request, res: Response, change: () => { choice: string; result: T }): T {
  const result = inTransaction(() => {
    const done = change();
    insertAudit(req, req.user?.fullName ?? null, `${req.baseUrl}${req.path}?${done.choice}`, 200);
    return done.result;
  });
  res.locals.audited = true;
  return result;
}

/** Registra ogni operazione che modifica dati (POST/PUT/PATCH/DELETE) con utente ed esito; mai il contenuto inviato. */
export function auditLog(req: Request, res: Response, next: NextFunction) {
  if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') return next();
  // Il percorso che Express usa per scegliere la rotta, senza il sito di una richiesta con l'indirizzo completo.
  // Express non distingue le maiuscole né la barra finale: il confronto fa lo stesso, altrimenti /API/... salverebbe senza traccia
  const url = req.path;
  const route = url.toLowerCase().replace(/\/+$/, '');
  if (!route.startsWith('/api/') || SKIP_AUDIT.some((r) => r.test(route))) return next();
  res.on('finish', () => {
    if (res.locals.audited) return;
    let name = req.user?.fullName ?? null;
    // Login: l'utente non è ancora in req.user; si registra il nome usato (mai la password)
    if (!req.user && route === '/api/auth/login') name = String((req.body as { login?: string })?.login || '').slice(0, 80) || null;
    if (route === '/api/auth/setup' && res.statusCode === 200) name = 'admin';
    writeAudit(req, name, url, res.statusCode);
  });
  next();
}
