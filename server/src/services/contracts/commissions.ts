import { sqlite } from '../../db/connection.js';
import { contractOrigin, portalRowFilter, portalRowMandate, portalRowOrigin, type Scope } from '../clients/data-scope.js';
import { visiblePortal } from '../modules/module-scope.js';
import { localDay } from '../../../../shared/src/local-day.js';

/** Il portale da cui arriva una pratica; NULL se è stata inserita in Wattly. */
export const contractPortal = (c: string) => `(SELECT pc.portal_id FROM portal_contracts pc WHERE pc.contract_id = ${c}.id ORDER BY pc.last_seen_at DESC, pc.id DESC LIMIT 1)`;

/** Il suo nome; NULL anche se il portale non è in funzione, perché allora non si nomina. */
export const contractPortalName = (c: string) => `(SELECT p.name FROM portals p WHERE p.id = ${contractPortal(c)} AND ${visiblePortal('p')})`;

/** Che cosa fornisce una riga del portale: 'luce', 'gas' o '' se tutte e due o non si sa. Se il tipo non lo dice, decide il codice POD/PDR. */
const SUPPLY = `CASE
    WHEN LOWER(pc.tipologia) LIKE '%dual%' OR (LOWER(pc.tipologia) LIKE '%gas%' AND (LOWER(pc.tipologia) LIKE '%power%' OR LOWER(pc.tipologia) LIKE '%luce%')) THEN ''
    WHEN LOWER(pc.tipologia) LIKE '%gas%' THEN 'gas'
    WHEN LOWER(pc.tipologia) LIKE '%power%' OR LOWER(pc.tipologia) LIKE '%luce%' OR LOWER(pc.tipologia) LIKE '%elettric%' OR pc.pod_pdr LIKE 'IT___E%' THEN 'luce'
    WHEN LENGTH(pc.pod_pdr) = 14 AND pc.pod_pdr NOT GLOB '*[^0-9]*' THEN 'gas'
    ELSE '' END`;

/**
 * Le righe del portale con `titolare`, l'agente di cui contano per chi vede tutto, e `conta`, se per lui la riga conta: la stessa regola per
 * gli importi, per Oggi e per Pratiche dal portale. Sono le prime parti di una WITH, fino a `lette`; `where` (su `pc`) toglie le righe prima della scelta.
 */
export const heldRows = (where = '1=1') => `
  indicate AS (
    -- indicata: la pratica della riga o, se è da controllare, quella che può essere la stessa
    SELECT pc.*, k.id as indicata, k.assigned_agent_id as seguita_da, COALESCE(k.commodity = 'DUAL', 0) as dual, ${SUPPLY} as tipo,
           CASE WHEN pc.contract_id IS NOT NULL THEN k.status END as stato_pratica, CASE WHEN pc.contract_id IS NOT NULL THEN k.file_updated_at END as file_updated_at,
           CASE WHEN pc.contract_id IS NOT NULL THEN k.commission_paid END as pagata_pratica
    FROM portal_contracts pc LEFT JOIN contracts k ON k.id = COALESCE(pc.contract_id, pc.check_contract_id)
    WHERE ${where}
  ), fornite AS (
    -- Con una riga luce e gas insieme non si può dividere: la pratica resta intera
    SELECT *, CASE WHEN dual AND NOT MAX(contract_id IS NOT NULL AND tipo = '') OVER (PARTITION BY indicata, portal_id) THEN tipo ELSE '' END as fornitura,
           -- Una fornitura già collegata e l'altra ancora da controllare: l'agente ha detto che la pratica è questa, per l'altra vale la sua riga
           contract_id IS NOT NULL OR (dual AND tipo <> '' AND MAX(contract_id IS NOT NULL) OVER (PARTITION BY indicata, portal_id, user_id)
             AND NOT MAX(contract_id IS NOT NULL) OVER (PARTITION BY indicata, portal_id, user_id, tipo)) as sua
    FROM indicate
  ), scelte AS (
    SELECT *, CASE WHEN contract_id IS NULL THEN user_id ELSE FIRST_VALUE(user_id) OVER (PARTITION BY indicata, portal_id, sua, fornitura
             ORDER BY user_id = seguita_da DESC, last_seen_at DESC, id DESC) END as titolare,
           MAX(last_seen_at) OVER (PARTITION BY contract_id, user_id) as letta,
           -- Righe passate con il portafoglio: quella con il codice di prima, sparita prima che arrivasse la nuova, non si somma. Uno storno resta
           contract_id IS NOT NULL AND pod_pdr IS NOT NULL AND COALESCE(portal_group(stato), '') <> 'storno' AND last_seen_at < FIRST_VALUE(first_seen_at) OVER (
             PARTITION BY contract_id, portal_id, user_id, pod_pdr, LOWER(tipologia) ORDER BY last_seen_at DESC, id DESC) as sostituita
    FROM fornite
  ), lette AS (
    SELECT *, user_id = titolare AND NOT sostituita as conta FROM scelte
  )`;

