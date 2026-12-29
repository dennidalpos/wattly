/**
 * Che cosa si vede con i moduli accesi adesso: unico punto che lo traduce in SQL, come data-scope.ts per il selettore di portali e mandati.
 * Un portale si vede se un modulo in funzione lo legge; un fornitore portato da un modulo solo se un modulo in funzione lo porta; un documento segue
 * il suo portale o, se caricato a mano, il suo fornitore. Ciò che è inserito a mano si vede sempre. I dati nascosti restano salvi e tornano con il modulo.
 * In funzione = acceso e caricato: uno acceso ma guasto, o senza la cartella, vale come spento, e Moduli dice perché.
 */
import { sqlite } from '../../db/connection.js';
import { activeModules, connectorOf } from '../../plugins/index.js';

// I moduli si caricano dopo il database: si chiede a ogni lettura, quindi le funzioni non sono deterministiche
sqlite.function('portal_read', (adapter) => (connectorOf(String(adapter)) ? 1 : 0));
/** Il modulo da cui il fornitore ha preso le regole o, se quello non funziona, un altro che porta lo stesso fornitore. */
sqlite.function('supplier_brought', (moduleId, slug) => (activeModules.some((m) => m.id === moduleId || m.plugin.suppliers?.some((s) => s.slug === slug)) ? 1 : 0));

/** `t` = nome o alias della tabella portals. */
export const visiblePortal = (t = 'p') => `portal_read(${t}.adapter)`;

/** `t` = nome o alias della tabella suppliers. */
export const visibleSupplier = (t = 's') =>
  `NOT EXISTS (SELECT 1 FROM supplier_module_rules vo WHERE vo.supplier_id = ${t}.id AND NOT supplier_brought(vo.module_id, ${t}.slug))`;

/** `t` = nome o alias della tabella modulistica_items. Un documento senza portale né fornitore del catalogo è di chi l'ha caricato. */
export const visibleDocument = (t = 'modulistica_items') => `CASE WHEN ${t}.portal_id IS NOT NULL
    THEN EXISTS (SELECT 1 FROM portals vp WHERE vp.id = ${t}.portal_id AND ${visiblePortal('vp')})
    ELSE NOT EXISTS (SELECT 1 FROM suppliers vs WHERE LOWER(vs.slug) = LOWER(${t}.supplier_slug) AND NOT (${visibleSupplier('vs')})) END`;
