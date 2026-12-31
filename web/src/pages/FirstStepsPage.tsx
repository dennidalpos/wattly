import { useEffect, useState } from 'react';
import { Check, Minus } from 'lucide-react';
import { openSteps, type StepKey } from '@shared/first-steps';
import { api } from '../api/client';
import { FirstStepList, stepsToShow, WorkAloneButton, type FirstStepsData } from '../components/steps/FirstSteps';
import { Button, CardHeader, cardClass, LoadError, Notice, PageHeader, PageSkeleton, useToast } from '../components/ui';
import { Breadcrumbs } from '../components/layout/Breadcrumbs';
import { tr } from '../i18n';

const PROGRESS: Array<[StepKey, string]> = [['dati', tr('Dati')], ['mandato', tr('Mandato')], ['cliente', tr('Primo cliente')], ['fornitura', tr('Prima fornitura')], ['pratica', tr('Prima pratica')]];

function Mark({ ok }: { ok: boolean }) {
  const Icon = ok ? Check : Minus;
  return <span className="relative inline-flex justify-center"><Icon className={`w-4 h-4 ${ok ? 'text-emerald-700' : 'text-muted'}`} aria-hidden="true" /><span className="sr-only">{ok ? tr('fatto') : tr('da fare')}</span></span>;
}

/** Primi passi: guida di chi inizia, sempre raggiungibile dal menu utente. */
export function FirstStepsPage() {
  const toast = useToast();
  const [data, setData] = useState<FirstStepsData | null>(null);
  const [error, setError] = useState('');
  const load = () => { setError(''); api<FirstStepsData>('/api/first-steps').then(setData).catch((e) => setError((e as Error).message)); };
  useEffect(load, []);
  const notAlone = async () => {
    try { await api('/api/settings', { method: 'PUT', body: JSON.stringify({ worksAlone: false }) }); load(); } catch (e) { toast.error((e as Error).message); }
  };
  if (error) return <LoadError message={error} onRetry={load} />;
  if (!data) return <PageSkeleton />;
  const left = openSteps(data.admin) + openSteps(data.agent);
  return (
    <div className="space-y-4 max-w-4xl">
      <Breadcrumbs currentLabel={tr('Primi passi')} fallbackBack={{ path: '/', label: tr('Oggi') }} />
      <PageHeader title={tr('Primi passi')} info={tr('Cosa serve per iniziare. Nulla è bloccato: puoi seguire l\'ordine che preferisci.')} />
      {left === 0 && <Notice tone="success">{tr('Tutto pronto: i passi necessari sono fatti.')}</Notice>}
      {left > 0 && !stepsToShow(data) && <Notice tone="success">{tr('Hai già completato i primi passi. Qui sotto puoi controllare o riaprire le impostazioni in qualsiasi momento.')}</Notice>}
      {data.admin && (
        <section className={`${cardClass} overflow-hidden`}>
          <CardHeader title={tr('Preparare Wattly')} />
          <FirstStepList steps={data.admin} extra={{ agente: <WorkAloneButton onDone={load} /> }} />
          {data.worksAlone && <p className="px-4 py-3 border-t border-line text-xs text-muted">{tr('Hai scelto di lavorare senza agenti.')} <Button variant="link" onClick={() => void notAlone()}>{tr('Aggiungerò degli agenti')}</Button></p>}
        </section>
      )}
      {data.agent && (
        <section className={`${cardClass} overflow-hidden`}>
          <CardHeader title={tr('Arrivare alla prima pratica')} />
          <FirstStepList steps={data.agent} />
        </section>
      )}
      {data.agents.length > 0 && (
        <section className={`${cardClass} overflow-hidden`}>
          <CardHeader title={tr('A che punto sono gli agenti')} />
          <div className="relative overflow-x-auto">
            <table className="w-full text-xs">
              <thead><tr className="border-b border-line text-left"><th className="px-4 py-2 font-medium">{tr('Agente')}</th><th className="px-2 py-2 font-medium text-center">{tr('Password cambiata')}</th>{PROGRESS.map(([k, label]) => <th key={k} className="px-2 py-2 font-medium text-center">{label}</th>)}</tr></thead>
              <tbody className="divide-y divide-line">
                {data.agents.map((a) => (
                  <tr key={a.id}>
                    <th scope="row" className="px-4 py-2 text-left font-medium text-slate-900">{a.name}</th>
                    <td className="px-2 py-2 text-center"><Mark ok={a.passwordChanged} /></td>
                    {PROGRESS.map(([k]) => <td key={k} className="px-2 py-2 text-center"><Mark ok={a.steps.find((s) => s.key === k)?.state === 'fatto'} /></td>)}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
}
