/**
 * Che cosa si vede con i moduli accesi adesso: unico punto che lo traduce in SQL, come data-scope.ts per il selettore di portali e mandati.
 * Un portale si vede se un modulo in funzione lo legge; un fornitore portato da un modulo solo se un modulo in funzione lo porta; un documento segue
 * il suo portale o, se caricato a mano, il suo fornitore. Ciò che è inserito a mano si vede sempre. I dati nascosti restano salvi e tornano con il modulo.
 * In funzione = acceso e caricato: uno acceso ma guasto, o senza la cartella, vale come spento, e Moduli dice perché.
 */
import { sqlite } from '../../db/connection.js';
import { HttpError } from '../../middleware/auth.js';
import { activeModules, connectorOf } from '../../plugins/index.js';
import { cteExpired } from '../documents/offer-status.js';

// I moduli si caricano dopo il database: si chiede a ogni lettura, quindi le funzioni non sono deterministiche
sqlite.function('portal_read', (adapter) => (connectorOf(String(adapter)) ? 1 : 0));
/** Il modulo da cui il fornitore ha preso le regole o, se quello non funziona, un altro che porta lo stesso fornitore. */
sqlite.function('supplier_brought', (moduleId, slug) => (activeModules.some((m) => m.id === moduleId || m.plugin.suppliers?.some((s) => s.slug === slug)) ? 1 : 0));

/** Con il passare dei giorni la risposta cambia senza che nessuno scriva nel database. */
sqlite.function('cte_expired', (category, expiry) => (cteExpired(String(category), expiry === null ? null : String(expiry)) ? 1 : 0));

/** `t` = nome o alias della tabella portals. */
export const visiblePortal = (t = 'p') => `portal_read(${t}.adapter)`;

/** `t` = nome o alias della tabella suppliers. */
export const visibleSupplier = (t = 's') =>
  `(${t}.module_id IS NULL OR supplier_brought(${t}.module_id, ${t}.slug))`;

/** `t` = nome o alias della tabella modulistica_items. Un documento senza portale né fornitore del catalogo è di chi l'ha caricato. */
export const visibleDocument = (t = 'modulistica_items') => `CASE WHEN ${t}.portal_id IS NOT NULL
    THEN EXISTS (SELECT 1 FROM portals vp WHERE vp.id = ${t}.portal_id AND ${visiblePortal('vp')})
    ELSE NOT EXISTS (SELECT 1 FROM suppliers vs WHERE LOWER(vs.slug) = LOWER(${t}.supplier_slug) AND NOT (${visibleSupplier('vs')})) END`;

/**
 * Un documento che si può usare: ancora pubblicato e, se è una CTE, non scaduta. Gli altri stanno solo nello Storico di Offerte.
 * Va insieme a `visibleDocument`. Dove serve sapere che un file è stato sostituito (versione delle PDA, fonti delle regole) si guardano tutti.
 */
export const availableDocument = (t = 'modulistica_items') => `(${t}.removed_at IS NULL AND NOT cte_expired(${t}.category, ${t}.expiry_date))`;

// ---- Ciò che è nascosto si rifiuta anche a chi lo chiede per indirizzo o per numero, con lo stesso avviso ovunque ----

/** Nome del modulo come lo mostra la pagina Moduli; anche di uno tolto dalla cartella. */
const moduleName = (id: string): string => (sqlite.prepare('SELECT name FROM modules WHERE id = ?').get(id) as { name: string } | undefined)?.name || id;

interface HiddenSupplier { id: number; name: string; module: string }
type SupplierKey = 'id' | 'name' | 'slug';
const SUPPLIER_BY: Record<SupplierKey, string> = { id: 's.id = ?', name: 'LOWER(TRIM(s.name)) = LOWER(TRIM(?))', slug: 'LOWER(s.slug) = LOWER(?)' };

/** Il fornitore nascosto con questo numero, nome o slug; null se si vede o non c'è. */
export function hiddenSupplier(by: SupplierKey, value: string | number): HiddenSupplier | null {
  const r = sqlite.prepare(`SELECT s.id, s.name, s.module_id as moduleId FROM suppliers s WHERE ${SUPPLIER_BY[by]} AND NOT ${visibleSupplier('s')}`).get(value) as
    | { id: number; name: string; moduleId: string }
    | undefined;
  return r ? { id: r.id, name: r.name, module: moduleName(r.moduleId) } : null;
}

const hiddenSupplierText = (s: HiddenSupplier): string =>
  `Il fornitore «${s.name}» è del modulo «${s.module}», che è spento o non funziona: per usarlo o cambiarlo va acceso il modulo in Impostazioni → Moduli.`;

/** Rifiuta un fornitore nascosto da scegliere o da cambiare. */
export function assertSupplierVisible(by: SupplierKey, value: string | number, field?: string): void {
  const hidden = hiddenSupplier(by, value);
  if (hidden) throw new HttpError(409, hiddenSupplierText(hidden), field ? { field } : undefined);
}

/** Un fornitore scritto a mano con il nome di uno nascosto sarebbe un doppione appena il modulo torna acceso. */
export function assertNotHiddenName(name: string, field?: string): void {
  const hidden = hiddenSupplier('name', name);
  if (hidden) {
    throw new HttpError(409, `«${hidden.name}» c'è già: è un fornitore del modulo «${hidden.module}», che è spento o non funziona. Accendi il modulo in Impostazioni → Moduli invece di inserirlo di nuovo.`, field ? { field } : undefined);
  }
}

/** Rifiuta un portale che nessun modulo in funzione legge: i suoi dati restano salvi e tornano con il modulo. */
export function assertPortalVisible(portalId: number): void {
  const p = sqlite.prepare(`SELECT p.name, p.module_id as moduleId FROM portals p WHERE p.id = ? AND NOT ${visiblePortal('p')}`).get(portalId) as { name: string; moduleId: string | null } | undefined;
  if (!p) return;
  throw new HttpError(409, p.moduleId
    ? `Il portale «${p.name}» è del modulo «${moduleName(p.moduleId)}», che è spento o non funziona: per usarlo va acceso il modulo in Impostazioni → Moduli.`
    : `Nessun modulo acceso legge il portale «${p.name}»: per usarlo va acceso il suo modulo in Impostazioni → Moduli.`);
}

/** Rifiuta un documento nascosto con il suo portale o il suo fornitore. */
export function assertDocumentVisible(id: number): void {
  const d = sqlite.prepare(`SELECT d.file_name as name, COALESCE(p.module_id, s.module_id) as moduleId FROM modulistica_items d
    LEFT JOIN portals p ON p.id = d.portal_id LEFT JOIN suppliers s ON LOWER(s.slug) = LOWER(d.supplier_slug)
    WHERE d.id = ? AND NOT (${visibleDocument('d')})`).get(id) as { name: string; moduleId: string | null } | undefined;
  if (!d) return;
  throw new HttpError(409, d.moduleId
    ? `Il documento «${d.name}» è del modulo «${moduleName(d.moduleId)}», che è spento o non funziona: per aprirlo o cambiarlo va acceso il modulo in Impostazioni → Moduli.`
    : `Il documento «${d.name}» è di un modulo spento: per aprirlo o cambiarlo va acceso il modulo in Impostazioni → Moduli.`);
}
