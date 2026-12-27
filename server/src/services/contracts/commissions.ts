import { sqlite } from '../../db/connection.js';
import { contractOrigin, portalRowFilter, portalRowOrigin, type Scope } from '../clients/data-scope.js';

/**
 * Righe con provvigione: quelle del portale, le pratiche dei mandati senza portale (D5) e quelle senza mandato
 * con un importo scritto a mano.
 * Le usano sia Provvigioni → Importi sia Pratiche → Riepilogo, che così mostrano le stesse cifre.
 * Una pratica già presente tra le righe del portale non si conta due volte; le bozze sono escluse, e così le pratiche
 * chiuse o superate mai pagate: quell'importo non arriverà più.
 * Gli importi sono al centesimo già qui, così le somme delle parti danno sempre il totale.
 */
export const COMMISSION_ROWS = `
  WITH righe AS (
    SELECT user_id, gestore, ROUND(provvigione, 2) as importo, data_pagamento,
           CASE WHEN stato IS NULL THEN NULL
                WHEN LOWER(stato) LIKE 'ko%' THEN 'ko'
                WHEN LOWER(stato) LIKE '%pagat%' THEN 'pagato'
                WHEN LOWER(stato) LIKE '%fattur%' THEN 'fatturare'
                ELSE 'lavorazione' END as gruppo, ${portalRowOrigin('portal_contracts')} as origine
    FROM portal_contracts
    UNION ALL
    SELECT c.assigned_agent_id, c.supplier_name,
           ROUND(CASE WHEN c.status = 'PAGATO' THEN COALESCE(c.commission_paid, c.commission_expected)
                WHEN c.status <> 'KO' AND c.commission_paid > 0 THEN c.commission_paid
                ELSE c.commission_expected END, 2),
           c.payment_date,
           CASE WHEN c.status = 'KO' THEN 'ko'
                WHEN c.status = 'PAGATO' OR c.commission_paid > 0 THEN 'pagato'
                WHEN c.status = 'DA_FATTURARE' THEN 'fatturare'
                ELSE 'lavorazione' END, ${contractOrigin('c')}
    FROM contracts c
    LEFT JOIN agent_mandates m ON m.id = c.mandate_id
    LEFT JOIN agencies a ON a.id = m.agency_id
    LEFT JOIN portals p ON p.id = a.portal_id
    WHERE (p.id IS NULL OR p.adapter = 'solo-link') AND c.status <> 'BOZZA'
      AND NOT (c.status IN ('CHIUSO', 'SUPERATO') AND COALESCE(c.commission_paid, 0) <= 0)
      AND (m.id IS NOT NULL OR c.commission_paid IS NOT NULL OR c.commission_expected IS NOT NULL)
      AND NOT EXISTS (SELECT 1 FROM portal_contracts pc WHERE pc.contract_id = c.id)
  )`;

/** Filtro sulle `righe` per il portale o mandato scelto. */
export const commissionFilter = (scope: Scope) => (scope ? ` AND origine = '${scope}'` : '');

/** Pagato e in arrivo (da fatturare + in lavorazione), in totale e per fornitore, per il Riepilogo. */
export function commissionSummary(agentId: number | null, scope: Scope = null): { paid: number; expected: number; paidBySupplier: Map<string, number> } {
  const rows = sqlite
    .prepare(
      `${COMMISSION_ROWS}
       SELECT gestore, SUM(CASE WHEN gruppo = 'pagato' THEN importo END) as pagate,
         SUM(CASE WHEN gruppo IN ('fatturare', 'lavorazione') THEN importo END) as attese
       FROM righe WHERE ${agentId === null ? '1=1' : 'user_id = ?'}${commissionFilter(scope)} GROUP BY gestore`
    )
    .all(...(agentId === null ? [] : [agentId])) as Array<{ gestore: string | null; pagate: number | null; attese: number | null }>;
  // Il portale può scrivere il fornitore in modo diverso dal catalogo: vale il nome più usato sulle pratiche collegate
  const names = new Map((sqlite
    .prepare(
      `SELECT da, nome FROM (
         SELECT pc.gestore as da, COALESCE(s.name, c.supplier_name) as nome, COUNT(*) as n
         FROM portal_contracts pc JOIN contracts c ON c.id = pc.contract_id LEFT JOIN suppliers s ON s.id = c.supplier_id GROUP BY 1, 2
         UNION ALL
         SELECT c.supplier_name, s.name, COUNT(*) FROM contracts c JOIN suppliers s ON s.id = c.supplier_id GROUP BY 1, 2
       ) ORDER BY n`
    )
    .all() as Array<{ da: string | null; nome: string }>).map((r) => [r.da, r.nome]));
  const paidBySupplier = new Map<string, number>();
  let paid = 0;
  let expected = 0;
  for (const r of rows) {
    paid += r.pagate || 0;
    expected += r.attese || 0;
    const name = names.get(r.gestore) || r.gestore || '';
    paidBySupplier.set(name, (paidBySupplier.get(name) || 0) + (r.pagate || 0));
  }
  return { paid, expected, paidBySupplier };
}

const FIGURES = { pagato: 'paid', fatturare: 'toInvoice', lavorazione: 'inProgress', ko: 'ko' } as const;
export interface CommissionFigure { amount: number; rows: number }
/** `contracts`: pratiche in archivio, come in Pratiche → Contratti; gli importi hanno le loro righe, che possono essere anche del solo portale. */
export type AffiliationFigures = Record<(typeof FIGURES)[keyof typeof FIGURES], CommissionFigure> & { contracts: number };

