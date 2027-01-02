/**
 * Elimina un modulo spento con i suoi dati: portali con accessi, righe lette, piani e registri; CTE e documenti; fornitori con regole e zone; il
 * programma. Restano clienti, pratiche con i loro importi, agenzie e mandati. Un fornitore usato da qualcuno resta e diventa dell'utente, con le sue
 * regole, zone e documenti. Niente finisce in `removed_suppliers`: importando di nuovo il modulo i fornitori tornano.
 * Righe e file cambiano insieme, tutto o niente anche se Wattly si chiude a metà (module-change.ts).
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DATA_DIR, MODULES_DIR, MODULISTICA_DIR, PORTAL_FILES_DIR, sqlite, TEMPLATES_DIR, UPLOADS_DIR } from '../../db/connection.js';
import { HttpError } from '../../middleware/auth.js';
import { activeModules, pdaTemplates } from '../../plugins/index.js';
import { forgetFailure, type FoundModule, ID_RE, type ModuleRow, moduleRows, scanModules } from '../../plugins/loader.js';
import { hasRun } from '../../plugins/start-guard.js';
import { asidePath, recordFilesOf } from '../files/removed-files.js';
import { realFileInside } from '../files/stored-files.js';
import { affiliationKey, isPlaceholder, rulesLevel, saveDifferences, SUPPLIER_KEYS } from '../suppliers/affiliations.js';
import { UNUSED_SUPPLIERS } from '../suppliers/supplier-info.js';
import { RULE_FIELD_OF, withDifferences } from '../../../../shared/src/supplier-rule-fields.js';
import { runBackup } from '../system/backup.js';
import { type BothTotals, changeTogether, exists, type Note, removeTemp, settleBefore, tempPath, tryOut, unsettled } from './module-change.js';
import { ZONE } from './module-export.js';
import { importing } from './module-import.js';

type Row = Record<string, string | number | null>;
const all = (query: string, ...values: string[]): Row[] => sqlite.prepare(query).all(...values) as Row[];

/** Moduli di cui qui restano portali o fornitori, anche senza la cartella. */
export const modulesWithData = (): string[] => all('SELECT module_id AS id FROM suppliers WHERE module_id IS NOT NULL UNION SELECT module_id FROM portals WHERE module_id IS NOT NULL').map((r) => String(r.id));

interface Removed {
  counts: Record<'suppliers' | 'agencyRules' | 'zones' | 'documents' | 'portals' | 'plans' | 'rows' | 'accounts', number>;
  /** Fornitori che restano, dell'utente */
  kept: string[];
  /** File da eliminare */
  files: string[];
  /** Documenti dell'anagrafica di un fornitore: come quando si elimina il fornitore vanno in `_eliminati`, da dove si recuperano a mano */
  aside: Array<{ from: string; to: string }>;
  /** Le righe tolte, per l'impronta */
  ids: unknown;
}

/** Il programma di un altro modulo, anche spento, nomina questo modello: è suo, e riaccendendolo servirebbe. */
function usedByOthers(id: string): (file: string) => boolean {
  const programs = scanModules().filter((m) => m.folder !== id).flatMap((m) => {
    const dir = path.join(MODULES_DIR, m.folder);
    return fs.readdirSync(dir).filter((f) => f.endsWith('.js')).map((f) => fs.readFileSync(path.join(dir, f), 'utf8').toLowerCase());
  });
  return (file) => programs.some((text) => text.includes(file.replace(/\.pdf$/, '')));
}

