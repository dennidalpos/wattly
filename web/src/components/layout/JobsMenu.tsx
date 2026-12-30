import { CheckCircle2, CircleX, LoaderCircle, OctagonX } from 'lucide-react';
import { Link } from 'react-router-dom';
import { dismissJob, downloadJob, isWatched, JOB_PARAM, stopJob, type JobInfo } from '../../api/jobs';
import { JOB_NAMES, useJobs } from '../../context/JobsContext';
import { usePortal } from '../../context/PortalContext';
import { tr } from '../../i18n';
import { fmtNumber } from '../../lib/format';
import { Button, buttonClass, Menu, useGuardedLink, useToast } from '../ui';

/** Pagina che mostra l'esito e, con `resume`, riprende il lavoro da dove era arrivato. */
const PAGES: Partial<Record<JobInfo['kind'], { to: string; resume?: boolean }>> = {
  'map-update': { to: '/clienti/mappa' },
  'module-open': { to: '/impostazioni/moduli', resume: true },
  'module-import': { to: '/impostazioni/moduli', resume: true },
  'module-remove': { to: '/impostazioni/moduli' },
  'profile-open': { to: '/impostazioni/dati#copie', resume: true },
  'profile-import': { to: '/impostazioni/dati#copie', resume: true },
  'table-import': { to: '/clienti/importa', resume: true },
  'status-import': { to: '/pratiche/aggiorna-da-file', resume: true },
  'portal-file': { to: '/pratiche/portale' },
  'document-read': { to: '/clienti/nuovo-da-documento', resume: true }
};
/** Numeri dell'esito, nell'ordine in cui si leggono; gli altri non si mostrano. */
const NUMBERS: Record<string, string> = {
  found: tr('Trovati'), absent: tr('Non trovati'), failed: tr('Senza risposta'), rows: tr('Righe'), newClients: tr('Nuove schede'), existingClients: tr('Schede aggiornate'), supplyPoints: tr('Forniture'),
  contracts: tr('Pratiche'), createdContracts: tr('Pratiche nuove'), updatedContracts: tr('Pratiche aggiornate'), updated: tr('Pratiche aggiornate'), statusChanges: tr('Cambi di stato'), skipped: tr('Righe saltate'), toCheck: tr('Da controllare')
};
const STATE = { running: [LoaderCircle, 'text-brand motion-safe:animate-spin'], ok: [CheckCircle2, 'text-emerald-700'], error: [CircleX, 'text-rose-700'], stopped: [OctagonX, 'text-muted'] } as const;

function JobRow({ job }: { job: JobInfo }) {
  const toast = useToast();
  const guardLink = useGuardedLink();
  const [Icon, color] = STATE[job.status];
  const page = PAGES[job.kind];
  const [address, hash] = page ? page.to.split('#') : [];
  const to = page && (page.resume ? `${address}?${JOB_PARAM}=${job.id}${hash ? `#${hash}` : ''}` : page.to);
  const name = JOB_NAMES[job.kind];
  const numbers = Object.entries(NUMBERS).filter(([k]) => job.summary?.[k]).map(([k, label]) => `${label}: ${fmtNumber(job.summary![k])}`).join(' · ');
  const tryTo = (what: Promise<void>) => { what.catch((e: Error) => toast.error(e.message)); };
  return (
    <li className="px-3 py-2.5 flex gap-2.5 text-xs" data-job={job.kind}>
      <Icon className={`w-4 h-4 shrink-0 ${color}`} aria-hidden="true" />
      <div className="min-w-0 flex-1 space-y-1">
        <div className="font-medium text-slate-900">{name}</div>
        {job.about && <div className="text-muted wrap-anywhere">{job.about}</div>}
        {job.status === 'running' && <>
          {job.total > 0 && <progress className="w-full" max={job.total} value={job.done} aria-label={name} />}
          <div className="text-muted tabular-nums">{job.total > 0 ? tr('{{done}} di {{total}}', { done: job.done, total: job.total }) : tr('In corso…')}</div>
        </>}
        {job.status === 'ok' && <div className="text-emerald-800">{tr('Finito')}{numbers && <span className="block text-slate-700">{numbers}</span>}</div>}
        {job.status === 'error' && <div className="text-rose-700 wrap-anywhere">{job.error}</div>}
        {job.status === 'stopped' && <div className="text-muted">{tr('Fermato')}</div>}
        <div className="flex flex-wrap gap-1.5 pt-0.5">
          {job.canStop && <Button size="xs" aria-label={tr('Ferma: {{name}}', { name })} onClick={() => tryTo(stopJob(job.id))}>{tr('Ferma')}</Button>}
          {job.status === 'ok' && job.hasFile && job.kind.endsWith('-export') && <Button size="xs" variant="primary" onClick={() => tryTo(downloadJob(job.id))}>{tr('Scarica il file')}</Button>}
          {to && job.status !== 'stopped' && <Link to={to} onClick={(e) => guardLink(e, to)} className={buttonClass('secondary', 'xs')}>{tr('Apri')}</Link>}
          {job.status !== 'running' && <Button size="xs" variant="ghost" aria-label={tr('Togli dall\'elenco: {{name}}', { name })} onClick={() => void dismissJob(job.id)}>{tr('Togli')}</Button>}
        </div>
      </div>
    </li>
  );
}

/** Lavori in corso e appena finiti, da qualsiasi pagina: compare solo quando ce n'è almeno uno. */
export function JobsMenu() {
  const { jobs } = useJobs();
  const { portals } = usePortal();
  const reading = portals.filter((p) => p.job?.status === 'running');
  // Finito, ma la pagina aperta lo sta già mostrando
  const list = jobs.filter((j) => j.status === 'running' || !isWatched(j.id)).sort((a, b) => b.startedAt.localeCompare(a.startedAt));
  if (!list.length && !reading.length) return null;
  const n = list.filter((j) => j.status === 'running').length + reading.length;
  return (
    <Menu wide label={n ? tr('Lavori in corso: {{n}}', { n }) : tr('Lavori finiti')} trigger={<>
      {n ? <LoaderCircle className="w-4 h-4 text-brand motion-safe:animate-spin" aria-hidden="true" /> : <CheckCircle2 className="w-4 h-4" aria-hidden="true" />}
      {n > 0 && <span aria-hidden="true" className="tabular-nums">{n}</span>}
    </>}>
      <p className="px-3 py-1.5 text-xs text-muted">{tr('Continuano anche se cambi pagina o chiudi la finestra, finché Wattly è acceso.')}</p>
      <ul className="divide-y divide-line">
        {reading.map((p) => (
          <li key={p.id} className="px-3 py-2.5 flex gap-2.5 text-xs">
            <LoaderCircle className="w-4 h-4 shrink-0 text-brand motion-safe:animate-spin" aria-hidden="true" />
            <div className="min-w-0"><div className="font-medium text-slate-900">{tr('Aggiornamento di {{name}}', { name: p.name })}</div><div className="text-muted wrap-anywhere">{p.job!.currentStep}</div></div>
          </li>
        ))}
        {list.map((j) => <JobRow key={j.id} job={j} />)}
      </ul>
    </Menu>
  );
}