/** Le cifre di Provvigioni e Riepilogo per ogni provenienza. `total` si legge a parte, senza guardare la provenienza: non è la somma delle altre. */
export function affiliationFigures(agentId: number | null): { total: AffiliationFigures; of: (key: string) => AffiliationFigures } {
  const args = agentId === null ? [] : [agentId];
  const mine = (column: string) => (agentId === null ? '1=1' : `${column} = ?`);
  const read = (byOrigin: boolean) => {
    const out = new Map<string, AffiliationFigures>();
    const at = (key: string) => {
      const zero = () => ({ amount: 0, rows: 0 });
      if (!out.has(key)) out.set(key, { contracts: 0, paid: zero(), toInvoice: zero(), inProgress: zero(), ko: zero() });
      return out.get(key)!;
    };
    const origin = (column: string) => (byOrigin ? column : "''");
    // Somme in centesimi interi: con i decimali del database un totale potrebbe differire dalle sue parti
    const amounts = sqlite
      .prepare(`${COMMISSION_ROWS} SELECT ${origin('origine')} as k, gruppo, COUNT(*) as n, SUM(CAST(ROUND(COALESCE(importo, 0) * 100) AS INTEGER)) as cents
        FROM righe WHERE ${mine('user_id')} AND gruppo IS NOT NULL GROUP BY 1, 2`)
      .all(...args) as Array<{ k: string; gruppo: keyof typeof FIGURES; n: number; cents: number }>;
    for (const r of amounts) at(r.k)[FIGURES[r.gruppo]] = { amount: r.cents / 100, rows: r.n };
    const contracts = sqlite.prepare(`SELECT ${origin(contractOrigin('c'))} as k, COUNT(*) as n FROM contracts c WHERE ${mine('c.assigned_agent_id')} GROUP BY 1`).all(...args) as Array<{ k: string; n: number }>;
    for (const r of contracts) at(r.k).contracts = r.n;
    return at;
  };
  return { total: read(false)(''), of: read(true) };
}

export interface PortalTotals {
  portale: string; importo: number; contratti: number;
  energiaImporto: number; energia: number; luce: number; gas: number;
  ridImporto: number; rid: number; altroImporto: number; altro: number;
  dal: string | null; al: string | null; archivioImporto: number; archivio: number;
}

/**
 * Totali contati come nella dashboard del portale, per confrontarli a colpo d'occhio: pagato + da fatturare insieme,
 * senza KO, e con l'archivio (contratti più vecchi, che la dashboard non conta) a parte.
 */
export function portalTotals(agentId: number | null, scope: Scope = null): PortalTotals[] {
  return sqlite
    .prepare(
      `WITH r AS (
         SELECT p.name as portale, pc.portal_id, ROUND(COALESCE(pc.provvigione, 0), 2) as importo, pc.data_contratto,
           LOWER(COALESCE(pc.source_page, '')) LIKE '%archiv%' as arch,
           -- «rid» solo come parola intera: «Ibrido» non è una domiciliazione
           CASE WHEN LOWER(pc.tipologia) LIKE '%pay%' OR ' ' || LOWER(pc.tipologia) || ' ' GLOB '*[^a-z0-9]rid[^a-z0-9]*' THEN 'rid'
                WHEN LOWER(pc.tipologia) LIKE '%gas%' THEN 'gas'
                WHEN LOWER(pc.tipologia) LIKE '%power%' OR LOWER(pc.tipologia) LIKE '%luce%' THEN 'luce'
                ELSE 'altro' END as tipo
         FROM portal_contracts pc JOIN portals p ON p.id = pc.portal_id
         WHERE LOWER(COALESCE(pc.stato, '')) NOT LIKE 'ko%' ${agentId === null ? '' : 'AND pc.user_id = ?'}${portalRowFilter(scope)}
       )
       SELECT portale, ROUND(TOTAL(importo) FILTER (WHERE NOT arch), 2) as importo, COUNT(*) FILTER (WHERE NOT arch) as contratti,
         ROUND(TOTAL(importo) FILTER (WHERE NOT arch AND tipo IN ('luce', 'gas')), 2) as energiaImporto,
         COUNT(*) FILTER (WHERE NOT arch AND tipo IN ('luce', 'gas')) as energia,
         COUNT(*) FILTER (WHERE NOT arch AND tipo = 'luce') as luce, COUNT(*) FILTER (WHERE NOT arch AND tipo = 'gas') as gas,
         ROUND(TOTAL(importo) FILTER (WHERE NOT arch AND tipo = 'rid'), 2) as ridImporto, COUNT(*) FILTER (WHERE NOT arch AND tipo = 'rid') as rid,
         ROUND(TOTAL(importo) FILTER (WHERE NOT arch AND tipo = 'altro'), 2) as altroImporto, COUNT(*) FILTER (WHERE NOT arch AND tipo = 'altro') as altro,
         MIN(data_contratto) FILTER (WHERE NOT arch) as dal, MAX(data_contratto) FILTER (WHERE NOT arch) as al,
         ROUND(TOTAL(importo) FILTER (WHERE arch), 2) as archivioImporto, COUNT(*) FILTER (WHERE arch) as archivio
       FROM r GROUP BY portal_id ORDER BY portale`
    )
    .all(...(agentId === null ? [] : [agentId])) as unknown as PortalTotals[];
}
