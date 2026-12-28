/**
 * Regole scritte nel database, con la versione che le ha introdotte. Le usa anche il ripristino di una copia (restore-worker.mjs), che toglie
 * tutte quelle che trova e rimette solo queste: una regola aggiunta da altri potrebbe annullare ciò che Wattly scrive.
 * Una copia riceve, in ordine, quelle della sua versione e di quelle prima: chi ne cambia una la aggiunge in fondo, con il DROP di quella di prima.
 * JavaScript puro: ripristina_backup.ps1 le legge anche dai sorgenti non compilati.
 */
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
  }
];
