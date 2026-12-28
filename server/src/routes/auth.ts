import { Router, type Request, type Response } from 'express';
import { and, eq, lte, ne, or } from 'drizzle-orm';
import { z } from 'zod';
import { db, sqlite } from '../db/connection.js';
import { sessions, users } from '../db/schema.js';
import { completeSetup, hashPassword, INITIAL_PASSWORD, setupPending, verifyPassword } from '../db/init.js';
import { createSession, deleteSession, requireAuth, SESSION_COOKIE_NAME, tokenHash } from '../middleware/auth.js';
import { isThisPc } from '../middleware/this-pc.js';
import { getOrgLogo, getSettings } from '../services/system/settings.js';
import { permissionsOfRole } from '../services/system/permissions.js';

export const authRouter = Router();

const loginSchema = z.object({
  login: z.string().trim().min(1),
  password: z.string().min(1)
});

// Protezione da tentativi ripetuti: dopo MAX_FAILURES errori in FAILURE_WINDOW_MS blocco per LOCK_MS (per IP + utente)
const MAX_FAILURES = 5;
const FAILURE_WINDOW_MS = 15 * 60 * 1000;
const LOCK_MS = 15 * 60 * 1000;
const failures = new Map<string, { count: number; first: number; lockedUntil: number }>();
const DUMMY_HASH = hashPassword('dummy-password-for-timing');

function lockedForSeconds(key: string): number {
  const f = failures.get(key);
  if (!f) return 0;
  const now = Date.now();
  if (f.lockedUntil > now) return (f.lockedUntil - now) / 1000;
  if (now - f.first > FAILURE_WINDOW_MS) failures.delete(key);
  return 0;
}

function registerFailure(key: string): void {
  const now = Date.now();
  const f = failures.get(key);
  if (!f || now - f.first > FAILURE_WINDOW_MS) {
    failures.set(key, { count: 1, first: now, lockedUntil: 0 });
  } else {
    f.count += 1;
    if (f.count >= MAX_FAILURES) f.lockedUntil = now + LOCK_MS;
  }
  if (failures.size > 5000) {
    for (const [k, v] of failures) if (now - v.first > FAILURE_WINDOW_MS && v.lockedUntil < now) failures.delete(k);
  }
}

/** Regola della password scelta da chi entra, al primo avvio e quando la cambia. */
const chosenPassword = z.string().min(8);

/** Apre la sessione e risponde con i dati dell'utente. */
async function signIn(req: Request, res: Response, u: typeof users.$inferSelect): Promise<void> {
  // Pulizia sessioni scadute dell'utente a ogni accesso
  await db.delete(sessions).where(and(eq(sessions.userId, u.id), lte(sessions.expiresAt, new Date().toISOString())));
  const token = await createSession(u.id, req.headers['user-agent']);
  // Cookie di sessione del browser (nessuna scadenza persistente)
  res.cookie(SESSION_COOKIE_NAME, token, { httpOnly: true, sameSite: 'lax', path: '/', secure: req.secure });
  res.json({
    user: {
      id: u.id,
      email: u.email,
      username: u.username,
      mustChangePassword: Boolean(u.mustChangePassword),
      fullName: u.fullName,
      role: u.role,
      roleId: u.roleId ?? null,
      roleName: (sqlite.prepare('SELECT name FROM roles WHERE id = ?').get(u.roleId ?? 0) as { name: string } | undefined)?.name ?? null,
      permissions: permissionsOfRole(u.roleId),
      vatNumber: u.vatNumber,
      phone: u.phone
    }
  });
}

// Dati pubblici per la schermata di accesso (nome organizzazione, versione del logo se c'è).
// `setup`: manca ancora la prima password dell'amministratore; `allowed` se chi chiede la può scegliere
authRouter.get('/public-info', (req, res) => {
  const s = getSettings();
  res.json({ orgName: s.orgName, orgSubtitle: s.orgSubtitle, logoVersion: getOrgLogo()?.version ?? null, mapsEnabled: s.mapsEnabled, setup: setupPending() ? { allowed: isThisPc(req) } : null });
});

/**
 * Logo dell'organizzazione, pubblico come il nome (serve alla pagina di accesso).
 * Un SVG aperto da solo non può eseguire script: CSP sandbox e nessuna risorsa esterna.
 */
authRouter.get('/org-logo', (_req, res) => {
  const logo = getOrgLogo();
  if (!logo) { res.status(404).json({ error: 'Nessun logo impostato' }); return; }
  res.setHeader('Content-Type', logo.type);
  res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; img-src data:; sandbox");
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'private, max-age=86400');
  res.send(logo.data);
});

/**
 * Accesso al gestionale con le credenziali LOCALI dell'utente (username o email).
 * Il collegamento ai portali dei mandanti è un passo separato (Mandati e portali → I miei accessi).
 */
