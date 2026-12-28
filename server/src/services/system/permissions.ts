/**
 * Ruoli e permessi (RBAC, Fase 32).
 *
 * - Il catalogo dei permessi è qui nel codice: ogni controllo nel server usa `can(user, permesso)` o
 *   `requirePermission(...)`, mai il nome del ruolo.
 * - I ruoli stanno nel database (`roles` + `role_permissions`): l'amministratore li crea e sceglie i permessi.
 * - Tre ruoli di sistema, non eliminabili: Amministratore (sempre tutti i permessi, anche quelli aggiunti in futuro),
 *   Backoffice e Agente (permessi modificabili).
 * - `users.role` resta come profilo base allineato al ruolo ('admin' | 'backoffice' | 'agent'), per compatibilità.
 */
import { sqlite } from '../../db/connection.js';

export const PERMISSIONS = [
  { key: 'clients.all', group: 'Clienti', label: 'Vedere e gestire i clienti e le pratiche di tutti gli agenti' },
  { key: 'clients.assign', group: 'Clienti', label: 'Riassegnare clienti e trasferire portafogli tra agenti' },
  { key: 'mandates.manage', group: 'Mandati', label: 'Gestire agenzie e mandati di tutti gli agenti, collegare i portali alle agenzie' },
  { key: 'modulistica.manage', group: 'Documenti', label: 'Caricare ed eliminare CTE e modulistica' },
  { key: 'suppliers.manage', group: 'Impostazioni', label: 'Modificare e unire i fornitori e le loro regole' },
  { key: 'settings.manage', group: 'Impostazioni', label: "Impostazioni dell'organizzazione, modelli PDF e portali" },
  { key: 'users.manage', group: 'Impostazioni', label: 'Gestire gli utenti con permessi pari o inferiori ai propri' },
  { key: 'backup.manage', group: 'Sicurezza', label: 'Copie di sicurezza e download del database' },
  { key: 'audit.view', group: 'Sicurezza', label: 'Consultare il registro attività' }
] as const;

export type Permission = (typeof PERMISSIONS)[number]['key'];
export const ALL_PERMISSIONS: Permission[] = PERMISSIONS.map((p) => p.key);

export const SYSTEM_ROLES: Array<{ slug: 'admin' | 'backoffice' | 'agent'; name: string; description: string; permissions: Permission[] }> = [
  { slug: 'admin', name: 'Amministratore', description: 'Tutti i permessi, compresa la gestione di utenti e ruoli.', permissions: ALL_PERMISSIONS },
  {
    slug: 'backoffice',
    name: 'Backoffice',
    description: 'Vede e gestisce i clienti di tutti gli agenti.',
    permissions: ['clients.all', 'clients.assign', 'mandates.manage', 'modulistica.manage']
  },
  { slug: 'agent', name: 'Agente', description: 'Vede e gestisce solo i propri clienti, mandati e collegamenti al portale.', permissions: [] }
];

export function isPermission(v: unknown): v is Permission {
  return typeof v === 'string' && (ALL_PERMISSIONS as string[]).includes(v);
}

/** Crea tabelle e ruoli di sistema (idempotente: usata dalla migrazione 8 e dalle prove). */
export function ensureRoles(): void {
  sqlite.exec(`CREATE TABLE IF NOT EXISTS roles (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    slug TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    description TEXT,
    is_system INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS role_permissions (
    role_id INTEGER NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
    permission TEXT NOT NULL,
    PRIMARY KEY (role_id, permission)
  );`);
  const now = new Date().toISOString();
  for (const r of SYSTEM_ROLES) {
    const found = sqlite.prepare('SELECT id FROM roles WHERE slug = ?').get(r.slug) as { id: number } | undefined;
    if (found) continue;
    const id = Number(
      sqlite.prepare('INSERT INTO roles (slug, name, description, is_system, created_at, updated_at) VALUES (?, ?, ?, 1, ?, ?)').run(r.slug, r.name, r.description, now, now).lastInsertRowid
    );
    const ins = sqlite.prepare('INSERT OR IGNORE INTO role_permissions (role_id, permission) VALUES (?, ?)');
    for (const p of r.permissions) ins.run(id, p);
  }
}

export function roleIdBySlug(slug: string): number | null {
  const r = sqlite.prepare('SELECT id FROM roles WHERE slug = ?').get(slug) as { id: number } | undefined;
  return r ? Number(r.id) : null;
}

/** Il ruolo Amministratore di sistema: per ciò che nessun permesso può affidare ad altri. */
export function isAdminRole(roleId: number | null | undefined): boolean {
  return Boolean(roleId) && roleId === roleIdBySlug('admin');
}

/** Permessi di un ruolo. L'Amministratore di sistema li ha sempre tutti. */
export function permissionsOfRole(roleId: number | null | undefined): Permission[] {
  if (!roleId) return [];
  const role = sqlite.prepare('SELECT slug, is_system FROM roles WHERE id = ?').get(roleId) as { slug: string; is_system: number } | undefined;
  if (!role) return [];
  if (role.slug === 'admin' && role.is_system) return [...ALL_PERMISSIONS];
  const rows = sqlite.prepare('SELECT permission FROM role_permissions WHERE role_id = ?').all(roleId) as Array<{ permission: string }>;
  return rows.map((r) => r.permission).filter(isPermission);
}

/** Profilo base da scrivere in users.role per un ruolo (compatibilità con il vincolo della colonna). */
export function baseProfileOfRole(roleId: number): 'admin' | 'backoffice' | 'agent' {
  const role = sqlite.prepare('SELECT slug FROM roles WHERE id = ?').get(roleId) as { slug: string } | undefined;
  if (role?.slug === 'admin') return 'admin';
  return permissionsOfRole(roleId).includes('clients.all') ? 'backoffice' : 'agent';
}

/** Riallinea users.role dopo una modifica dei permessi di un ruolo. */
export function syncBaseProfiles(roleId: number): void {
  sqlite.prepare('UPDATE users SET role = ? WHERE role_id = ?').run(baseProfileOfRole(roleId), roleId);
}

export function listRoles(): Array<{ id: number; slug: string; name: string; description: string | null; isSystem: boolean; permissions: Permission[]; users: number }> {
  const rows = sqlite
    .prepare(
      `SELECT r.id, r.slug, r.name, r.description, r.is_system as isSystem,
              (SELECT COUNT(*) FROM users u WHERE u.role_id = r.id) as users
       FROM roles r ORDER BY r.is_system DESC, r.id`
    )
    .all() as Array<{ id: number; slug: string; name: string; description: string | null; isSystem: number; users: number }>;
  return rows.map((r) => ({ ...r, id: Number(r.id), isSystem: Boolean(r.isSystem), users: Number(r.users), permissions: permissionsOfRole(Number(r.id)) }));
}

/** Utenti attivi con il ruolo Amministratore di sistema, escluso `exceptId`. */
export function activeAdminsExcept(exceptId: number): number {
  const r = sqlite
    .prepare("SELECT COUNT(*) as n FROM users u JOIN roles r ON r.id = u.role_id WHERE r.slug = 'admin' AND u.active = 1 AND u.id <> ?")
    .get(exceptId) as { n: number };
  return Number(r.n);
}
