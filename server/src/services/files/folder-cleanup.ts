/**
 * Alberatura pulita dei file importati (modulistica e PDF dei piani provvigionali):
 * - costruisce i percorsi canonici (`modulistica/<fornitore>/<sottocartelle>/<file>` e `portale/<portale>/<utente>/provvigioni/<file>`);
 * - riordina eventuali vecchie cartelle `importati_<hash>` create da versioni precedenti. Un file prende il nome nuovo, poi la riga lo dice, e solo
 *   alla fine perde quello vecchio: comunque ci si fermi ogni riga porta a un file che c'è, e il prossimo avvio continua.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { MODULISTICA_DIR, PORTAL_FILES_DIR, sqlite } from '../../db/connection.js';
import { realFileInside } from './stored-files.js';

const IMPORTED_DIR_RE = /^importati_[0-9a-f]{16,64}$/i;

/** Segmento di cartella sicuro per Windows e Linux, mai solo punti. */
export function safeSegment(value: string | null | undefined, fallback = 'generale'): string {
  const clean = String(value ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^\.+/, '')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
  return clean || fallback;
}

/** Segmento di cartella con lo stesso nome pulito del portale online (spazi e maiuscole preservati). */
export function safeOnlineSegment(value: string | null | undefined, fallback = 'cartella'): string {
  // oxlint-disable-next-line no-control-regex -- intenzionale: rimuove caratteri di controllo non validi nei nomi file
  const clean = String(value ?? '').replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').replace(/^\.+/, '').trim().slice(0, 90);
  return clean && clean !== '.' && clean !== '..' ? clean : fallback;
}

/** Sottocartelle sicure ricavate da `folder_path` allineate a `documents-sync.ts`. */
export function splitSafeSubdirs(folderPath: string | null | undefined): string[] {
  return String(folderPath ?? '')
    .split(/[/\\]+/)
    .map((s) => s.trim())
    .filter((s) => s !== '' && s !== '.' && s !== '..')
    .slice(0, 8)
    .map((s) => safeOnlineSegment(s, 'cartella'));
}

/** Nome file pulito esatto lato portale (senza prefisso `<remoteFileId>_`, usato solo su collisione). */
export function cleanFileName(originalName: string, _remoteFileId?: string | null): string {
  const ext = path.extname(originalName);
  // oxlint-disable-next-line no-control-regex -- intenzionale: rimuove caratteri di controllo non validi nei nomi file
  const base = path.basename(originalName, ext).replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').trim().slice(0, 90) || 'file';
  return `${base}${ext.replace(/[^.a-zA-Z0-9]/g, '')}`;
}

/** Rimuove risalendo le cartelle vuote da `startDir` fino a `stopDir` (senza mai cancellare `stopDir`). */
export function pruneEmptyDirs(startDir: string, stopDir: string): number {
  const stop = path.resolve(stopDir);
  let cur = path.resolve(startDir);
  let removed = 0;
  while (cur !== stop && cur.startsWith(`${stop}${path.sep}`)) {
    try {
      if (!fs.existsSync(cur) || fs.readdirSync(cur).length > 0) break;
      fs.rmdirSync(cur);
      removed++;
    } catch {
      break;
    }
    cur = path.dirname(cur);
  }
  return removed;
}

/** Sottocartelle canoniche di un documento in `modulistica/`. */
export function docSubdirs(supplierSlug: string | null | undefined, supplierLabel: string | null | undefined, folderPath: string | null | undefined): string[] {
  return [safeSegment(supplierSlug || supplierLabel, 'generale'), ...splitSafeSubdirs(folderPath)];
}

/** Sottocartelle canoniche del PDF di un piano provvigionale in `portale/`. */
export function planSubdirs(portalSlug: string | null | undefined, userId: number): string[] {
  return [safeSegment(portalSlug, 'portale'), String(userId), 'provvigioni'];
}

/** Nome pulito del PDF di un piano provvigionale. */
export function planFileName(gestore: string | null | undefined): string {
  return `Provvigioni_${safeSegment(gestore, 'fornitore')}.pdf`;
}

export type Archive = 'modulistica' | 'portale';
const ARCHIVES = {
  modulistica: { dir: MODULISTICA_DIR, table: 'modulistica_items', column: 'local_path' },
  portale: { dir: PORTAL_FILES_DIR, table: 'commission_plans', column: 'pdf_path' }
} as const;

