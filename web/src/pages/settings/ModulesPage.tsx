import { useEffect, useState } from 'react';
import { BookOpen, Download, Trash2, Upload } from 'lucide-react';
import { api, ApiError } from '../../api/client';
import { useDownload } from '../../components/files/useDownload';
import { useConfirm } from '../../components/ui/ConfirmDialog';
import { Button, CardHeader, cardClass, EmptyState, LoadError, Notice, PageSkeleton, useToast } from '../../components/ui';
import { RestartButton } from '../../components/layout/RestartButton';
import { PausedNotice } from '../../components/layout/RestoreOutcomeNotice';
import { useAuth } from '../../context/AuthContext';
import { usePortal } from '../../context/PortalContext';
import { ModuleExport } from './ModuleExport';
import { type JobInfo, useResumedJob } from '../../api/jobs';
import { useJobs } from '../../context/JobsContext';
import { ModuleImport } from './ModuleImport';
import { ModuleRemove } from './ModuleRemove';
import { ModulePortals, useModulePortals } from './ModulePortal';
import { tr } from '../../i18n';

interface ModuleInfo {
  id: string;
  name: string;
  version: string;
  description: string;
  /** Scelta dell'utente, vale dal prossimo avvio */
  enabled: boolean;
  /** In funzione adesso */
  active: boolean;
  usable: boolean;
  reason: string | null;
  runningVersion: string | null;
  /** Spento e fermo: si può eliminare con i suoi dati */
  removable: boolean;
  contents: { suppliers: string[]; pda: number; portal: string | null; zones: boolean; bills: boolean } | null;
}
interface ModuleList { modules: ModuleInfo[]; folder: string; allOff: boolean }

const GREY = 'bg-slate-200 text-slate-700';
const AMBER = 'bg-amber-100 text-amber-800';
const RED = 'bg-rose-100 text-rose-800';
function stateOf(m: ModuleInfo, allOff: boolean): [string, string] {
  if (m.active) return m.enabled ? [tr('Acceso'), 'bg-emerald-100 text-emerald-800'] : [tr('Si spegne al prossimo avvio'), AMBER];
  if (!m.usable) return [tr('Non si può usare'), RED];
  if (!m.enabled) return [m.reason ? tr('Spento da Wattly') : tr('Spento'), m.reason ? RED : GREY];
  if (m.reason) return [tr('Non funziona'), RED];
  return allOff ? [tr('Fermo'), GREY] : [tr('Si accende al prossimo avvio'), AMBER];
}
/** Aspetta un riavvio: acceso, spento o aggiornato dopo l'ultimo. */
const isPending = (m: ModuleInfo) => (m.enabled !== m.active || Boolean(m.runningVersion)) && !(m.enabled && !m.active && m.reason);

function brings({ contents: c }: ModuleInfo): string[] {
  if (!c) return [];
  return [
    c.suppliers.length > 0 && tr('Fornitori con le loro regole: {{names}}', { names: c.suppliers.join(', ') }),
    c.pda > 0 && (c.pda === 1 ? tr('1 modulo PDA da compilare') : tr('{{n}} moduli PDA da compilare', { n: c.pda })),
    c.portal && tr('Lettura dei dati di un portale (tipo {{type}})', { type: c.portal }),
    c.zones && tr('Controllo delle zone di vendita'),
    c.bills && tr('Aiuti per leggere le bollette')
  ].filter((x) => typeof x === 'string');
}

