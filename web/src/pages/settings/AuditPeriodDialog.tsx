import { useCallback, useEffect, useId, useState } from 'react';
import { Download, FileSpreadsheet } from 'lucide-react';
import { api } from '../../api/client';
import { Button, Dialog, Field, Input, Notice, useToast } from '../../components/ui';
import { useDownload } from '../../components/files/useDownload';
import { countEvents } from '../../lib/format';
import { useLatest } from '../../lib/useLatest';
import { tr } from '../../i18n';

/** «Cancella un periodo»: giorni, quanti eventi, copia da scaricare prima e conferma, tutto nella stessa finestra. */
export function AuditPeriodDialog({ initialFrom, initialTo, onDeleted, onClose }: { initialFrom: string; initialTo: string; onDeleted: () => void; onClose: () => void }) {
  const titleId = useId();
  const toast = useToast();
  const download = useDownload();
  const start = useLatest();
  const [from, setFrom] = useState(initialFrom);
  const [to, setTo] = useState(initialTo);
  const [events, setEvents] = useState<number | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const period = `from=${from}&to=${to}`;

  const count = useCallback(async () => {
    const isLast = start();
    setEvents(null); setError('');
    if (!from || !to) return;
    try {
      const { events: n } = await api<{ events: number }>(`/api/audit/period?from=${from}&to=${to}`);
      if (isLast()) setEvents(n);
    } catch (e) { if (isLast()) setError((e as Error).message); }
  }, [from, to, start]);
  useEffect(() => { void count(); }, [count]);

  // Anche lo scarico è un evento: se il periodo arriva a oggi il numero cambia
  const save = async (format: 'xlsx' | 'csv') => { await download(`/api/audit/export/${format}?${period}`, `wattly_registro.${format}`); await count(); };
  const remove = async () => {
    setBusy(true);
    try {
      const done = await api<{ events: number }>(`/api/audit/period?${period}`, { method: 'DELETE' });
      toast.success(tr('Cancellati dal registro: {{count}}.', { count: countEvents(done.events) }));
      onDeleted();
    } catch (e) { setError((e as Error).message); setBusy(false); }
  };

  return (
    <Dialog onClose={onClose} aria-labelledby={titleId} className="m-auto w-[calc(100%-2rem)] max-w-lg max-h-[90dvh] bg-white text-slate-900 rounded-lg shadow-xl backdrop:bg-black/50">
      <div className="p-5 space-y-4 text-xs">
        <h2 id={titleId} className="text-sm font-semibold">{tr('Cancella un periodo')}</h2>
        <div className="flex flex-wrap gap-2">
          <Field label={tr('Dal')}><Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="w-auto" /></Field>
          <Field label={tr('Al')}><Input type="date" value={to} onChange={(e) => setTo(e.target.value)} className="w-auto" /></Field>
        </div>
        {error && <Notice tone="error">{error}</Notice>}
        <p role="status" className="text-sm">
          {events === null ? tr('Scegli il primo e l\'ultimo giorno da cancellare.') : events === 0 ? tr('In questo periodo non c\'è nessun evento da cancellare.') : tr('Eventi da cancellare: {{n}}.', { n: events })}
        </p>
        {events !== null && events > 0 && (
          <>
            <div className="space-y-2">
              <p className="font-medium text-slate-700">{tr('Prima scaricane una copia:')}</p>
              <div className="flex flex-wrap gap-2">
                <Button onClick={() => void save('xlsx')} icon={<FileSpreadsheet className="w-4 h-4" aria-hidden="true" />}>{tr('Excel (.xlsx)')}</Button>
                <Button onClick={() => void save('csv')} icon={<Download className="w-4 h-4" aria-hidden="true" />}>{tr('CSV')}</Button>
              </div>
            </div>
            <p className="text-muted">{tr('Si cancellano tutti gli eventi di questi giorni, anche quelli che i filtri della pagina nascondono. Dal registro non si recuperano; restano nelle copie di sicurezza già fatte.')}</p>
            <p className="text-muted">{tr('Nel registro resta scritto chi ha cancellato, quando, quali giorni e quanti eventi. Queste righe non si tolgono da qui: vanno via solo alla fine della durata.')}</p>
          </>
        )}
        <div className="flex flex-wrap justify-end gap-2">
          <Button onClick={onClose}>{tr('Annulla')}</Button>
          <Button variant="danger" loading={busy} disabled={!events} onClick={() => void remove()}>{events ? tr('Cancella {{count}}', { count: countEvents(events) }) : tr('Cancella')}</Button>
        </div>
      </div>
    </Dialog>
  );
}
