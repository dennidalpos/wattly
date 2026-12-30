import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { and, eq, gt } from 'drizzle-orm';
import { db, sqlite } from '../db/connection.js';
import { clients, roles, sessions, users } from '../db/schema.js';
import { permissionsOfRole, type Permission } from '../services/system/permissions.js';

export interface AuthUser {
  id: number;
  email: string | null;
  username: string | null;
  mustChangePassword: boolean;
  fullName: string;
  /** Profilo base allineato al ruolo: usare i permessi (`can`) per i controlli */
  role: 'admin' | 'backoffice' | 'agent';
  roleId: number | null;
  roleName: string | null;
  permissions: Permission[];
  vatNumber: string | null;
  phone: string | null;
}

declare global {
  namespace Express {
    interface Request {
      user?: AuthUser;
      /** Sessione bloccata per inattività: arriva solo alle rotte di `OPEN_WHEN_LOCKED` */
      sessionLocked?: boolean;
    }
  }
}

export const SESSION_COOKIE_NAME = 'wattly_session';
const SESSION_TTL_MS = 1000 * 60 * 60 * 8; // 8 hours max lifetime
const SESSION_IDLE_TTL_MS = 1000 * 60 * 60 * 2; // 2 hours inactivity timeout

function hashUserAgent(userAgent?: string | null): string {
  return crypto
    .createHash('sha256')
    .update(String(userAgent || 'unknown').trim())
    .digest('hex')
    .slice(0, 32);
}

/** Nel database sta solo l'impronta del token: con una copia dei dati non si entra al posto di chi è collegato. */
export function tokenHash(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

export async function createSession(userId: number, userAgent?: string | null): Promise<string> {
  const token = crypto.randomBytes(32).toString('hex');
  const now = new Date();
  const expires = new Date(now.getTime() + SESSION_TTL_MS);
  await db.insert(sessions).values({
    token: tokenHash(token),
    userId,
    uaHash: hashUserAgent(userAgent),
    lastSeenAt: now.toISOString(),
    createdAt: now.toISOString(),
    expiresAt: expires.toISOString()
  });
  return token;
}

/** Con la sessione bloccata si può solo sapere di chi è e sbloccarla; l'uscita non passa da `requireAuth`. */
const OPEN_WHEN_LOCKED = new Set(['/me', '/lock', '/unlock']);
export async function setSessionLocked(token: string, locked: boolean): Promise<void> {
  await db.update(sessions).set({ lockedAt: locked ? new Date().toISOString() : null }).where(eq(sessions.token, tokenHash(token)));
}

export async function deleteSession(token: string): Promise<void> {
  if (!token) return;
  await db.delete(sessions).where(eq(sessions.token, tokenHash(token)));
}

export const tokenOf = (req: Request): string => String(req.cookies?.[SESSION_COOKIE_NAME] || req.headers.authorization?.replace(/^Bearer\s+/i, '') || '');

export async function requireAuth(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const token = tokenOf(req);
    if (!token) {
      res.status(401).json({ error: 'Non autenticato' });
      return;
    }
    const stored = tokenHash(token);
    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();
    const rows = await db
      .select({
        id: users.id,
        email: users.email,
        username: users.username,
        mustChangePassword: users.mustChangePassword,
        fullName: users.fullName,
        role: users.role,
        vatNumber: users.vatNumber,
        phone: users.phone,
        active: users.active,
        roleId: users.roleId,
        roleName: roles.name,
        uaHash: sessions.uaHash,
        lastSeenAt: sessions.lastSeenAt,
        lockedAt: sessions.lockedAt
      })
      .from(sessions)
      .innerJoin(users, eq(sessions.userId, users.id))
      .leftJoin(roles, eq(roles.id, users.roleId))
      .where(and(eq(sessions.token, stored), gt(sessions.expiresAt, nowIso)))
      .limit(1);

    if (rows.length === 0 || !rows[0].active) {
      res.status(401).json({ error: 'Sessione scaduta o utente disabilitato' });
      return;
    }

    const row = rows[0];
    const reqUaHash = hashUserAgent(req.headers['user-agent']);
    if (row.uaHash && row.uaHash !== reqUaHash) {
      await deleteSession(token);
      res.status(401).json({ error: 'Sessione non valida per questo browser' });
      return;
    }

    if (row.lastSeenAt) {
      const lastMs = Date.parse(row.lastSeenAt);
      if (!isNaN(lastMs) && nowMs - lastMs > SESSION_IDLE_TTL_MS) {
        await deleteSession(token);
        res.status(401).json({ error: 'Sessione scaduta per inattività' });
        return;
      }
      if (!isNaN(lastMs) && nowMs - lastMs > 60_000) {
        await db.update(sessions).set({ lastSeenAt: nowIso }).where(eq(sessions.token, stored));
      }
    } else {
      await db.update(sessions).set({ lastSeenAt: nowIso }).where(eq(sessions.token, stored));
    }

    req.user = {
      id: row.id,
      email: row.email,
      username: row.username,
      mustChangePassword: Boolean(row.mustChangePassword),
      fullName: row.fullName,
      role: row.role as AuthUser['role'],
      roleId: row.roleId ?? null,
      roleName: row.roleName ?? null,
      permissions: permissionsOfRole(row.roleId),
      vatNumber: row.vatNumber,
      phone: row.phone
    };
    req.sessionLocked = Boolean(row.lockedAt);
    if (req.sessionLocked && !(req.baseUrl === '/api/auth' && OPEN_WHEN_LOCKED.has(req.path))) {
      res.status(423).json({ error: 'Vista bloccata per inattività: scrivi la password per continuare', code: 'SESSION_LOCKED' });
      return;
    }
    if (req.user.mustChangePassword && req.baseUrl !== '/api/auth') {
      res.status(403).json({ error: 'Cambio password obbligatorio prima di continuare', code: 'PASSWORD_CHANGE_REQUIRED' });
      return;
    }
    next();
  } catch (err) {
    next(err);
  }
}