/**
 * Vero se una riga di `lette` è una KO da gestire: firmata negli ultimi 120 giorni o cambiata negli ultimi 7, KO o stornata senza pratica (con la
 * pratica, quella è già KO). La stessa regola per Oggi, per il menu e per Pratiche dal portale, che così danno lo stesso numero. Una pratica conta una
 * volta e un codice sostituito mai; con `agentId` si guardano solo le righe di quell'agente.
 */
export const koToHandle = (agentId: number | null, t: string) => `((portal_group(${t}.stato) = 'ko' OR (portal_group(${t}.stato) = 'storno' AND ${t}.contract_id IS NULL))
  AND (COALESCE(${t}.data_contratto, '') >= '${localDay(-120)}' OR COALESCE(${t}.status_changed_at, '') >= '${new Date(Date.now() - 7 * 86400000).toISOString()}')
  AND ${t}.user_id = ${agentId === null ? `${t}.titolare` : Number(agentId)} AND NOT ${t}.sostituita)`;

/**
 * Righe con provvigione: quelle del portale, le pratiche dei mandati senza portale (D5) o di un portale che nessun
 * modulo acceso legge, e quelle senza mandato con un importo scritto a mano.
 * Le usano sia i totali sia la divisione per agenzia di Provvigioni → Riepilogo, che così mostrano le stesse cifre.
 * Vale il dato più recente: una pratica aggiornata da file dopo l'ultima lettura delle sue righe del portale conta al
 * loro posto; una senza righe conta anche con il modulo acceso, finché il portale non viene letto di nuovo.
 * Una pratica non si conta mai due volte; le bozze sono escluse, e così le pratiche chiuse o superate mai pagate:
 * quell'importo non arriverà più.
 * Uno storno conta per la parte ripresa, sempre positiva anche se il portale la scrive negativa; ciò che era stato pagato in più resta pagato.
 * Senza un importo è tutto il pagato. Una pratica segnata stornata conta con importo e data suoi, al posto delle sue righe del portale.
 * Fa eccezione una luce e gas con la riga di tutte e due le forniture, se almeno una è stornata o KO: ogni riga conta da sé, perché una può essere
 * ripresa e l'altra pagata. Chiuse tutte e due, vale però l'importo corretto a mano sulla pratica (diverso da quelli che si ricavano dalle righe).
 * Dopo un cambio di agente una pratica può avere le righe di più agenti dello stesso portale: per chi vede tutto conta solo quella
 * dell'agente che la segue oggi o, se non ne ha, quella letta per ultima; le righe di uno stesso agente contano tutte. In una pratica
 * luce e gas si sceglie per la luce e per il gas, non per POD/PDR: un codice corretto dal portale è sempre la stessa fornitura.
 * Con `agentId` si guardano solo le righe di quell'agente: chi ha passato il cliente continua a vedere quanto gli paga il suo portale, anche se
 * la pratica è poi stornata al nuovo agente.
 * Una riga da controllare è quasi certamente la pratica indicata: non conta se quella ha già un importo pagato o in arrivo nello stesso
 * elenco, per la stessa fornitura. Se è KO, stornata o senza importo la riga è l'unica cifra, e conta.
 * Gli importi sono al centesimo già qui, così le somme delle parti danno sempre il totale.
 */
