// Loghi dei fornitori: caricati a mano in Regole mandanti oppure presi dal portale. Quello caricato a mano vale sempre.
// La chiave è lo slug, che hanno anche i documenti di fornitori non ancora in catalogo.
import crypto from 'node:crypto';
import { sqlite } from '../db/connection.js';
import { LOGO_MAX_BYTES } from './settings.js';

export type LogoOrigin = 'MANUALE' | 'PORTALE';

/** Tipo ricavato dal contenuto, mai da quanto dichiarato; null se non è un'immagine accettata. */
export function logoType(data: Buffer): string | null {
  if (data.length < 12) return null;
  if (data.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff) return 'image/jpeg';
  if (data.toString('latin1', 0, 4) === 'RIFF' && data.toString('latin1', 8, 12) === 'WEBP') return 'image/webp';
  if (/^\s*(?:<\?xml[^>]*>\s*)?(?:<!--[\s\S]*?-->\s*)*(?:<!DOCTYPE svg[^>]*>\s*)?<svg[\s>]/i.test(data.toString('utf8', 0, 2000).replace(/^\ufeff/, ''))) return 'image/svg+xml';
  return null;
}

/** Salva il logo; false se il file non è un'immagine accettata o supera il limite. */
export function saveSupplierLogo(slug: string, data: Buffer, origin: LogoOrigin): boolean {
  const type = logoType(data);
  if (!slug || !type || data.length > LOGO_MAX_BYTES) return false;
  const version = crypto.createHash('sha256').update(data).digest('hex').slice(0, 12);
  sqlite.prepare(`INSERT INTO supplier_logos (slug, type, data, version, origin, updated_at) VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(slug) DO UPDATE SET type = excluded.type, data = excluded.data, version = excluded.version, origin = excluded.origin, updated_at = excluded.updated_at`)
    .run(slug.toLowerCase(), type, data, version, origin, new Date().toISOString());
  return true;
}

export function getSupplierLogo(slug: string): { type: string; data: Buffer } | null {
  const r = sqlite.prepare('SELECT type, data FROM supplier_logos WHERE slug = ? AND data IS NOT NULL').get(slug.toLowerCase()) as { type: string; data: Uint8Array } | undefined;
  return r ? { type: r.type, data: Buffer.from(r.data) } : null;
}

/**
 * Toglie il logo. Tolto quello caricato a mano torna quello del portale al prossimo aggiornamento;
 * tolto quello del portale resta un segno vuoto, così non viene scaricato di nuovo.
 */
export function removeSupplierLogo(slug: string): void {
  const key = slug.toLowerCase();
  sqlite.prepare("DELETE FROM supplier_logos WHERE slug = ? AND origin = 'MANUALE'").run(key);
  sqlite.prepare("UPDATE supplier_logos SET data = NULL, updated_at = ? WHERE slug = ? AND origin = 'PORTALE'").run(new Date().toISOString(), key);
}

/** Il portale scarica un logo solo se per quel fornitore non c'è (e nessuno l'ha tolto). */
export const wantsPortalLogo = (slug: string): boolean => !sqlite.prepare('SELECT 1 FROM supplier_logos WHERE slug = ?').get(slug.toLowerCase());

/** Unione di due fornitori: resta il logo di quello che rimane, altrimenti passa quello del doppione. */
export function mergeSupplierLogos(from: string, to: string): void {
  if (!getSupplierLogo(to) && getSupplierLogo(from)) {
    sqlite.prepare('DELETE FROM supplier_logos WHERE slug = ?').run(to.toLowerCase());
    sqlite.prepare('UPDATE supplier_logos SET slug = ? WHERE slug = ?').run(to.toLowerCase(), from.toLowerCase());
  }
  sqlite.prepare('DELETE FROM supplier_logos WHERE slug = ?').run(from.toLowerCase());
}

/** Loghi presenti, con i nomi con cui il fornitore compare in pratiche e documenti. */
export function listSupplierLogos(): Array<{ slug: string; version: string; origin: LogoOrigin; names: string[] }> {
  const rows = sqlite.prepare('SELECT slug, version, origin FROM supplier_logos WHERE data IS NOT NULL').all() as Array<{ slug: string; version: string; origin: LogoOrigin }>;
  const names = sqlite.prepare(`SELECT LOWER(slug) AS slug, name FROM suppliers UNION SELECT DISTINCT LOWER(supplier_slug), supplier_label FROM modulistica_items WHERE supplier_slug IS NOT NULL`)
    .all() as Array<{ slug: string; name: string }>;
  return rows.map((r) => ({ ...r, names: names.filter((n) => n.slug === r.slug).map((n) => n.name) }));
}