/** Vero se il ruolo dell'utente concede il permesso. */
export function can(user: AuthUser | undefined | null, permission: Permission): boolean {
  return Boolean(user?.permissions?.includes(permission));
}

/** Lascia passare chi ha almeno uno dei permessi indicati. */
export function requirePermission(...permissions: Permission[]) {
  return (req: Request, res: Response, next: NextFunction) => {
    if (!req.user) {
      res.status(401).json({ error: 'Non autenticato' });
      return;
    }
    if (!permissions.some((p) => can(req.user, p))) {
      res.status(403).json({ error: 'Il tuo ruolo non ha il permesso per questa operazione' });
      return;
    }
    next();
  };
}

/** Clienti e pratiche di tutti gli agenti (permesso clients.all). */
export function canAccessAll(user: AuthUser): boolean {
  return can(user, 'clients.all');
}

/** Errore applicativo con codice HTTP: gestito dall'error handler centrale. */
export class HttpError extends Error {
  status: number;
  /** Dati aggiuntivi per l'interfaccia (es. la scheda già esistente), restituiti insieme al messaggio */
  details?: Record<string, unknown>;
  constructor(status: number, message: string, details?: Record<string, unknown>) {
    super(message);
    this.status = status;
    this.details = details;
  }
}

/**
 * Determina a chi intestare un cliente/pratica.
 * - Agente: sempre a sé stesso (qualsiasi valore richiesto viene ignorato).
 * - Admin/backoffice: all'utente richiesto, purché esista e sia attivo; altrimenti a sé stesso.
 */
export function resolveAssignee(user: AuthUser, requested: unknown): number {
  if (!canAccessAll(user)) return user.id;
  if (requested === undefined || requested === null || requested === '') return user.id;
  return activeAssignee(requested);
}

/** Destinatario di clienti scelto da chi può riassegnarli: deve esistere ed essere attivo. */
export function activeAssignee(requested: unknown): number {
  const id = Number(requested);
  if (!Number.isInteger(id) || id <= 0) throw new HttpError(400, 'Utente assegnatario non valido');
  const row = sqlite.prepare('SELECT active FROM users WHERE id = ?').get(id) as { active: number } | undefined;
  if (!row) throw new HttpError(400, 'Utente assegnatario inesistente');
  if (!row.active) throw new HttpError(400, 'Non puoi assegnare clienti a un utente disattivato');
  return id;
}

/** Verifica che l'utenza indicata appartenga al cliente (evita collegamenti tra portafogli diversi). */
export function assertSupplyPointOfClient(supplyPointId: unknown, clientId: number): number | null {
  if (supplyPointId === undefined || supplyPointId === null || supplyPointId === '') return null;
  const id = Number(supplyPointId);
  const row = sqlite.prepare('SELECT client_id FROM supply_points WHERE id = ?').get(id) as { client_id: number } | undefined;
  if (!row || Number(row.client_id) !== clientId) throw new HttpError(400, 'Fornitura non appartenente a questo cliente');
  return id;
}

/** Verifica che la pratica indicata appartenga al cliente. */
export function assertContractOfClient(contractId: unknown, clientId: number): number | null {
  if (contractId === undefined || contractId === null || contractId === '') return null;
  const id = Number(contractId);
  const row = sqlite.prepare('SELECT client_id FROM contracts WHERE id = ?').get(id) as { client_id: number } | undefined;
  if (!row || Number(row.client_id) !== clientId) throw new HttpError(400, 'Pratica non appartenente a questo cliente');
  return id;
}

export async function assertClientAccess(clientId: number, user: AuthUser): Promise<typeof clients.$inferSelect | null> {
  const rows = await db.select().from(clients).where(eq(clients.id, clientId)).limit(1);
  if (rows.length === 0) return null;
  const c = rows[0];
  if (!canAccessAll(user) && c.assignedAgentId !== user.id) {
    return null;
  }
  return c;
}