export const commissionRows = (agentId: number | null) => `
  WITH ${heldRows()}, da_file AS (
    SELECT contract_id as id FROM lette
    WHERE file_updated_at IS NOT NULL AND stato_pratica <> 'BOZZA' AND user_id = titolare
    GROUP BY contract_id HAVING MAX(file_updated_at) > MAX(last_seen_at)
  ), pagate_prima AS (
    -- Quanto pagava una riga prima dello storno. Se non è scritto lì e la riga è l'unica della pratica, lo dice la pratica
    SELECT *, portal_group(stato) as gruppo, NULLIF(ABS(ROUND(provvigione, 2)), 0) as scritto,
           ROUND(COALESCE(paid_before_reversal, CASE WHEN COUNT(*) OVER (PARTITION BY contract_id) = 1 THEN pagata_pratica END), 2) as prima
    FROM lette
  ), cifre AS (
    SELECT *, COALESCE(scritto, prima) as ripreso FROM pagate_prima
  ), a_righe AS (
    -- Luce e gas segnata stornata, con le due righe e una almeno stornata o KO: conta ogni riga. Vale invece la pratica se una fornitura è ancora viva
    -- ma qualcuno l'ha messa KO dopo l'ultima lettura o se, chiuse tutte e due, ha un importo che le righe non danno: è scritto a mano
    SELECT c.id FROM contracts c JOIN (
      SELECT contract_id, MIN(COALESCE(gruppo IN ('ko', 'storno'), 0)) as chiusa, MAX(gruppo = 'storno' AND ripreso IS NULL) as senza_importo
      FROM cifre WHERE conta AND contract_id IS NOT NULL AND fornitura <> ''
      GROUP BY contract_id HAVING COUNT(DISTINCT fornitura) = 2 AND MAX(COALESCE(gruppo IN ('ko', 'storno'), 0))
    ) d ON d.contract_id = c.id
    WHERE c.commission_reversed IS NOT NULL AND CASE WHEN NOT d.chiusa THEN c.status <> 'KO' OR COALESCE(c.updated_at <= c.portal_synced_at, 1)
      ELSE NOT COALESCE(d.senza_importo, 0) AND (
        ROUND(c.commission_reversed, 2) IN (ROUND(COALESCE(c.commission_paid, 0), 2), ROUND(COALESCE(c.commission_expected, 0), 2))
          OR EXISTS (SELECT 1 FROM cifre r WHERE r.contract_id = c.id GROUP BY r.user_id
            HAVING ROUND(c.commission_reversed, 2) IN (MIN(r.scritto), MAX(r.scritto), ROUND(SUM(r.scritto), 2)))) END
  ), stornate AS (
    -- pagata: di chi la segue, quando la pratica può avere quello di un altro agente o di una sola delle due forniture
    SELECT c.id, ABS(ROUND(c.commission_reversed, 2)) as ripreso, ROUND(CASE WHEN x.contract_id IS NULL THEN c.commission_paid ELSE x.prima END, 2) as pagata
    FROM contracts c LEFT JOIN (
      SELECT contract_id, SUM(CASE WHEN conta THEN paid_before_reversal END) as prima FROM cifre WHERE contract_id IS NOT NULL
      GROUP BY contract_id HAVING MAX(conta AND gruppo = 'storno') AND (COUNT(DISTINCT user_id) > 1 OR COUNT(DISTINCT fornitura) > 1)
    ) x ON x.contract_id = c.id
    WHERE c.commission_reversed IS NOT NULL AND c.status <> 'BOZZA' AND (c.id IN (SELECT id FROM da_file) OR c.id NOT IN (SELECT id FROM a_righe))
  ), parti AS (
    -- Uno storno di una parte fa due cifre: la parte ripresa e il resto, che è ancora pagato
    SELECT 0 as resto UNION ALL SELECT 1
  ), tutte AS (
    SELECT user_id, gestore, ragione_sociale as cliente, stato,
           CASE WHEN resto THEN ROUND(prima - ripreso, 2) WHEN gruppo = 'storno' THEN ripreso ELSE ROUND(provvigione, 2) END as importo,
           -- Per uno storno conta il giorno in cui lo stato è cambiato; la data di pagamento è quella di prima
           CASE WHEN gruppo = 'storno' AND NOT resto THEN COALESCE(date(status_changed_at, 'localtime'), data_pagamento) ELSE data_pagamento END as data_pagamento,
           CASE WHEN resto THEN 'pagato' ELSE gruppo END as gruppo, ${portalRowOrigin('cifre')} as origine, contract_id as pratica,
           CASE WHEN contract_id IS NULL THEN indicata END as da_controllare, fornitura, ${portalRowMandate('cifre')} as mandato, portal_id as da_portale
    FROM cifre JOIN parti ON NOT resto OR (gruppo = 'storno' AND prima > ripreso)
    WHERE ${agentId === null ? 'user_id = titolare' : `user_id = ${Number(agentId)}`} AND NOT sostituita
      AND (contract_id IS NULL OR ((${agentId === null ? '' : `seguita_da <> ${Number(agentId)} OR `}contract_id NOT IN (SELECT id FROM stornate))
        AND CASE WHEN user_id = titolare THEN contract_id NOT IN (SELECT id FROM da_file)
          ELSE stato_pratica = 'BOZZA' OR COALESCE(file_updated_at, '') <= letta END))
    UNION ALL
    SELECT c.assigned_agent_id, c.supplier_name, (SELECT cl.display_name FROM clients cl WHERE cl.id = c.client_id), NULL,
           ROUND(CASE WHEN resto THEN s.pagata - s.ripreso WHEN s.id IS NOT NULL THEN s.ripreso
                WHEN c.status = 'PAGATO' THEN COALESCE(c.commission_paid, c.commission_expected)
                WHEN c.status <> 'KO' AND c.commission_paid > 0 THEN c.commission_paid
                ELSE c.commission_expected END, 2),
           CASE WHEN s.id IS NOT NULL AND NOT resto THEN c.reversal_date ELSE c.payment_date END,
           CASE WHEN resto THEN 'pagato' WHEN s.id IS NOT NULL THEN 'storno'
                WHEN c.status = 'KO' THEN 'ko'
                WHEN c.status = 'PAGATO' OR c.commission_paid > 0 THEN 'pagato'
                WHEN c.status = 'DA_FATTURARE' THEN 'fatturare'
                ELSE 'lavorazione' END, ${contractOrigin('c')}, c.id, NULL, '', c.mandate_id, ${contractPortal('c')}
    FROM contracts c
    LEFT JOIN stornate s ON s.id = c.id
    JOIN parti ON NOT resto OR s.pagata > s.ripreso
    LEFT JOIN agent_mandates m ON m.id = c.mandate_id
    LEFT JOIN agencies a ON a.id = m.agency_id
    LEFT JOIN portals p ON p.id = a.portal_id
    WHERE c.status <> 'BOZZA'${agentId === null ? '' : ` AND c.assigned_agent_id = ${Number(agentId)}`} AND (s.id IS NOT NULL OR (
      c.commission_reversed IS NULL AND NOT (c.status IN ('CHIUSO', 'SUPERATO') AND COALESCE(c.commission_paid, 0) <= 0)
        AND (m.id IS NOT NULL OR c.commission_paid IS NOT NULL OR c.commission_expected IS NOT NULL)
        AND (c.id IN (SELECT id FROM da_file)
          OR (NOT EXISTS (SELECT 1 FROM portal_contracts pc WHERE pc.contract_id = c.id)
            AND (p.id IS NULL OR NOT ${visiblePortal('p')}
              -- Modulo riacceso: il file vale finché il portale non è stato letto di nuovo per l'agente della pratica
              OR c.file_updated_at > COALESCE((SELECT MAX(pc.last_seen_at) FROM portal_contracts pc WHERE pc.user_id = c.assigned_agent_id AND pc.portal_id = p.id), ''))))))
  ), con_importo AS (
    SELECT DISTINCT pratica, fornitura FROM tutte WHERE pratica IS NOT NULL AND gruppo IN ('pagato', 'fatturare', 'lavorazione') AND importo <> 0
  ), righe AS (
    -- Fornitura '': tutta la pratica, da una parte o dall'altra. Un solo riferimento a con_importo: ognuno rifarebbe l'analisi di tutto quanto sopra
    SELECT * FROM tutte t WHERE da_controllare IS NULL
      OR NOT EXISTS (SELECT 1 FROM con_importo k WHERE k.pratica = t.da_controllare AND (t.fornitura = '' OR k.fornitura IN ('', t.fornitura)))
  )`;

