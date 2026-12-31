import { useState } from 'react';
import { api } from '../../api/client';
import { RULE_LABELS, ruleText } from '../../lib/supplier-rules';
import { Button, CollapsibleNotice, InfoTip, useToast } from '../ui';
import { useConfirm } from '../ui/ConfirmDialog';
import { tr } from '../../i18n';

/** Modulo da cui vengono le regole di un livello; arriva solo a chi gestisce i fornitori. */
export interface RulesOrigin {
  moduleId: string;
  moduleName: string;
  state: 'ON' | 'PROBLEM' | 'OFF' | 'DROPPED';
  /** Voci cambiate a mano, con il valore del modulo (null = vuota) */
  changed: Record<string, unknown>;
}

const STATE = (o: RulesOrigin): string => ({
  ON: tr('Regole dal modulo «{{name}}».', { name: o.moduleName }),
  PROBLEM: tr('Regole dal modulo «{{name}}», che ora non funziona: restano in vigore.', { name: o.moduleName }),
  OFF: tr('Regole dal modulo «{{name}}», ora spento: restano in vigore, ma non si aggiornano.', { name: o.moduleName }),
  DROPPED: tr('Il modulo «{{name}}» non ha più questo fornitore: le regole restano in vigore, ma non si aggiornano.', { name: o.moduleName })
})[o.state];

/** Da dove vengono le regole e quali voci sono state cambiate a mano, con il ritorno al valore del modulo. */
export function ModuleRules({ id, rules, rulesVersion, affiliation, origin, onSaved }: {
  /** Fornitore */ id: number; rules: Record<string, unknown>; rulesVersion: string; /** Vuota = il fornitore stesso */ affiliation?: { key: string; differences: Record<string, unknown> } | null; origin: RulesOrigin; onSaved: () => void;
}) {
  const confirm = useConfirm();
  const toast = useToast();
  const [busy, setBusy] = useState('');
  const changed = Object.entries(origin.changed);
  const back = async (key: string, value: unknown) => {
    const label = RULE_LABELS[key] || key;
    if (!(await confirm({
      title: tr('Tornare al valore del modulo per «{{rule}}»?', { rule: label }),
      message: <><p className="wrap-anywhere">{tr('Adesso: {{value}}', { value: ruleText(key, rules[key]) })}</p><p className="wrap-anywhere">{tr('Nel modulo: {{value}}', { value: ruleText(key, value) })}</p></>,
      confirmLabel: tr('Usa il valore del modulo')
    }))) return;
    setBusy(key);
    try {
      if (affiliation) await api(`/api/suppliers/${id}/affiliations/${encodeURIComponent(affiliation.key)}`, { method: 'PUT', body: JSON.stringify({ rules: Object.fromEntries(Object.entries(affiliation.differences).filter(([k]) => k !== key)), rulesVersion }) });
      else await api(`/api/suppliers/${id}`, { method: 'PUT', body: JSON.stringify({ fromModule: [key], rulesVersion }) });
      toast.success(tr('Regole salvate.'));
    } catch (e) { toast.error((e as Error).message); } finally { setBusy(''); }
    // Anche se il salvataggio è rifiutato: le regole possono essere cambiate intanto
    onSaved();
  };
  return (
    <div className="space-y-2" data-rules-origin={origin.state}>
      <p className={`inline-flex items-center gap-1 ${origin.state === 'ON' ? 'text-slate-700' : 'text-amber-800'}`}>
        <span>{STATE(origin)}</span>
        {origin.state === 'ON' && <InfoTip about={origin.moduleName}>{tr('Le voci non cambiate a mano si aggiornano automaticamente con il modulo.')}</InfoTip>}
      </p>
      {changed.length > 0 && (
        <CollapsibleNotice role="note" tone="info" summary={changed.length === 1 ? tr('1 voce cambiata a mano') : tr('{{n}} voci cambiate a mano', { n: changed.length })} bodyClassName="p-3">
          <ul className="space-y-2">
            {changed.map(([k, v]) => (
              <li key={k} className="wrap-anywhere">
                <b>{RULE_LABELS[k] || k}</b>: {ruleText(k, rules[k])}
                <div>{tr('Nel modulo: {{value}}', { value: ruleText(k, v) })}</div>
                <Button variant="link" className="text-xs" loading={busy === k} aria-label={tr('Usa il valore del modulo: {{rule}}', { rule: RULE_LABELS[k] || k })} onClick={() => void back(k, v)}>{tr('Usa il valore del modulo')}</Button>
              </li>
            ))}
          </ul>
        </CollapsibleNotice>
      )}
    </div>
  );
}
