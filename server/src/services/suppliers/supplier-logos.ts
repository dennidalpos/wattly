// Loghi dei fornitori, uno per origine. Si mostra quello del portale, poi quello preso dal sito del fornitore, poi quello
// caricato a mano: per usare il proprio si toglie prima quello automatico. Restano nei dati dell'installazione.
// La chiave è lo slug: ce l'hanno anche i documenti di fornitori non in catalogo, per le pratiche si ricava dal nome.
import crypto from 'node:crypto';
import { sqlite } from '../../db/connection.js';
import { visibleDocument } from '../modules/module-scope.js';
import { nameToSlug } from './mandates.js';
import { LOGO_MAX_BYTES } from '../system/settings.js';

export const LOGO_ORIGINS = ['PORTALE', 'SITO', 'MANUALE'] as const;
type LogoOrigin = (typeof LOGO_ORIGINS)[number];
const BEST = "CASE origin WHEN 'PORTALE' THEN 0 WHEN 'SITO' THEN 1 ELSE 2 END";

/** Tipo ricavato dal contenuto, mai da quanto dichiarato; null se non è un'immagine accettata. */
export function logoType(data: Buffer): string | null {
  if (data.length < 12) return null;
  if (data.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff) return 'image/jpeg';
  if (data.toString('latin1', 0, 4) === 'RIFF' && data.toString('latin1', 8, 12) === 'WEBP') return 'image/webp';
  // Un solo gruppo per tutti i commenti di seguito: ripeterlo accetta gli stessi file ma con molti commenti blocca il server
  if (/^\s*(?:<\?xml[^>]*>\s*)?(?:<!--[\s\S]*?-->\s*)?(?:<!DOCTYPE svg[^>]*>\s*)?<svg[\s>]/i.test(data.toString('utf8', 0, 2000).replace(/^\ufeff/, ''))) return 'image/svg+xml';
  return null;
}

/** Salva il logo; false se il file non è un'immagine accettata o supera il limite. */
export function saveSupplierLogo(slug: string, data: Buffer, origin: LogoOrigin, source: string | null = null): boolean {
  const type = logoType(data);
  if (!slug || !type || data.length > LOGO_MAX_BYTES) return false;
  const version = crypto.createHash('sha256').update(data).digest('hex').slice(0, 12);
  sqlite.prepare(`INSERT INTO supplier_logos (slug, type, data, version, origin, source, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(slug, origin) DO UPDATE SET type = excluded.type, data = excluded.data, version = excluded.version, source = excluded.source, updated_at = excluded.updated_at`)
    .run(slug.toLowerCase(), type, data, version, origin, source, new Date().toISOString());
  return true;
}

export function getSupplierLogo(slug: string): { type: string; data: Buffer } | null {
  const r = sqlite.prepare(`SELECT type, data FROM supplier_logos WHERE slug = ? AND data IS NOT NULL ORDER BY ${BEST} LIMIT 1`).get(slug.toLowerCase()) as { type: string; data: Uint8Array } | undefined;
  return r ? { type: r.type, data: Buffer.from(r.data) } : null;
}

/**
 * Toglie il logo che si vede: sotto può comparire quello di un'altra origine. Tolto quello del portale resta un segno
 * vuoto, così non viene scaricato di nuovo; il segno sparisce togliendo quello caricato a mano.
 */
export function removeSupplierLogo(slug: string): void {
  const key = slug.toLowerCase();
  const shown = sqlite.prepare(`SELECT origin FROM supplier_logos WHERE slug = ? AND data IS NOT NULL ORDER BY ${BEST} LIMIT 1`).get(key) as { origin: LogoOrigin } | undefined;
  if (!shown) return;
  if (shown.origin === 'PORTALE') sqlite.prepare("UPDATE supplier_logos SET data = NULL, updated_at = ? WHERE slug = ? AND origin = 'PORTALE'").run(new Date().toISOString(), key);
  else sqlite.prepare('DELETE FROM supplier_logos WHERE slug = ? AND (origin = ? OR (data IS NULL AND ?))').run(key, shown.origin, shown.origin === 'MANUALE' ? 1 : 0);
}

/** Il portale scarica un logo solo se il suo non c'è ancora (e nessuno l'ha tolto). */
export const wantsPortalLogo = (slug: string): boolean => !sqlite.prepare("SELECT 1 FROM supplier_logos WHERE slug = ? AND origin = 'PORTALE'").get(slug.toLowerCase());

/** Quello del portale è di più di 30 giorni fa: si rilegge, perché il fornitore può averlo cambiato. Uno tolto a mano non torna. */
export const portalLogoIsOld = (slug: string): boolean => Boolean(sqlite.prepare("SELECT 1 FROM supplier_logos WHERE slug = ? AND origin = 'PORTALE' AND data IS NOT NULL AND updated_at < ?")
  .get(slug.toLowerCase(), new Date(Date.now() - 30 * 86_400_000).toISOString()));