/** Le cifre divise per chi ha portato la pratica: il portale da cui arriva o, senza, chi l'ha inserita in Wattly. */
export function commissionsBySource(agentId: number | null, scope: Scope = null) {
  return sqlite
    .prepare(
      `${commissionRows(agentId)}
       SELECT da_portale IS NOT NULL as fromPortal, p.name as portal, COUNT(*) as rows, ROUND(TOTAL(importo) FILTER (WHERE gruppo = 'pagato'), 2) as paid, ROUND(TOTAL(importo) FILTER (WHERE gruppo = 'fatturare'), 2) as toInvoice,
         ROUND(TOTAL(importo) FILTER (WHERE gruppo = 'lavorazione'), 2) as inProgress, ROUND(TOTAL(importo) FILTER (WHERE gruppo = 'storno'), 2) as reversed
       FROM righe LEFT JOIN portals p ON p.id = da_portale AND ${visiblePortal('p')} WHERE gruppo IS NOT NULL${commissionFilter(scope)}
       GROUP BY da_portale ORDER BY fromPortal, p.name`
    )
    .all() as unknown as Array<{ fromPortal: number; portal: string | null; rows: number; paid: number; toInvoice: number; inProgress: number; reversed: number }>;
}

/**
 * Pratiche con un importo che i totali lasciano fuori: inserite a mano su un mandato il cui portale si legge, e che il portale non ha (ancora) mostrato.
 * Sono le uniche: bozze e pratiche chiuse mai pagate non aspettano più niente.
 */
