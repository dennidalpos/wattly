import { useState } from 'react';
import { api } from '../../api/client';
import { RULE_LABELS, ruleText } from '../../lib/supplier-rules';
import { Button, Notice, useToast } from '../ui';
import { useConfirm } from '../ui/ConfirmDialog';
import { tr } from '../../i18n';

/** Modulo da cui vengono le regole generali di un fornitore; arriva solo a chi gestisce i fornitori. */
export interface RulesOrigin {
  moduleId: string;
  moduleName: string;
  state: 'ON' | 'PROBLEM' | 'OFF' | 'DROPPED';
  /** Voci cambiate a mano, con il valore del modulo (null = vuota) */
  changed: Record<string, unknown>;
  alsoIn: string[];
}

const STATE = (o: RulesOrigin): string => ({
  ON: tr('Regole dal modulo «{{name}}»: quelle non cambiate a mano si aggiornano con lui.', { name: o.moduleName }),
  PROBLEM: tr('Regole dal modulo «{{name}}», che ora non funziona: restano in vigore.', { name: o.moduleName }),
  OFF: tr('Regole dal modulo «{{name}}», ora spento: restano in vigore, ma non si aggiornano.', { name: o.moduleName }),
  DROPPED: tr('Il modulo «{{name}}» non ha più questo fornitore: le regole restano in vigore, ma non si aggiornano.', { name: o.moduleName })
})[o.state];

/** Da dove vengono le regole e quali voci sono state cambiate a mano, con il ritorno al valore del modulo. */
export function ModuleRules({ s, origin, onSaved }: { s: { id: number; rules: Record<string, unknown>; rulesVersion: string }; origin: RulesOrigin; onSaved: (id: number) => void }) {
  const confirm = useConfirm();
  const toast = useToast();
  const [busy, setBusy] = useState('');
  const changed = Object.entries(origin.changed);
  const back = async (key: string, value: unknown) => {
    const label = RULE_LABELS[key] || key;
    if (!(await confirm({
      title: tr('Tornare al valore del modulo per «{{rule}}»?', { rule: label }),
      message: <><p className="wrap-anywhere">{tr('Adesso: {{value}}', { value: ruleText(key, s.rules[key]) })}</p><p className="wrap-anywhere">{tr('Nel modulo: {{value}}', { value: ruleText(key, value) })}</p></>,
      confirmLabel: tr('Usa il valore del modulo')
    }))) return;
    setBusy(key);
    try {
      await api(`/api/suppliers/${s.id}`, { method: 'PUT', body: JSON.stringify({ fromModule: [key], rulesVersion: s.rulesVersion }) });
      toast.success(tr('Regole salvate.'));
    } catch (e) { toast.error((e as Error).message); } finally { setBusy(''); }
    // Anche se il salvataggio è rifiutato: le regole possono essere cambiate intanto
    onSaved(s.id);
  };
  return (
    <div className="space-y-2" data-rules-origin={origin.state}>
      <p className={origin.state === 'ON' ? 'text-slate-700' : 'text-amber-800'}>{STATE(origin)}</p>
      {origin.alsoIn.length > 0 && <p className="text-slate-700">{tr('Questo fornitore è anche in: {{names}}. Quelle regole non si usano: valgono quelle di «{{name}}».', { names: origin.alsoIn.join(', '), name: origin.moduleName })}</p>}
      {changed.length > 0 && (
        <Notice role="note" tone="info" title={changed.length === 1 ? tr('1 voce cambiata a mano') : tr('{{n}} voci cambiate a mano', { n: changed.length })}>
          <ul className="mt-1.5 space-y-2">
            {changed.map(([k, v]) => (
              <li key={k} className="wrap-anywhere">
                <b>{RULE_LABELS[k] || k}</b>: {ruleText(k, s.rules[k])}
                <div>{tr('Nel modulo: {{value}}', { value: ruleText(k, v) })}</div>
                <Button variant="link" className="text-xs" loading={busy === k} aria-label={tr('Usa il valore del modulo: {{rule}}', { rule: RULE_LABELS[k] || k })} onClick={() => void back(k, v)}>{tr('Usa il valore del modulo')}</Button>
              </li>
            ))}
          </ul>
        </Notice>
      )}
    </div>
  );
}
