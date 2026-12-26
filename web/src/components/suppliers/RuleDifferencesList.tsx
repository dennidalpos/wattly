import { onlyDifferences } from '@shared/supplier-rule-fields';
import type { SupplierAffiliation } from '../../lib/affiliations';
import { fmtDate } from '../../lib/format';
import { RULE_LABELS, ruleText } from '../../lib/supplier-rules';
import { tr } from '../../i18n';

/** Cosa cambia per un'affiliazione rispetto alle regole generali di un fornitore: le voci diverse e le sue zone. */
export function RuleDifferencesList({ general, affiliation, className = '' }: { general: Record<string, unknown>; affiliation: SupplierAffiliation; className?: string }) {
  return (
    <ul className={`space-y-1.5 ${className}`}>
      {Object.entries(onlyDifferences(general, affiliation.differences)).map(([k, v]) => (
        <li key={k} className="break-words"><b>{RULE_LABELS[k] || k}</b>: {ruleText(k, v)}<div>{tr('Regola generale: {{value}}', { value: ruleText(k, general[k]) })}</div></li>
      ))}
      {affiliation.ownZones && <li className="break-words"><b>{tr('Comuni e REMI')}</b>: {affiliation.territorialSources.map((t) => tr('{{file}} del {{date}}', { file: t.file, date: fmtDate(t.date) })).join(' · ')}</li>}
    </ul>
  );
}
