/**
 * Alberatura pulita dei file importati (modulistica e PDF dei piani provvigionali):
 * - costruisce i percorsi canonici (`modulistica/<fornitore>/<sottocartelle>/<file>` e `portale/<portale>/<utente>/provvigioni/<file>`);
 * - riordina in modo idempotente eventuali vecchie cartelle `importati_<hash>` create da versioni precedenti,
 *   aggiornando i percorsi nel database e rimuovendo le cartelle vuote.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { MODULISTICA_DIR, PORTAL_FILES_DIR, sqlite } from '../../db/connection.js';
import { fileInside, safeBase } from './stored-files.js';

export const IMPORTED_DIR_RE = /^importati_[0-9a-f]{16,64}$/i;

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

/** Sottocartelle sicure ricavate da `folder_path` (ignora `.` e `..` e segmenti vuoti). */
export function splitSafeSubdirs(folderPath: string | null | undefined): string[] {
  return String(folderPath ?? '')
    .split(/[/\\]+/)
    .map((s) => s.trim())
    .filter((s) => s !== '' && s !== '.' && s !== '..')
    .slice(0, 8)
    .map((s) => safeSegment(s, 'cartella'));
}

/** Nome pulito di un file preservando l'estensione. */
export function cleanFileName(originalName: string, remoteFileId?: string | null): string {
  const ext = path.extname(originalName).replace(/[^.a-zA-Z0-9]/g, '').toLowerCase();
  const base = safeBase(originalName) || 'file';
  const prefix = remoteFileId ? `${String(remoteFileId).replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 32)}_` : '';
  return `${prefix}${base}${ext}`;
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

function sameContent(a: string, b: string): boolean {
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

/** Sposta `from` in `rel` dentro `baseDir`, senza mai sovrascrivere un file diverso. */
function moveIntoClean(baseDir: string, from: string, rel: string): string {
  const ext = path.extname(rel);
  const withoutExt = rel.slice(0, rel.length - ext.length);
  for (let i = 1; i < 1000; i++) {
    const candidateRel = i === 1 ? rel : `${withoutExt}_${i}${ext}`;
    const target = path.join(baseDir, ...candidateRel.split('/'));
    if (path.resolve(target) === path.resolve(from)) return candidateRel;
    if (!fs.existsSync(target)) {
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.renameSync(from, target);
      return candidateRel;
    }
    if (sameContent(from, target)) {
      fs.rmSync(from, { force: true });
      return candidateRel;
    }
  }
  throw new Error(`Troppi file con lo stesso nome: ${rel}`);
}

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

const isImportedPath = (rel: string | null | undefined): boolean => {
  if (!rel) return false;
  const first = rel.split(/[/\\]/)[0] ?? '';
  return IMPORTED_DIR_RE.test(first);
};

/** Riordina eventuali vecchie cartelle `importati_<hash>` nell'alberatura canonica, aggiornando i percorsi nel database. */
export function normalizeImportedFolders(): { docsMoved: number; plansMoved: number; dirsRemoved: number } {
  let docsMoved = 0;
  let plansMoved = 0;

  const docRows = sqlite
    .prepare("SELECT id, supplier_slug, supplier_label, folder_path, file_name, remote_file_id, local_path FROM modulistica_items WHERE local_path LIKE 'importati_%'")
    .all() as Array<{ id: number; supplier_slug: string | null; supplier_label: string; folder_path: string; file_name: string; remote_file_id: string | null; local_path: string }>;
  const updateDoc = sqlite.prepare('UPDATE modulistica_items SET local_path = ? WHERE id = ?');
  for (const d of docRows) {
    if (!isImportedPath(d.local_path)) continue;
    const from = fileInside(MODULISTICA_DIR, d.local_path);
    if (!from) continue;
    try {
      const subdirs = docSubdirs(d.supplier_slug, d.supplier_label, d.folder_path);
      const name = cleanFileName(d.file_name, d.remote_file_id);
      const targetRel = moveIntoClean(MODULISTICA_DIR, from, [...subdirs, name].join('/'));
      updateDoc.run(targetRel, d.id);
      docsMoved++;
    } catch (e) {
      console.error('[Cartelle] Documento importato non spostato:', d.local_path, (e as Error).message);
    }
  }

  const planRows = sqlite
    .prepare(
      `SELECT cp.id, cp.user_id, cp.gestore, cp.pdf_path, p.slug as portal_slug
       FROM commission_plans cp LEFT JOIN portals p ON p.id = cp.portal_id
       WHERE cp.pdf_path LIKE 'importati_%'`
    )
    .all() as Array<{ id: number; user_id: number; gestore: string; pdf_path: string; portal_slug: string | null }>;
  const updatePlan = sqlite.prepare('UPDATE commission_plans SET pdf_path = ? WHERE id = ?');
  for (const p of planRows) {
    if (!isImportedPath(p.pdf_path)) continue;
    const from = fileInside(PORTAL_FILES_DIR, p.pdf_path);
    if (!from) continue;
    try {
      const subdirs = planSubdirs(p.portal_slug, p.user_id);
      const targetRel = moveIntoClean(PORTAL_FILES_DIR, from, [...subdirs, planFileName(p.gestore)].join('/'));
      updatePlan.run(targetRel, p.id);
      plansMoved++;
    } catch (e) {
      console.error('[Cartelle] Piano importato non spostato:', p.pdf_path, (e as Error).message);
    }
  }

  const dirsRemoved = pruneEmptyImportedDirs(MODULISTICA_DIR) + pruneEmptyImportedDirs(PORTAL_FILES_DIR);
  if (docsMoved || plansMoved || dirsRemoved) {
    console.log(`[Cartelle] Riordinate vecchie cartelle importati_*: ${docsMoved} documenti, ${plansMoved} piani, ${dirsRemoved} cartelle vuote rimosse`);
  }
  return { docsMoved, plansMoved, dirsRemoved };
}
