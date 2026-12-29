import { Notice } from '../../components/ui';
import { tr } from '../../i18n';
import { fmtEuro } from '../../lib/format';

interface Totals { paid: number; expected: number; reversed: number }
export interface BothTotals { before: Totals; after: Totals }
const TOTALS: Array<[keyof Totals, string]> = [['paid', tr('Pagate')], ['expected', tr('In arrivo')], ['reversed', tr('Stornate')]];

/** Provvigioni di tutti prima e dopo aver importato o eliminato un modulo; niente se non cambiano. */
export function ModuleTotals({ totals }: { totals: BothTotals }) {
  const changes = TOTALS.filter(([k]) => totals.before[k] !== totals.after[k]);
  if (!changes.length) return null;
  return (
    <Notice tone="warning" title={tr('Cambiano i totali delle provvigioni')}>
      <ul>{changes.map(([k, label]) => <li key={k}>{label}: {fmtEuro(totals.before[k])} → {fmtEuro(totals.after[k])}</li>)}</ul>
    </Notice>
  );
}