/** Loghi di un fornitore come vanno nel file di un modulo. Senza immagine è il segno di quello del portale, tolto a mano. */
export interface PackedLogo { origin: LogoOrigin; source: string | null; data: string | null }
export const packLogos = (slug: string): PackedLogo[] =>
  (sqlite.prepare(`SELECT origin, source, data FROM supplier_logos WHERE slug = ? ORDER BY ${BEST}`).all(slug.toLowerCase()) as Array<{ origin: LogoOrigin; source: string | null; data: Uint8Array | null }>)
    .map((l) => ({ ...l, data: l.data && Buffer.from(l.data).toString('base64') }));
export const isLogo = (data: Buffer): boolean => data.length <= LOGO_MAX_BYTES && logoType(data) !== null;

/** Al posto di quelli che ha: sono già controllati. */
export function replaceLogos(slug: string, logos: PackedLogo[]): void {
  sqlite.prepare('DELETE FROM supplier_logos WHERE slug = ?').run(slug.toLowerCase());
  for (const l of logos) {
    if (l.data !== null) saveSupplierLogo(slug, Buffer.from(l.data, 'base64'), l.origin, l.source);
    else sqlite.prepare("INSERT INTO supplier_logos (slug, type, version, origin, updated_at) VALUES (?, '', '', ?, ?)").run(slug.toLowerCase(), l.origin, new Date().toISOString());
  }
}

/** Unione di due fornitori: restano i loghi di quello che rimane, altrimenti passano quelli del doppione. */
export function mergeSupplierLogos(from: string, to: string): void {
  if (!getSupplierLogo(to) && getSupplierLogo(from)) {
    sqlite.prepare('DELETE FROM supplier_logos WHERE slug = ?').run(to.toLowerCase());
    sqlite.prepare('UPDATE supplier_logos SET slug = ? WHERE slug = ?').run(to.toLowerCase(), from.toLowerCase());
  }
  sqlite.prepare('DELETE FROM supplier_logos WHERE slug = ?').run(from.toLowerCase());
}

/** Tutti i nomi con cui un fornitore compare in catalogo, documenti e pratiche, con il suo slug. */
function supplierNames(): Array<{ slug: string; name: string }> {
  const known = sqlite.prepare(`SELECT LOWER(slug) AS slug, name FROM suppliers UNION SELECT DISTINCT LOWER(supplier_slug), supplier_label FROM modulistica_items WHERE supplier_slug IS NOT NULL`)
    .all() as Array<{ slug: string; name: string }>;
  const have = new Set(known.map((k) => k.name.trim().toLowerCase()));
  const linked = sqlite.prepare(`SELECT DISTINCT c.supplier_name AS name, LOWER(s.slug) AS slug FROM contracts c LEFT JOIN suppliers s ON s.id = c.supplier_id WHERE TRIM(COALESCE(c.supplier_name, '')) <> ''`)
    .all() as Array<{ slug: string | null; name: string }>;
  return [...known, ...linked.filter((l) => !have.has(l.name.trim().toLowerCase())).map((l) => ({ name: l.name, slug: l.slug || nameToSlug(l.name) }))];
}

export const isKnownSupplier = (slug: string): boolean => supplierNames().some((n) => n.slug === slug.toLowerCase());

export interface SupplierLogoInfo { slug: string; version: string; origin: LogoOrigin; source: string | null; hasOwn: boolean; names: string[] }

/** Loghi mostrati, con i nomi con cui il fornitore compare in pratiche e documenti, e i fornitori fuori catalogo. */
export function listSupplierLogos(): { logos: SupplierLogoInfo[]; others: Array<{ slug: string; name: string }> } {
  const rows = sqlite.prepare(`SELECT slug, version, origin, source FROM supplier_logos WHERE data IS NOT NULL ORDER BY ${BEST}`).all() as Array<Omit<SupplierLogoInfo, 'hasOwn' | 'names'>>;
  const names = supplierNames();
  const shown = new Map<string, SupplierLogoInfo>();
  for (const r of rows) {
    const first = shown.get(r.slug);
    if (first) first.hasOwn ||= r.origin === 'MANUALE';
    else shown.set(r.slug, { ...r, hasOwn: r.origin === 'MANUALE', names: names.filter((n) => n.slug === r.slug).map((n) => n.name) });
  }
  const catalog = new Set((sqlite.prepare('SELECT LOWER(slug) AS slug FROM suppliers').all() as Array<{ slug: string }>).map((r) => r.slug));
  // Fuori catalogo ci sono anche i nomi dei documenti: quelli di un modulo spento non si propongono
  const hidden = new Set((sqlite.prepare(`SELECT LOWER(supplier_slug) AS slug FROM modulistica_items WHERE supplier_slug IS NOT NULL GROUP BY 1 HAVING MAX(${visibleDocument()}) = 0`).all() as Array<{ slug: string }>).map((r) => r.slug));
  const others = new Map(names.filter((n) => !catalog.has(n.slug) && !hidden.has(n.slug)).map((n) => [n.slug, n]));
  return { logos: [...shown.values()], others: [...others.values()].sort((a, b) => a.name.localeCompare(b.name, 'it')) };
}
