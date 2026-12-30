import React, { useEffect, useState } from 'react';
import { Download } from 'lucide-react';
import { api, ApiError, fieldErrorOf, type FieldError } from '../../api/client';
import { useJobRunner } from '../../api/jobs';
import { Button, Field, Input, LoadError, Notice, SidePanel, Skeleton, useToast } from '../../components/ui';
import { tr } from '../../i18n';
import { fmtNumber } from '../../lib/format';
import { MODULE_COUNTS } from './module-groups';
import { ModuleTotals, type BothTotals } from './ModuleTotals';

interface Preview {
  module: { id: string; name: string; version: string };
  folder: boolean;
  counts: Record<string, number>;
  kept: string[];
  totals: BothTotals;
  check: string;
}

/** Eliminazione di un modulo spento con i suoi dati: riepilogo e conferma. Solo per il ruolo Amministratore: lo stesso controllo è sul server. */
export function ModuleRemove({ id, name, onExport, onClose, onDone }: {
  id: string; name: string;
  /** Assente se il modulo non si può esportare */
  onExport?: () => void;
  onClose: () => void; onDone: () => void;
}) {
  const jobs = useJobRunner();
  const [data, setData] = useState<Preview | null>(null);
  const [loadErr, setLoadErr] = useState('');
  const [password, setPassword] = useState('');
  const [err, setErr] = useState<FieldError | null>(null);
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  const url = `/api/modules/${encodeURIComponent(id)}`;
  const load = () => { setLoadErr(''); api<Preview>(`${url}/removal`).then(setData).catch((e) => setLoadErr((e as Error).message)); };
  useEffect(load, [url]);

  const remove = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!data) return;
    setErr(null); setBusy(true);
    try {
      await jobs.run(url, { method: 'DELETE', body: JSON.stringify({ check: data.check, password }) });
      toast.success(tr('Modulo «{{name}}» eliminato.', { name }));
      onDone();
    } catch (e2) {
      setErr(fieldErrorOf(e2)); setBusy(false);
      if (e2 instanceof ApiError && e2.data.code === 'RIEPILOGO_CAMBIATO') load();
    }
  };
  const lost = data ? Object.entries(data.counts).filter(([, n]) => n > 0) : [];

  return (
    <SidePanel
      open
      width="max-w-lg"
      title={tr('Elimina modulo e dati')}
      subtitle={name}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>{tr('Annulla')}</Button>
          <Button type="submit" form="module-remove-form" variant="danger" loading={busy} disabled={!data || Boolean(loadErr)}>{busy ? tr('Elimino…') : tr('Elimina modulo e dati')}</Button>
        </>
      }
    >
      {loadErr ? <LoadError message={loadErr} onRetry={load} /> : !data ? <Skeleton className="h-40 w-full" /> : (
        <form id="module-remove-form" onSubmit={remove} className="space-y-5 text-xs">
          {onExport && (
            <Notice title={tr('Prima esportalo')}>
              <p>{tr('Con il file di «Esporta» puoi rimettere il modulo e i dati che ci metti, anche su un altro PC. Gli accessi dei colleghi e gli allegati dei fornitori non si esportano.')}</p>
              <Button size="sm" className="mt-2" icon={<Download className="w-3.5 h-3.5" aria-hidden="true" />} disabled={busy} onClick={onExport}>{tr('Esporta')}</Button>
            </Notice>
          )}
          <section className="space-y-2">
            <h3 className="text-sm font-semibold text-slate-900">{tr('Che cosa si elimina')}</h3>
            <ul className="list-disc pl-4 space-y-0.5 text-slate-700">
              {data.folder && <li>{tr('Programma del modulo')}</li>}
              {lost.map(([k, n]) => <li key={k} data-count={k}>{k === 'rows' ? tr('Pratiche lette dal portale') : MODULE_COUNTS[k]}: {fmtNumber(n)}</li>)}
            </ul>
            {lost.length === 0 && <p className="text-muted">{tr('Il modulo non ha lasciato dati.')}</p>}
            {data.counts.accounts > 0 && <p className="text-slate-700">{tr('Gli accessi sono di tutti gli agenti, con le password salvate.')}</p>}
          </section>
          <section className="space-y-2">
            <h3 className="text-sm font-semibold text-slate-900">{tr('Che cosa resta')}</h3>
            <p className="text-slate-700">{tr('Clienti, pratiche con i loro importi, agenzie e mandati.')}</p>
            {data.kept.length > 0 && <p className="text-slate-700 wrap-anywhere">{tr('Fornitori usati da pratiche, mandati o clienti, che diventano tuoi con le regole che hanno adesso: {{names}}.', { names: data.kept.join(', ') })}</p>}
          </section>
          <section className="space-y-3">
            <h3 className="text-sm font-semibold text-slate-900">{tr('Conferma')}</h3>
            <ModuleTotals totals={data.totals} />
            <p className="text-slate-700">{tr('Prima di eliminare Wattly fa una copia di sicurezza: se non riesce, non elimina niente.')}</p>
            <Field label={tr('La tua password di Wattly')} error={err?.field === 'password' && err.text}>
              <Input type="password" autoComplete="current-password" required disabled={busy} value={password} onChange={(e) => setPassword(e.target.value)} />
            </Field>
          </section>
          {err && err.field !== 'password' && <div role="alert" className="text-rose-700 font-medium">{err.text}</div>}
        </form>
      )}
    </SidePanel>
  );
}
