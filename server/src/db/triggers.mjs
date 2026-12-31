/**
 * Regole scritte nel database, con la versione che le ha introdotte. Le usa anche il ripristino di una copia (restore-worker.mjs), che toglie
 * tutte quelle che trova e rimette solo queste: una regola aggiunta da altri potrebbe annullare ciò che Wattly scrive.
 * Una copia riceve, in ordine, quelle della sua versione e di quelle prima: chi ne cambia una la aggiunge in fondo, con il DROP di quella di prima.
 * JavaScript puro: ripristina_backup.ps1 le legge anche dai sorgenti non compilati.
 */

/**
 * Giorno (AAAA-MM-GG, ora del PC) da cui una pratica è nel suo stato quando nessuno l'ha scritto: la firma, se c'è e non è futura, altrimenti la
 * creazione. Vale per una pratica nuova e per quelle già in archivio (aggiornamento 35).
 */
export const statusStart = (t) => `COALESCE(CASE WHEN date(${t}.sign_date) <= date('now', 'localtime') THEN date(${t}.sign_date) END,
            CASE WHEN length(${t}.created_at) > 10 THEN date(${t}.created_at, 'localtime') ELSE date(${t}.created_at) END, date('now', 'localtime'))`;

export const TRIGGERS = [
  {
    since: 19,
    sql: `CREATE TRIGGER IF NOT EXISTS contracts_reversal AFTER UPDATE OF status ON contracts
        WHEN OLD.status NOT IN ('KO', 'BOZZA') AND NEW.status = 'KO'
          AND (OLD.commission_paid > 0 OR (OLD.status = 'PAGATO' AND OLD.commission_paid IS NULL AND OLD.commission_expected > 0))
        BEGIN
          UPDATE contracts SET commission_reversed = COALESCE(NEW.commission_reversed, OLD.commission_paid, OLD.commission_expected),
            reversal_date = COALESCE(NEW.reversal_date, date('now', 'localtime')) WHERE id = NEW.id;
        END`
  },
  {
    since: 19,
    sql: `CREATE TRIGGER IF NOT EXISTS contracts_reversal_cleared AFTER UPDATE OF status ON contracts
        WHEN OLD.status <> 'PAGATO' AND NEW.status = 'PAGATO'
        BEGIN
          UPDATE contracts SET commission_reversed = NULL, reversal_date = NULL WHERE id = NEW.id;
        END`
  },
  {
    // Come la prima, e scrive anche quanto era pagato se c'era solo la provvigione attesa: con uno storno di una parte il resto si conta da lì
    since: 25,
    sql: `DROP TRIGGER IF EXISTS contracts_reversal;
        CREATE TRIGGER contracts_reversal AFTER UPDATE OF status ON contracts
        WHEN OLD.status NOT IN ('KO', 'BOZZA') AND NEW.status = 'KO'
          AND (OLD.commission_paid > 0 OR (OLD.status = 'PAGATO' AND OLD.commission_paid IS NULL AND OLD.commission_expected > 0))
        BEGIN
          UPDATE contracts SET commission_reversed = COALESCE(NEW.commission_reversed, OLD.commission_paid, OLD.commission_expected),
            commission_paid = CASE WHEN OLD.commission_paid IS NULL THEN COALESCE(NEW.commission_paid, OLD.commission_expected) ELSE NEW.commission_paid END,
            reversal_date = COALESCE(NEW.reversal_date, date('now', 'localtime')) WHERE id = NEW.id;
        END`
  },
  {
    // Quanto pagava la riga del portale prima dello storno, chiunque la scriva. portal_group() c'è in ogni connessione di Wattly (connection.ts)
    since: 25,
    sql: `DROP TRIGGER IF EXISTS portal_contracts_paid_before;
        CREATE TRIGGER portal_contracts_paid_before AFTER UPDATE OF stato ON portal_contracts
        WHEN NEW.stato IS NOT OLD.stato
        BEGIN
          UPDATE portal_contracts SET paid_before_reversal = CASE WHEN portal_group(NEW.stato) IS NOT 'storno' THEN NULL
            WHEN portal_group(OLD.stato) = 'pagato' THEN OLD.provvigione ELSE paid_before_reversal END WHERE id = NEW.id;
        END`
  },
  {
    // Da quando la pratica è nel suo stato, chiunque la scriva: pagine, file importati, portale, moduli. Un profilo ripristinato porta la sua data
    since: 35,
    sql: `CREATE TRIGGER IF NOT EXISTS contracts_status_start AFTER INSERT ON contracts
        WHEN NEW.status_changed_at IS NULL
        BEGIN
          UPDATE contracts SET status_changed_at = ${statusStart('NEW')} WHERE id = NEW.id;
        END`
  },
  {
    // Salvare una pratica riscrive anche lo stesso stato: la data si muove solo se cambia davvero
    since: 35,
    sql: `CREATE TRIGGER IF NOT EXISTS contracts_status_changed AFTER UPDATE OF status ON contracts
        WHEN NEW.status IS NOT OLD.status AND NEW.status_changed_at IS OLD.status_changed_at
        BEGIN
          UPDATE contracts SET status_changed_at = date('now', 'localtime') WHERE id = NEW.id;
        END`
  }
];
