import { canWithdraw, withdrawalPeriod } from '@shared/withdrawal';
import { localDay } from '@shared/local-day';
import { fmtDate } from '../../lib/format';
import { tr } from '../../i18n';
import { SourceLink } from './SourceLink';

type Contract = { contactType?: string | null; earlyExecution?: boolean | number | null; signDate?: string | null; status?: string | null; operationType?: string | null; activationDate?: string | null };

/** Fino a quando il cliente può ripensarci; non mostra nulla dove il termine non c'è. `brief`: nelle tabelle, solo finché è aperto. */
export function WithdrawalNote({ clientType, contract, brief = false, className = '' }: { clientType: string; contract: Contract; brief?: boolean; className?: string }) {
  const terms = { ...contract, clientType };
  const period = withdrawalPeriod(terms);
  const early = !brief && Boolean(contract.earlyExecution) && <p>{tr('L\'esecuzione anticipata non toglie il ripensamento: il diritto resta finché il contratto non è stato eseguito del tutto.')}</p>;
  // Fuori dai paragrafi: il testo dell'avviso resta quello
  const source = !brief && <p><SourceLink entry="ripensamento" /></p>;
  // Bozza o data firma mancante: un termine non c'è ancora, ma chi segna l'esecuzione anticipata lo deve sapere
  if (!period) return early && canWithdraw(terms) ? <div className={`text-xs text-amber-800 ${className}`}>{early}{source}</div> : null;
  const today = localDay();
  const date = fmtDate(period.lastDay);
  if (period.lastDay < today) return brief ? null : <div className={`text-xs text-muted ${className}`}><p>{tr('Periodo di ripensamento finito il {{date}}.', { date })}</p>{source}</div>;
  const active = contract.status === 'ATTIVO' || Boolean(contract.activationDate && contract.activationDate <= today);
  return (
    <div className={`text-xs text-amber-800 ${className}`}>
      <p>{tr('Il cliente può ripensarci fino al {{date}}', { date })}{period.toConfirm && <>, {tr('da confermare: manca il tipo di contatto')}</>}</p>
      {!brief && active && <p>{tr('Il contratto è già attivo, ma il cliente può ancora ripensarci.')}</p>}
      {early}
      {source}
    </div>
  );
}