/** Impostazioni → Moduli (solo amministratore): moduli trovati nella cartella dei dati, da accendere e spegnere. */
export function ModulesPage() {
  const [data, setData] = useState<ModuleList | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  const [exporting, setExporting] = useState<ModuleInfo | null>(null);
  const [importing, setImporting] = useState(false);
  /** Importazione lasciata andare avanti da un'altra pagina */
  const [resumed, setResumed] = useState<JobInfo>();
  useResumedJob(['module-open', 'module-import'], (job) => { setResumed(job); setImporting(true); });
  const { lastFinishedAt } = useJobs();
  const [removing, setRemoving] = useState<ModuleInfo | null>(null);
  const admin = useAuth().user?.role === 'admin';
  const { paused } = usePortal();
  const portals = useModulePortals();
  const confirm = useConfirm();
  const toast = useToast();
  const download = useDownload();
  const load = () => { api<ModuleList>('/api/modules').then((r) => { setData(r); setError(''); }).catch((e) => setError((e as Error).message)); };
  useEffect(load, [lastFinishedAt]);

  const turn = async (m: ModuleInfo, enabled: boolean) => {
    const ok = await confirm(enabled ? {
      title: tr('Accendere il modulo «{{name}}»?', { name: m.name }),
      message: tr('Un modulo è un programma: gira su questo PC e può leggere e cambiare tutti i dati di Wattly, anche le password dei portali. Accendilo solo se ti fidi di chi te l\'ha dato.'),
      confirmLabel: tr('Mi fido, accendi'), danger: true
    } : {
      title: tr('Spegnere il modulo «{{name}}»?', { name: m.name }),
      message: tr('Dal prossimo avvio non si vedranno più il suo portale, i suoi fornitori con regole, CTE e PDA, e non si useranno il controllo delle zone e gli aiuti per le bollette. Non si perde niente: riaccendendolo torna tutto com\'era. Clienti, pratiche e provvigioni restano visibili.'),
      confirmLabel: tr('Spegni')
    });
    if (!ok) return;
    setBusy(m.id);
    try {
      setData(await api<ModuleList>(`/api/modules/${encodeURIComponent(m.id)}`, { method: 'PUT', body: JSON.stringify({ enabled }) }));
      toast.success(tr('Scelta salvata: vale dal prossimo avvio.'));
    } catch (e) {
      toast.error((e as Error).message);
      if (e instanceof ApiError) load(); // la cartella può essere cambiata: si rilegge
    } finally { setBusy(''); }
  };

  if (error) return <LoadError message={error} onRetry={load} />;
  if (!data) return <PageSkeleton />;
  const readsPortal = (m: ModuleInfo) => m.active && Boolean(m.contents?.portal);
  return (
    <div className="space-y-4 max-w-3xl page-measure text-xs">
      {data.allOff && <Notice tone="warning">{tr('Wattly è stato avviato senza moduli (WATTLY_NO_PRIVATE=1): sono tutti fermi, anche quelli accesi.')}</Notice>}
      {!data.allOff && data.modules.some(isPending) && <Notice tone="warning" title={tr('Da riavviare')}>
        <p>{tr('Riavvia Wattly per applicare le modifiche. Fino ad allora tutto resta com\'è.')}</p>
        <div className="mt-2"><RestartButton /></div>
      </Notice>}
      {paused && data.modules.some(readsPortal) && <PausedNotice title={tr('Letture automatiche dei portali in pausa dopo un ripristino')} />}
      {portals.error && data.modules.some(readsPortal) && <LoadError message={portals.error} onRetry={portals.load} />}
      <section className={cardClass}>
        <CardHeader title={tr('Moduli')} count={data.modules.length} />
        {data.modules.length === 0 ? (
          <EmptyState title={tr('Nessun modulo')} description={tr('Wattly funziona anche senza. Un modulo aggiunge i fornitori, le PDA o il portale di un\'agenzia.')} />
        ) : (
          <ul className="divide-y divide-line">
            {data.modules.map((m) => {
              const [state, tone] = stateOf(m, data.allOff);
              const list = brings(m);
              return (
                <li key={m.id} data-module={m.id} className="p-4 flex flex-wrap items-start gap-3">
                  <div className="min-w-0 flex-1 basis-64 space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold text-sm text-slate-900 wrap-anywhere">{m.name}</span>
                      {m.version && <span className="text-muted">{tr('versione {{version}}', { version: m.version })}</span>}
                      <span className={`px-1.5 py-0.5 rounded font-semibold ${tone}`}>{state}</span>
                    </div>
                    {m.description && <p className="text-slate-700 wrap-anywhere">{m.description}</p>}
                    {m.reason && <p className="font-medium text-rose-700 wrap-anywhere">{m.reason}</p>}
                    {m.runningVersion && <p className="text-amber-800">{tr('Ora è in funzione la versione {{old}}: la {{version}} parte al prossimo avvio.', { old: m.runningVersion, version: m.version })}</p>}
                    {list.length > 0 ? <ul className="list-disc pl-4 text-slate-700 wrap-anywhere">{list.map((x) => <li key={x}>{x}</li>)}</ul>
                      : m.usable && !m.contents && <p className="text-muted">{tr('Che cosa aggiunge si vede dopo la prima accensione.')}</p>}
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {admin && m.usable && <Button size="sm" icon={<Download className="w-3.5 h-3.5" aria-hidden="true" />} aria-label={tr('Esporta {{name}}', { name: m.name })} onClick={() => setExporting(m)}>{tr('Esporta')}</Button>}
                    {m.enabled
                      ? <Button size="sm" loading={busy === m.id} aria-label={tr('Spegni {{name}}', { name: m.name })} onClick={() => void turn(m, false)}>{tr('Spegni')}</Button>
                      : m.usable && <Button size="sm" variant="primary" loading={busy === m.id} aria-label={tr('Accendi {{name}}', { name: m.name })} onClick={() => void turn(m, true)}>{tr('Accendi')}</Button>}
                    {admin && m.removable && <Button size="sm" variant="dangerOutline" icon={<Trash2 className="w-3.5 h-3.5" aria-hidden="true" />} aria-label={tr('Elimina {{name}}', { name: m.name })} onClick={() => setRemoving(m)}>{tr('Elimina')}</Button>}
                  </div>
                  {readsPortal(m) && portals.data && <ModulePortals moduleId={m.id} data={portals.data} onSaved={portals.load} />}
                </li>
              );
            })}
          </ul>
        )}
      </section>
      <section className={cardClass}>
        <CardHeader title={tr('Aggiungere o aggiornare un modulo')} />
        <div className="p-4 space-y-3">
          {admin && (
            <>
              <p className="text-slate-700">{tr('Con un file preso da «Esporta» di un altro Wattly: porta il programma e, se vuoi, i dati che ci sono dentro.')}</p>
              <div className="flex flex-wrap gap-2">
                <Button icon={<Upload className="w-4 h-4" aria-hidden="true" />} onClick={() => setImporting(true)}>{tr('Importa modulo')}</Button>
                <Button icon={<BookOpen className="w-4 h-4" aria-hidden="true" />} onClick={() => void download('/api/modules/guide', 'guida-moduli-personalizzabili-wattly.md')}>{tr('Scarica guida moduli (.md)')}</Button>
              </div>
            </>
          )}
          {!admin && (
            <Button icon={<BookOpen className="w-4 h-4" aria-hidden="true" />} onClick={() => void download('/api/modules/guide', 'guida-moduli-personalizzabili-wattly.md')}>{tr('Scarica guida moduli (.md)')}</Button>
          )}
          <details className="text-xs text-slate-700 pt-1">
            <summary className="cursor-pointer font-semibold text-slate-700">{tr('Installazione manuale da cartella')}</summary>
            <ol className="pt-2 list-decimal pl-5 space-y-1">
              <li>{tr('Copia la cartella del modulo dentro questa cartella del PC su cui gira Wattly:')} <span className="font-mono wrap-anywhere">{data.folder}</span></li>
              <li>{tr('Un modulo nuovo compare qui, spento: accendilo. Uno già acceso, se lo aggiorni, resta acceso.')}</li>
              <li>{tr('Riavvia Wattly.')}</li>
            </ol>
          </details>
        </div>
      </section>
      {removing && <ModuleRemove id={removing.id} name={removing.name} onExport={removing.usable ? () => setExporting(removing) : undefined} onClose={() => setRemoving(null)} onDone={() => { setRemoving(null); load(); }} />}
      {/* Dopo: si apre anche sopra «Elimina» */}
      {exporting && <ModuleExport id={exporting.id} name={exporting.name} onClose={() => setExporting(null)} />}
      {importing && <ModuleImport key={resumed?.id} job={resumed} onClose={() => { setImporting(false); setResumed(undefined); }} onDone={load} />}
    </div>
  );
}