/** Toglie le righe, dentro la transazione di chi chiama; i file li dice e basta. */
function removeRows(id: string): Removed {
  const portals = 'SELECT id FROM portals WHERE module_id = ?';
  // Un livello provvigionale è parte del mandato (compreso in UNUSED_SUPPLIERS), e con il fornitore sparirebbe
  const suppliers = all(`SELECT id, slug FROM suppliers WHERE module_id = ? AND id IN (${UNUSED_SUPPLIERS}) ORDER BY id`, id);
  const [ids, slugs] = [JSON.stringify(suppliers.map((s) => s.id)), JSON.stringify(suppliers.map((s) => s.slug))];
  const each = 'SELECT value FROM json_each(?)';
  const drop = (table: string, where: string, values: string[], extra = '') => all(`DELETE FROM ${table} WHERE ${where} RETURNING id${extra}`, ...values);

  const records = suppliers.flatMap((s) => recordFilesOf('supplier', Number(s.id)));
  // Prima dei portali, che dicono di quali agenzie sono le regole del modulo
  keepRules(id, new Set(suppliers.map((s) => Number(s.id))));
  const rows = {
    accounts: drop('portal_accounts', `portal_id IN (${portals})`, [id]),
    rows: drop('portal_contracts', `portal_id IN (${portals})`, [id]),
    plans: drop('commission_plans', `portal_id IN (${portals})`, [id], ', pdf_path AS file'),
    runs: drop('portal_sync_runs', `portal_id IN (${portals})`, [id]),
    documents: drop('modulistica_items', `portal_id IN (${portals}) OR (portal_id IS NULL AND LOWER(supplier_slug) IN (SELECT LOWER(value) FROM json_each(?)))`, [id, slugs], ', local_path AS file'),
    records: drop('record_files', `supplier_id IN (${each})`, [ids]),
    agencyRules: drop('affiliation_supplier_rules', `supplier_id IN (${each})`, [ids]),
    zones: drop('territorial_rules', `supplier_slug IN (${each})`, [slugs]),
    suppliers: drop('suppliers', `id IN (${each})`, [ids]),
    portals: drop('portals', 'module_id = ?', [id])
  };
  sqlite.prepare('DELETE FROM supplier_logos WHERE slug IN (SELECT LOWER(value) FROM json_each(?))').run(slugs);
  const kept = all('UPDATE suppliers SET module_id = NULL WHERE module_id = ? RETURNING id, name', id);
  sqlite.prepare('DELETE FROM modules WHERE id = ?').run(id);

  const { runs: _runs, records: documentsOfSuppliers, ...counted } = rows;
  const counts = Object.fromEntries(Object.entries(counted).map(([k, list]) => [k, list.length])) as Removed['counts'];
  counts.documents += documentsOfSuppliers.length;
  const pdaDir = path.join(TEMPLATES_DIR, 'pda');
  const goneSlugs = new Set(suppliers.map((s) => String(s.slug).toLowerCase()));
  const activePdaFiles = new Set(pdaTemplates().map((t) => t.file.toLowerCase()));
  const unusedPdaTemplates: string[] = [];
  if (goneSlugs.size > 0 && fs.existsSync(pdaDir)) {
    const others = usedByOthers(id);
    for (const entry of fs.readdirSync(pdaDir)) {
      const lower = entry.toLowerCase();
      if (!lower.endsWith('.pdf') || activePdaFiles.has(lower)) continue;
      if ([...goneSlugs].some((sl) => lower.includes(sl)) && !others(lower)) {
        const f = realFileInside(pdaDir, entry);
        if (f) unusedPdaTemplates.push(f.at);
      }
    }
  }
  return {
    counts, kept: kept.map((s) => String(s.name)).sort((a, b) => a.localeCompare(b, 'it')), ids: [rows, kept],
    files: [
      ...unusedFiles(MODULISTICA_DIR, rows.documents, 'SELECT local_path AS file FROM modulistica_items'),
      ...unusedFiles(PORTAL_FILES_DIR, rows.plans, 'SELECT pdf_path AS file FROM commission_plans'),
      ...unusedPdaTemplates
    ],
    aside: [...new Set(records)].flatMap((r) => (realFileInside(UPLOADS_DIR, r) ? asidePath(r) ?? [] : []))
  };
}

/** Senza il modulo le regole e le zone in vigore sono dell'utente: passano a mano alle agenzie che le seguivano o, se nessuna ha il suo portale, al fornitore. Le zone
 * tengono il segno del modulo, che tornando le riprende (`returnToModule`). `gone` = fornitori che se ne vanno con lui. */
