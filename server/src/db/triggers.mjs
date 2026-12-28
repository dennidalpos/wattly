/**
 * Regole scritte nel database, con la versione che le ha introdotte. Le usa anche il ripristino di una copia (restore-worker.mjs), che toglie
 * tutte quelle che trova e rimette solo queste: una regola aggiunta da altri potrebbe annullare ciò che Wattly scrive.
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
  }
];