authRouter.post('/login', async (req, res, next) => {
  try {
    const { login: loginName, email, password } = req.body ?? {};
    const parsed = loginSchema.safeParse({ login: loginName ?? email, password });
    if (!parsed.success) {
      res.status(400).json({ error: 'Inserisci utente e password' });
      return;
    }
    const login = parsed.data.login.toLowerCase();
    const throttleKey = `${req.ip}|${login.slice(0, 200)}`;
    const wait = lockedForSeconds(throttleKey);
    if (wait > 0) {
      res.status(429).json({ error: `Troppi tentativi falliti: riprova tra ${Math.ceil(wait / 60)} minuti` });
      return;
    }
    const rows = await db
      .select()
      .from(users)
      .where(or(eq(users.username, login), eq(users.email, login)))
      .limit(1);
    const u = rows[0];
    // Verifica sempre una password (anche fittizia) per non rivelare quali utenti esistono dai tempi di risposta
    const ok = verifyPassword(parsed.data.password, u?.passwordHash || DUMMY_HASH);
    if (!u || !ok) {
      registerFailure(throttleKey);
      res.status(401).json({ error: 'Utente o password non corretti' });
      return;
    }
    failures.delete(throttleKey);
    if (!u.active) {
      res.status(403).json({ error: 'Utente disabilitato: contatta l\'amministratore' });
      return;
    }

    await signIn(req, res, u);
  } catch (err) {
    next(err);
  }
});

/**
 * Prima password dell'amministratore, su un'installazione nuova: solo dal PC dove gira Wattly e una volta sola. Dopo, l'indirizzo
 * non esiste più. Nessun limite di tentativi: non c'è nulla da indovinare, e chi non è su questo PC è rifiutato subito.
 */
authRouter.post('/setup', async (req, res, next) => {
  try {
    if (!setupPending()) { next(); return; }
    if (!isThisPc(req)) {
      res.status(403).json({ error: 'La prima password si sceglie sul PC dove è in funzione Wattly' });
      return;
    }
    // Un modulo di un altro sito può mandare solo altri tipi di dati
    if (!req.is('application/json')) { res.status(400).json({ error: 'Dati inviati non validi' }); return; }
    const { password, confirm } = req.body ?? {};
    const parsed = chosenPassword.safeParse(password);
    if (!parsed.success) {
      res.status(400).json({ error: 'La nuova password deve avere almeno 8 caratteri', field: 'password' });
      return;
    }
    if (confirm !== password) {
      res.status(400).json({ error: 'Le due password nuove non coincidono', field: 'confirm' });
      return;
    }
    const id = completeSetup(parsed.data);
    if (id === null) { next(); return; }
    failures.clear(); // tentativi fatti quando nessuna password poteva entrare: non devono bloccare chi l'ha appena scelta
    const [u] = await db.select().from(users).where(eq(users.id, id)).limit(1);
    await signIn(req, res, u);
  } catch (err) {
    next(err);
  }
});

authRouter.post('/logout', async (req, res, next) => {
  try {
    const token = req.cookies?.[SESSION_COOKIE_NAME];
    if (token) await deleteSession(token);
    res.clearCookie(SESSION_COOKIE_NAME, { path: '/' });
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

authRouter.get('/me', requireAuth, (req, res) => {
  res.json({ user: req.user });
});

authRouter.post('/change-password', requireAuth, async (req, res, next) => {
  try {
    const schema = z.object({
      currentPassword: z.string().min(1),
      newPassword: chosenPassword
    });
    if (req.body?.newPassword === INITIAL_PASSWORD) {
      res.status(400).json({ error: 'La nuova password non può essere quella iniziale', field: 'newPassword' });
      return;
    }
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'La nuova password deve avere almeno 8 caratteri', field: 'newPassword' });
      return;
    }
    if (parsed.data.currentPassword === parsed.data.newPassword) {
      res.status(400).json({ error: 'La nuova password deve essere diversa da quella attuale', field: 'newPassword' });
      return;
    }
    const rows = await db.select().from(users).where(eq(users.id, req.user!.id)).limit(1);
    if (rows.length === 0 || !verifyPassword(parsed.data.currentPassword, rows[0].passwordHash)) {
      res.status(400).json({ error: 'Password attuale errata', field: 'currentPassword' });
      return;
    }
    await db
      .update(users)
      .set({ passwordHash: hashPassword(parsed.data.newPassword), mustChangePassword: false })
      .where(eq(users.id, req.user!.id));
    // Chiude le altre sessioni aperte con la vecchia password (resta valida solo quella corrente)
    const current = req.cookies?.[SESSION_COOKIE_NAME] || '';
    await db.delete(sessions).where(and(eq(sessions.userId, req.user!.id), ne(sessions.token, tokenHash(current))));
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});