function keepRules(id: string, gone: Set<number>): void {
  const agencies = all('SELECT a.id FROM agencies a JOIN portals p ON p.id = a.portal_id WHERE p.module_id = ? ORDER BY a.id', id).map((a) => Number(a.id));
  const every = (rules: Record<string, unknown>) => Object.fromEntries([...RULE_FIELD_OF.keys()].map((k) => [k, rules[k] ?? null]));
  for (const { supplier_id: s } of all('SELECT supplier_id FROM supplier_module_rules WHERE module_id = ?', id)) {
    const supplierId = Number(s);
    if (gone.has(supplierId)) continue;
    const before = agencies.map((a) => rulesLevel(supplierId, affiliationKey(a)).rules);
    const { module } = rulesLevel(supplierId);
    if (!agencies.length && module?.moduleId === id) {
      const saved = JSON.parse(String(all('SELECT rules_json FROM suppliers WHERE id = ?', String(supplierId))[0].rules_json)) as Record<string, unknown>;
      const [own, hand] = [true, false].map((of) => Object.fromEntries(Object.entries(saved).filter(([k]) => SUPPLIER_KEYS.has(k) === of)));
      const others = Object.fromEntries(Object.entries(hand).filter(([k]) => !RULE_FIELD_OF.has(k)));
      sqlite.prepare('UPDATE suppliers SET rules_json = ? WHERE id = ?').run(JSON.stringify({ ...own, ...(isPlaceholder(saved) ? module.rules : { ...withDifferences(module.rules, hand), ...others }) }), supplierId);
    }
    sqlite.prepare('DELETE FROM supplier_module_rules WHERE module_id = ? AND supplier_id = ?').run(id, supplierId);
    agencies.forEach((a, i) => saveDifferences(supplierId, a, rulesLevel(supplierId, 'diretti').base, every(before[i])));
  }
  const zone = [...ZONE, 'supplier_slug', 'module_id', 'updated_at'].join(', ');
  const stay = 't.supplier_slug NOT IN (SELECT slug FROM suppliers WHERE id IN (SELECT value FROM json_each(?)))';
  const away = JSON.stringify([...gone]);
  for (const a of agencies) {
    sqlite.prepare(`INSERT INTO territorial_rules (agency_id, direct, ${zone}) SELECT ?, 0, ${zone} FROM territorial_rules t WHERE t.module_id = ? AND t.agency_id IS NULL AND ${stay}
      AND NOT EXISTS (SELECT 1 FROM territorial_rules o WHERE o.agency_id = ? AND o.supplier_slug = t.supplier_slug AND o.rule_kind = t.rule_kind)`).run(a, id, away, a);
  }
  if (agencies.length) sqlite.prepare(`DELETE FROM territorial_rules AS t WHERE t.module_id = ? AND t.agency_id IS NULL AND ${stay}`).run(id, away);
  else sqlite.prepare('UPDATE territorial_rules SET module_id = NULL WHERE module_id = ?').run(id);
}

/** I file delle righe tolte che nessuna di quelle rimaste (`others`) usa: solo file veri dentro la loro cartella. */
function unusedFiles(base: string, removed: Row[], others: string): string[] {
  const at = (r: Row) => (r.file ? path.resolve(base, String(r.file)).toLowerCase() : '');
  const used = new Set(all(others).map(at));
  const out = new Map<string, string>();
  for (const r of removed) {
    const f = r.file && !used.has(at(r)) ? realFileInside(base, String(r.file)) : null;
    if (f) out.set(f.real.toLowerCase(), f.at);
  }
  return [...out.values()];
}

// ---- Quale modulo ----

/** Vero se in `moduli` c'è proprio questa cartella. Può essere un collegamento: si toglie quello, non ciò a cui porta. */
function hasFolder(id: string): boolean {
  if (!fs.existsSync(MODULES_DIR) || !fs.readdirSync(MODULES_DIR).includes(id)) return false;
  const s = fs.lstatSync(path.join(MODULES_DIR, id));
  return s.isDirectory() || s.isSymbolicLink();
}

/**
 * I moduli che si possono eliminare, se spenti: quelli con il loro `modulo.json`, quelli già accesi una volta e quelli che hanno lasciato dati. Una cartella
 * senza niente di questo può essere altro, finita lì per sbaglio: Wattly non la tocca.
 */