export function uncountedContracts(agentId: number | null, scope: Scope = null) {
  return sqlite
    .prepare(
      `${commissionRows(agentId)}
       SELECT c.id, c.client_id as clientId, cl.display_name as clientName, c.supplier_name as supplierName, p.name as portal,
         ROUND(CASE WHEN c.commission_paid > 0 THEN c.commission_paid ELSE COALESCE(c.commission_expected, 0) END, 2) as amount
       FROM contracts c JOIN clients cl ON cl.id = c.client_id JOIN agent_mandates m ON m.id = c.mandate_id JOIN agencies a ON a.id = m.agency_id JOIN portals p ON p.id = a.portal_id
       WHERE ${visiblePortal('p')} AND c.status NOT IN ('BOZZA', 'KO') AND NOT (c.status IN ('CHIUSO', 'SUPERATO') AND COALESCE(c.commission_paid, 0) <= 0)
         AND (c.commission_paid > 0 OR c.commission_expected > 0)${agentId === null ? '' : ` AND c.assigned_agent_id = ${Number(agentId)}`}${scope ? ` AND ${contractOrigin('c')} = '${scope}'` : ''}
         AND NOT EXISTS (SELECT 1 FROM portal_contracts pc WHERE pc.contract_id = c.id) AND c.id NOT IN (SELECT pratica FROM tutte WHERE pratica IS NOT NULL)
       ORDER BY c.sign_date DESC, c.id DESC`
    )
    .all() as unknown as Array<{ id: number; clientId: number; clientName: string; supplierName: string; portal: string; amount: number }>;
}

/** Filtro sulle `righe` per il portale o mandato scelto. */
export const commissionFilter = (scope: Scope) => (scope ? ` AND origine = '${scope}'` : '');