/** Quante righe usano un file dell'archivio. Le barre dei percorsi non contano: i portali scrivono quelle di Windows, le importazioni «/». */
export function usesOf(archive: Archive, stored: string): number {
  const { table, column } = ARCHIVES[archive];
  return Number((sqlite.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE REPLACE(${column}, '\\', '/') = ? COLLATE NOCASE`).get(stored.replaceAll('\\', '/')) as { n: number }).n);
}

export function sameContent(a: string, b: string): boolean {
  try {
    const [sa, sb] = [fs.statSync(a), fs.statSync(b)];
    if (sa.size !== sb.size) return false;
    const hash = (f: string) => {
      const h = crypto.createHash('sha256');
      const fd = fs.openSync(f, 'r');
      try {
        const buf = Buffer.alloc(64 * 1024);
        for (let n = fs.readSync(fd, buf); n > 0; n = fs.readSync(fd, buf)) h.update(buf.subarray(0, n));
      } finally { fs.closeSync(fd); }
      return h.digest('hex');
    };
    return hash(a) === hash(b);
  } catch { return false; }
}

/** `nome.pdf`, poi `nome_2.pdf`, `nome_3.pdf`… finché `free` accetta il percorso (relativo, con «/»). */
export function freePath(subdirs: string[], name: string, free: (rel: string) => boolean): string {
  const ext = path.extname(name);
  const stem = name.slice(0, name.length - ext.length) || 'file';
  for (let i = 1; i < 10_000; i++) {
    const rel = [...subdirs, i === 1 ? name : `${stem}_${i}${ext}`].join('/');
    if (free(rel)) return rel;
  }
  throw new Error(`Troppi file con lo stesso nome: ${name}`);
}

/** Un file già al suo posto che nessuna riga usa: l'avanzo di un'operazione interrotta, e si può tenere. Uno di un'altra riga no, anche se è uguale. */
export const isLeftover = (archive: Archive, rel: string, wanted: string): boolean => sameContent(path.join(ARCHIVES[archive].dir, rel), wanted) && usesOf(archive, rel) === 0;

/** Rimuove le cartelle `importati_<hash>` vuote (e sottocartelle vuote) dentro `baseDir`. */
function pruneEmptyImportedDirs(baseDir: string): number {
  if (!fs.existsSync(baseDir)) return 0;
  let removed = 0;
  const removeIfEmpty = (dir: string): boolean => {
    const entries = fs.readdirSync(dir, { withFileTypes: true });
    for (const e of entries) {
      if (e.isDirectory()) removeIfEmpty(path.join(dir, e.name));
    }
    if (fs.readdirSync(dir).length === 0) {
      fs.rmdirSync(dir);
      removed++;
      return true;
    }
    return false;
  };
  for (const e of fs.readdirSync(baseDir, { withFileTypes: true })) {
    if (e.isDirectory() && IMPORTED_DIR_RE.test(e.name)) {
      try { removeIfEmpty(path.join(baseDir, e.name)); } catch { /* file ancora presente o in uso */ }
    }
  }
  return removed;
}

interface ImportedRow { id: number; stored: string; subdirs: string[]; name: string }

/** Dà il posto giusto ai file di una cartella `importati_<hash>`. Un file può essere di più righe: resta di tutte. */
function tidy(archive: Archive, rows: ImportedRow[]): number {
  const { dir, table, column } = ARCHIVES[archive];
  const update = sqlite.prepare(`UPDATE ${table} SET ${column} = ? WHERE id = ?`);
  const placed = new Map<string, string>();
  const old = new Map<string, string>();
  let moved = 0;
  for (const { id, stored, subdirs, name } of rows) {
    if (!IMPORTED_DIR_RE.test(stored.split(/[/\\]/)[0])) continue;
    const from = realFileInside(dir, stored)?.at;
    if (!from) continue;
    try {
      const key = [stored, ...subdirs].join('|');
      let rel = placed.get(key);
      if (!rel) {
        rel = freePath(subdirs, name, (r) => !fs.existsSync(path.join(dir, r)) || isLeftover(archive, r, from));
        const to = path.join(dir, rel);
        fs.mkdirSync(path.dirname(to), { recursive: true });
        // Un disco senza nomi doppi: si copia
        if (!fs.existsSync(to)) try { fs.linkSync(from, to); } catch { fs.copyFileSync(from, to); }
        placed.set(key, rel);
      }
      update.run(rel, id);
      old.set(stored, from);
      moved++;
    } catch (e) {
      console.error('[Cartelle] File importato non riordinato:', stored, (e as Error).message);
    }
  }
  for (const [stored, from] of old) if (usesOf(archive, stored) === 0) try { fs.rmSync(from, { force: true }); } catch (e) { console.error('[Cartelle]', (e as Error).message); }
  return moved;
}

/** Riordina eventuali vecchie cartelle `importati_<hash>` nell'alberatura canonica, aggiornando i percorsi nel database. */
export function normalizeImportedFolders(): { docsMoved: number; plansMoved: number; dirsRemoved: number } {
  const docs = sqlite
    .prepare("SELECT id, supplier_slug, supplier_label, folder_path, file_name, remote_file_id, local_path FROM modulistica_items WHERE local_path LIKE 'importati_%' ORDER BY id")
    .all() as Array<{ id: number; supplier_slug: string | null; supplier_label: string; folder_path: string; file_name: string; remote_file_id: string | null; local_path: string }>;
  const docsMoved = tidy('modulistica', docs.map((d) => ({ id: d.id, stored: d.local_path, subdirs: docSubdirs(d.supplier_slug, d.supplier_label, d.folder_path), name: cleanFileName(d.file_name, d.remote_file_id) })));

  const plans = sqlite
    .prepare("SELECT cp.id, cp.user_id, cp.gestore, cp.pdf_path, p.slug FROM commission_plans cp LEFT JOIN portals p ON p.id = cp.portal_id WHERE cp.pdf_path LIKE 'importati_%' ORDER BY cp.id")
    .all() as Array<{ id: number; user_id: number; gestore: string; pdf_path: string; slug: string | null }>;
  const plansMoved = tidy('portale', plans.map((p) => ({ id: p.id, stored: p.pdf_path, subdirs: planSubdirs(p.slug, p.user_id), name: planFileName(p.gestore) })));
  // Una versione di prima spostava il PDF aggiornando una riga sola: le altre dello stesso piano lo ritrovano da quella
  const relink = sqlite.prepare(`UPDATE commission_plans AS cp SET pdf_path = o.pdf_path FROM commission_plans o
    WHERE cp.id = ? AND cp.pdf_path = ? AND o.portal_id = cp.portal_id AND o.user_id = cp.user_id AND o.gestore = cp.gestore AND o.pdf_path LIKE '%/provvigioni/%'`);
  for (const p of plans) if (IMPORTED_DIR_RE.test(p.pdf_path.split('/')[0]) && !fs.existsSync(path.join(PORTAL_FILES_DIR, p.pdf_path))) relink.run(p.id, p.pdf_path);

  // Normalizza anche vecchi file di modulistica ancora salvati con il prefisso `<remoteFileId>_` (inclusi storici `removed_at`)
  const prefixed = sqlite
    .prepare("SELECT id, supplier_slug, supplier_label, folder_path, file_name, remote_file_id, local_path FROM modulistica_items WHERE remote_file_id IS NOT NULL AND local_path IS NOT NULL AND local_path NOT LIKE 'importati_%' ORDER BY id")
    .all() as Array<{ id: number; supplier_slug: string | null; supplier_label: string; folder_path: string; file_name: string; remote_file_id: string; local_path: string }>;
  let prefixedMoved = 0;
  const updDoc = sqlite.prepare('UPDATE modulistica_items SET local_path = ? WHERE id = ?');
  for (const d of prefixed) {
    const baseOnDisk = path.basename(d.local_path);
    const legacyPrefix = `${d.remote_file_id}_`;
    if (!baseOnDisk.startsWith(legacyPrefix)) continue;
    const from = realFileInside(MODULISTICA_DIR, d.local_path)?.at;
    if (!from) continue;
    const subdirs = docSubdirs(d.supplier_slug, d.supplier_label, d.folder_path);
    const clean = cleanFileName(d.file_name);
    const rel = freePath(subdirs, clean, (r) => r.toLowerCase() === d.local_path.replaceAll('\\', '/').toLowerCase() || !fs.existsSync(path.join(MODULISTICA_DIR, r)) || isLeftover('modulistica', r, from));
    const to = path.join(MODULISTICA_DIR, rel);
    if (path.resolve(from).toLowerCase() === path.resolve(to).toLowerCase()) continue;
    try {
      fs.mkdirSync(path.dirname(to), { recursive: true });
      if (!fs.existsSync(to)) try { fs.linkSync(from, to); } catch { fs.copyFileSync(from, to); }
      updDoc.run(rel, d.id);
      if (usesOf('modulistica', d.local_path) === 0) {
        try { fs.rmSync(from, { force: true }); } catch { /* file in uso */ }
        pruneEmptyDirs(path.dirname(from), MODULISTICA_DIR);
      }
      prefixedMoved++;
    } catch (e) {
      console.error('[Cartelle] File con prefisso legacy non riordinato:', d.local_path, (e as Error).message);
    }
  }

  const dirsRemoved = pruneEmptyImportedDirs(MODULISTICA_DIR) + pruneEmptyImportedDirs(PORTAL_FILES_DIR);
  if (docsMoved || prefixedMoved || plansMoved || dirsRemoved) {
    console.log(`[Cartelle] Riordinate vecchie cartelle/nomi: ${docsMoved} importati, ${prefixedMoved} prefissi legacy, ${plansMoved} piani, ${dirsRemoved} cartelle vuote rimosse`);
  }
  return { docsMoved: docsMoved + prefixedMoved, plansMoved, dirsRemoved };
}