export const knownModules = (prefetched?: { scanned?: FoundModule[]; rows?: ModuleRow[]; withData?: string[] }): Set<string> => {
  const scanned = prefetched?.scanned ?? scanModules();
  const rows = prefetched?.rows ?? moduleRows();
  const withData = prefetched?.withData ?? modulesWithData();
  return new Set([...scanned.filter((m) => m.manifest?.id === m.folder).map((m) => m.folder), ...rows.map((r) => r.id), ...withData].filter((id) => ID_RE.test(id)));
};

/** Il modulo da eliminare, spento e fermo. L'id arriva dal browser: vale solo se è uno di quelli. */
function removable(id: string): { module: { id: string; name: string; version: string }; folder: boolean } {
  const scanned = scanModules();
  const rows = moduleRows();
  const withData = modulesWithData();
  if (!knownModules({ scanned, rows, withData }).has(id)) throw new HttpError(404, 'Modulo non trovato');
  const row = rows.find((r) => r.id === id);
  if (row?.enabled) throw new HttpError(409, 'Il modulo è acceso: prima spegnilo e riavvia Wattly, poi eliminalo');
  if (activeModules.some((m) => m.id === id) || hasRun(id)) throw new HttpError(409, 'Il modulo è spento, ma resta in funzione fino al prossimo avvio: riavvia Wattly, poi eliminalo');
  const manifest = scanned.find((m) => m.folder === id)?.manifest;
  return { module: { id, name: manifest?.name ?? row?.name ?? id, version: manifest?.version ?? row?.version ?? '' }, folder: hasFolder(id) };
}

// ---- Riepilogo e conferma ----

interface RemovalPreview {
  module: { id: string; name: string; version: string };
  /** Il programma è ancora nella sua cartella */
  folder: boolean;
  counts: Removed['counts'];
  kept: string[];
  totals: BothTotals;
  /** Impronta di tutto ciò che si perde: la conferma vale solo se è ancora così */
  check: string;
}

export function previewRemoval(id: string): RemovalPreview {
  const found = removable(id);
  const { result: { ids, files, aside, counts, kept }, totals } = tryOut(() => removeRows(id));
  const seen = { ...found, counts, kept, totals };
  return { ...seen, check: crypto.createHash('sha256').update(JSON.stringify([seen, ids, files, aside])).digest('hex') };
}

/** `askPassword` si chiama solo quando il resto va bene. Dal controllo alla scrittura non ci sono attese: nessun'altra richiesta si infila in mezzo. */
export async function removeModule(id: string, check: string, askPassword: () => void): Promise<RemovalPreview> {
  if (importing()) throw new HttpError(409, 'È già in corso un\'importazione: riprova quando è finita');
  settleBefore();
  const seen = previewRemoval(id);
  if (seen.check !== check) throw new HttpError(409, 'I dati sono cambiati dopo il riepilogo: guardalo di nuovo, poi conferma', { code: 'RIEPILOGO_CAMBIATO' });
  askPassword();
  const saved = runBackup('prima di eliminare un modulo');
  if (!saved.ok) throw new HttpError(500, `La copia di sicurezza non è riuscita, quindi non si elimina niente: ${saved.error}`);

  const code = crypto.randomBytes(16).toString('hex');
  const note: Note = { id: code, module: id, moves: [], drop: [] };
  const inData = (p: string) => path.relative(DATA_DIR, p);
  try {
    changeTogether(note, () => {
      const { files, aside } = removeRows(id);
      for (const [i, f] of files.entries()) note.moves.push({ from: inData(f), to: tempPath(code, 'file', String(i + 1)) });
      // Uno eliminato prima con lo stesso nome non si sostituisce
      for (const { from, to } of aside) note.moves.push({ from: inData(from), to: inData(exists(to) ? path.join(path.dirname(to), `${code}_${path.basename(to)}`) : to) });
      // La cartella per ultima
      if (seen.folder) note.moves.push({ from: path.join('moduli', id), to: tempPath(code, 'modulo') });
    });
  } finally {
    // Se resta qualcosa da finire o annullare servono anche i file messi da parte: ci pensa il prossimo avvio
    if (!unsettled()) await removeTemp(code);
  }
  forgetFailure(id);
  console.log(`[Moduli] Eliminato ${id}`);
  return seen;
}