interface ReversedFigures { paid: number; expected: number; reversed: number; date: string | null }
/** Le pratiche con uno storno e le loro cifre, le stesse di Provvigioni: servono a Contratti e alle esportazioni, che elencano le pratiche. */
export function reversedContracts(agentId: number | null): Map<number, ReversedFigures> {
  const rows = sqlite
    .prepare(
      `${commissionRows(agentId)}
       SELECT pratica, ROUND(TOTAL(importo) FILTER (WHERE gruppo = 'pagato'), 2) as paid, ROUND(TOTAL(importo) FILTER (WHERE gruppo IN ('fatturare', 'lavorazione')), 2) as expected,
         ROUND(TOTAL(importo) FILTER (WHERE gruppo = 'storno'), 2) as reversed, MAX(data_pagamento) FILTER (WHERE gruppo = 'storno') as date
       FROM righe WHERE pratica IS NOT NULL GROUP BY pratica HAVING MAX(gruppo = 'storno')`
    )
    .all() as unknown as Array<ReversedFigures & { pratica: number }>;
  return new Map(rows.map(({ pratica, ...figures }) => [pratica, figures]));
}

/** Pagato, in arrivo (da fatturare + in lavorazione) e stornato, in totale. */
export function commissionSummary(agentId: number | null, scope: Scope = null): { paid: number; expected: number; reversed: number } {
  return sqlite
    .prepare(
      `${commissionRows(agentId)}
       SELECT TOTAL(importo) FILTER (WHERE gruppo = 'pagato') as paid, TOTAL(importo) FILTER (WHERE gruppo IN ('fatturare', 'lavorazione')) as expected,
         TOTAL(importo) FILTER (WHERE gruppo = 'storno') as reversed
       FROM righe WHERE 1=1${commissionFilter(scope)}`
    )
    .get() as { paid: number; expected: number; reversed: number };
}

/** Nome da mostrare per un fornitore: il portale può scriverlo in modo diverso dal catalogo, e vale il nome più usato sulle pratiche collegate. */
function supplierNames(): (written: string | null) => string {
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
  return (written) => names.get(written) || written || '';
}

const FIGURES = { pagato: 'paid', fatturare: 'toInvoice', lavorazione: 'inProgress', ko: 'ko', storno: 'reversed' } as const;
export interface CommissionFigure { amount: number; rows: number }
/** `contracts`: pratiche in archivio, come in Pratiche → Elenco; gli importi hanno le loro righe, che possono essere anche del solo portale. */
type AffiliationFigures = Record<Exclude<(typeof FIGURES)[keyof typeof FIGURES], 'reversed'>, CommissionFigure>
  & { contracts: number; reversed: CommissionFigure & { last: string | null } };
interface SupplierFigures { name: string; figures: AffiliationFigures }
/** `id` null: righe e pratiche di quella provenienza senza un mandato dell'agente. */
export interface MandateFigures { id: number | null; figures: AffiliationFigures; suppliers: SupplierFigures[] }

const noFigures = (): AffiliationFigures => {
  const zero = () => ({ amount: 0, rows: 0 });
  return { contracts: 0, paid: zero(), toInvoice: zero(), inProgress: zero(), ko: zero(), reversed: { ...zero(), last: null } };
};
/** Aggiunge in centesimi interi: con i decimali un totale potrebbe differire dalle sue parti. */
function addFigure(to: AffiliationFigures, group: keyof typeof FIGURES, cents: number, rows: number, last: string | null): void {
  const f = to[FIGURES[group]];
  f.amount = (Math.round(f.amount * 100) + cents) / 100;
  f.rows += rows;
  if (group === 'storno' && last && (!to.reversed.last || last > to.reversed.last)) to.reversed.last = last;
}

/**
 * Le cifre di Provvigioni, Agenzie e Riepilogo per ogni provenienza, divise per mandato e poi per fornitore: ogni livello è la somma di quello sotto.
 * `total` si legge a parte, senza guardare la divisione: non è la somma delle altre.
 */
