import { useState } from 'react';
import { Trash2 } from 'lucide-react';
import { api } from '../../api/client';
import { Button, cardClass, CardHeader, Field, Select, useToast } from '../../components/ui';
import { useConfirm } from '../../components/ui/ConfirmDialog';
import { useAuth } from '../../context/AuthContext';
import { countEvents, fmtDate } from '../../lib/format';
import { tr } from '../../i18n';

/** Quanto durano gli eventi: `before` è il primo giorno che resta, `min` e `max` i mesi tra cui scegliere. */
export interface Retention { months: number; before: string; min: number; max: number }

/** Durata del registro: la leggono tutti quelli che lo aprono, la cambia solo un Amministratore. */
export function AuditRetention({ retention, onChanged, onDeletePeriod }: { retention: Retention; onChanged: () => void; onDeletePeriod: () => void }) {
  const admin = useAuth().user?.role === 'admin';
  const confirm = useConfirm();
  const toast = useToast();
  const [chosen, setChosen] = useState(retention.months);
  const [busy, setBusy] = useState(false);

  const save = async () => {
    setBusy(true);
    try {
      if (chosen < retention.months) {
        const next = await api<{ before: string; events: number }>(`/api/audit/retention?months=${chosen}`);
        const date = fmtDate(next.before);
        const ok = await confirm({
          title: tr('Tenere solo gli ultimi {{n}} mesi?', { n: chosen }),
          message: next.events
            ? tr('Eventi di prima del {{date}}, cancellati subito: {{count}}. Dal registro non si recuperano; restano nelle copie di sicurezza già fatte.', { date, count: countEvents(next.events) })
            : tr('Adesso non c\'è nessun evento di prima del {{date}}: non si cancella niente.', { date }),
          confirmLabel: next.events ? tr('Salva e cancella') : tr('Salva'),
          danger: next.events > 0
        });
        if (!ok) return;
      }
      const done = await api<{ events: number }>('/api/audit/retention', { method: 'PUT', body: JSON.stringify({ months: chosen }) });
      toast.success(done.events ? tr('Durata salvata. Cancellati: {{count}}.', { count: countEvents(done.events) }) : tr('Durata salvata.'));
      onChanged();
    } catch (e) { toast.error((e as Error).message); } finally { setBusy(false); }
  };

  return (
    <div className={cardClass}>
      <CardHeader level={3} title={tr('Durata del registro')} />
      <div className="p-4 space-y-3">
        <p className="text-sm text-slate-900">{tr('Gli eventi restano {{n}} mesi: quelli di prima del {{date}} si cancellano da soli.', { n: retention.months, date: fmtDate(retention.before) })}</p>
        <p className="text-muted">{tr('Il GDPR non fissa una durata per questi registri: chiede di tenerli solo finché servono. Qui la scelta abituale è 12 mesi; un Amministratore può cambiarla.')}</p>
        {admin && (
          <div className="flex flex-wrap items-end gap-2">
            <Field label={tr('Tieni gli eventi per')}>
              <Select value={chosen} onChange={(e) => setChosen(Number(e.target.value))} className="w-auto">
                {Array.from({ length: retention.max - retention.min + 1 }, (_, i) => retention.min + i).map((n) => <option key={n} value={n}>{tr('{{n}} mesi', { n })}</option>)}
              </Select>
            </Field>
            <Button variant="primary" loading={busy} disabled={chosen === retention.months} onClick={() => void save()}>{tr('Salva')}</Button>
            <Button onClick={onDeletePeriod} icon={<Trash2 className="w-3.5 h-3.5" aria-hidden="true" />} className="sm:ml-auto">{tr('Cancella un periodo')}</Button>
          </div>
        )}
      </div>
    </div>
  );
}