export function affiliationFigures(agentId: number | null): { total: AffiliationFigures; of: (key: string) => AffiliationFigures; mandates: (key: string) => MandateFigures[] } {
  const args = agentId === null ? [] : [agentId];
  const mine = agentId === null ? '1=1' : 'c.assigned_agent_id = ?';
  type Row = { k: string; m: number | null; s: string | null; gruppo: keyof typeof FIGURES; n: number; cents: number; last: string | null };
  const read = (divided: boolean) => ({
    amounts: sqlite
      .prepare(`${commissionRows(agentId)} SELECT ${divided ? 'origine as k, mandato as m, gestore as s' : "'' as k, NULL as m, NULL as s"}, gruppo, COUNT(*) as n, SUM(CAST(ROUND(COALESCE(importo, 0) * 100) AS INTEGER)) as cents, MAX(data_pagamento) as last
        FROM righe WHERE gruppo IS NOT NULL GROUP BY 1, 2, 3, 4`)
      .all() as unknown as Row[],
    contracts: sqlite
      .prepare(`SELECT ${divided ? `${contractOrigin('c')} as k, c.mandate_id as m, COALESCE(s.name, c.supplier_name) as s` : "'' as k, NULL as m, NULL as s"}, COUNT(*) as n
        FROM contracts c LEFT JOIN suppliers s ON s.id = c.supplier_id WHERE ${mine} GROUP BY 1, 2, 3`)
      .all(...args) as unknown as Array<Pick<Row, 'k' | 'm' | 's' | 'n'>>
  });

  const total = noFigures();
  const whole = read(false);
  for (const r of whole.amounts) addFigure(total, r.gruppo, r.cents, r.n, r.last);
  for (const r of whole.contracts) total.contracts += r.n;

  const nameOf = supplierNames();
  const origins = new Map<string, { figures: AffiliationFigures; mandates: Map<number | null, { figures: AffiliationFigures; suppliers: Map<string, AffiliationFigures> }> }>();
  const get = <K, V>(map: Map<K, V>, key: K, make: () => V): V => { if (!map.has(key)) map.set(key, make()); return map.get(key)!; };
  /** Le cifre da aggiornare per una riga: provenienza, mandato e fornitore. */
  const levels = (r: Pick<Row, 'k' | 'm' | 's'>): AffiliationFigures[] => {
    const origin = get(origins, r.k, () => ({ figures: noFigures(), mandates: new Map() }));
    const mandate = get(origin.mandates, r.k === 'none' ? null : r.m, () => ({ figures: noFigures(), suppliers: new Map() }));
    return [origin.figures, mandate.figures, get(mandate.suppliers, nameOf(r.s), noFigures)];
  };
  const parts = read(true);
  for (const r of parts.amounts) for (const f of levels(r)) addFigure(f, r.gruppo, r.cents, r.n, r.last);
  for (const r of parts.contracts) for (const f of levels(r)) f.contracts += r.n;
  return {
    total,
    of: (key) => origins.get(key)?.figures ?? noFigures(),
    mandates: (key) => [...(origins.get(key)?.mandates ?? [])].map(([id, m]) => ({ id, figures: m.figures, suppliers: [...m.suppliers].map(([name, figures]) => ({ name, figures })) }))
  };
}

interface PortalTotals {
  portale: string; importo: number; contratti: number;
  energiaImporto: number; energia: number; luce: number; gas: number;
  ridImporto: number; rid: number; altroImporto: number; altro: number;
  dal: string | null; al: string | null; archivioImporto: number; archivio: number;
}

/**
 * Totali contati come nella dashboard del portale, per confrontarli a colpo d'occhio: pagato + da fatturare insieme,
 * senza KO né storni, e con l'archivio (contratti più vecchi, che la dashboard non conta) a parte.
 */
export function portalTotals(agentId: number | null, scope: Scope = null): PortalTotals[] {
  return sqlite
    .prepare(
      `WITH r AS (
         SELECT p.name as portale, pc.portal_id, ROUND(COALESCE(pc.provvigione, 0), 2) as importo, pc.data_contratto,
           LOWER(COALESCE(pc.source_page, '')) LIKE '%archiv%' as arch,
           CASE WHEN portal_is_pay(pc.tipologia) THEN 'rid'
                WHEN LOWER(pc.tipologia) LIKE '%gas%' THEN 'gas'
                WHEN LOWER(pc.tipologia) LIKE '%power%' OR LOWER(pc.tipologia) LIKE '%luce%' THEN 'luce'
                ELSE 'altro' END as tipo
         FROM portal_contracts pc JOIN portals p ON p.id = pc.portal_id
         WHERE COALESCE(portal_group(pc.stato), '') NOT IN ('ko', 'storno') ${agentId === null ? '' : 'AND pc.user_id = ?'}${portalRowFilter(scope)} AND ${visiblePortal('p')}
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
