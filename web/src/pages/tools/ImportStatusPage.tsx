import { useCallback, useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { ArrowLeft, Upload } from 'lucide-react';
import { api } from '../../api/client';
import { useJobRunner, useResumedJob } from '../../api/jobs';
import { StatusImportPanel, SummaryBox, type Summary } from '../../components/records/StatusImportPanel';
import { Notice, PageHeader, buttonClass, CardHeader, cardClass, EmptyState, Field, LoadError, PageSkeleton, Select, useConfirmLeave, useGuardedLink } from '../../components/ui';
import { affiliationName } from '../../lib/affiliations';
import { usePortal } from '../../context/PortalContext';
import { tr } from '../../i18n';

/** `portalId`: portale letto da un modulo acceso, che legge anche il file. */
interface Source { key: string; name: string; portalId: number | null }

/** Pratiche → Aggiorna da file: aggiorna le pratiche già presenti dal file di un portale scaricato a mano. */
export function ImportStatusPage() {
  const { hasPortals } = usePortal();
  const [searchParams] = useSearchParams();
  // Da Pratiche dal portale si torna lì; altrimenti alle pratiche
  const fromPortal = searchParams.get('da') === 'portale';
  const backTo = fromPortal ? '/portali/pratiche' : '/pratiche';
  const backLabel = fromPortal ? tr('Torna allo stato sul portale') : tr('Torna alle pratiche');
  const [sources, setSources] = useState<Source[] | null>(null);
  const [loadErr, setLoadErr] = useState('');
  const [key, setKey] = useState('');
  const [busy, setBusy] = useState(false);
  const jobs = useJobRunner();
  /** Esito di un aggiornamento lasciato andare avanti da un'altra pagina */
  const [resumed, setResumed] = useState<Summary | null>(null);
  const [resumeErr, setResumeErr] = useState('');
  useResumedJob(['status-import'], (job) => {
    setBusy(true); setResumeErr('');
    jobs.follow<Summary>(job.id).then(setResumed).catch((e) => setResumeErr((e as Error).message)).finally(() => setBusy(false));
  });
  const confirmLeave = useConfirmLeave();
  const guardLink = useGuardedLink();
  /** Con un abbinamento cambiato a mano e non ancora usato, prima si chiede. */
  const choose = async (next: string) => { if (await confirmLeave('import-status')) setKey(next); };
  const load = useCallback(() => {
    setLoadErr('');
    api<{ affiliations: Source[] }>('/api/io/import/status').then((r) => setSources(r.affiliations)).catch((e) => setLoadErr((e as Error).message));
  }, []);
  useEffect(load, [load]);

  // Con un'affiliazione sola non c'è niente da scegliere
  const source = sources ? (sources.length === 1 ? sources[0] : sources.find((s) => s.key === key)) : undefined;

  return (
    <div className="space-y-4 max-w-5xl">
      <div className="space-y-2">
        <Link to={backTo} onClick={(e) => guardLink(e, backTo)} className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 tap-link">
          <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
          {backLabel}
        </Link>
        <PageHeader
          title={tr('Aggiorna da file')}
          subtitle={hasPortals ? tr('Carica l\'Excel o il CSV scaricato a mano dal portale quando il modulo non c\'è o non funziona.') : tr('Carica un Excel o un CSV per aggiornare gli stati e i dati delle pratiche già presenti.')}
        />
      </div>
      {resumeErr && <Notice tone="error">{resumeErr}</Notice>}
      {resumed && <SummaryBox summary={resumed} final />}
      {loadErr ? <LoadError message={loadErr} onRetry={load} /> : !sources ? <PageSkeleton /> : (
        <div className={cardClass}>
          <CardHeader level={3}
            title={hasPortals ? tr('Stati delle pratiche da un file del portale') : tr('Stati delle pratiche da un file')}
            info={hasPortals ? tr('Va bene l\'elenco delle pratiche scaricato a mano dal portale quando il modulo manca o non funziona.') : tr('Va bene l\'elenco delle pratiche ricevuto o scaricato da chi le gestisce.')}
          />
          {sources.length === 0 ? (
            <EmptyState
              title={tr('Ancora nessuna agenzia')}
              description={tr('Per leggere un file serve sapere con chi sono state fatte le pratiche: registra un mandato con un\'agenzia o diretto con un fornitore, poi collega le pratiche al mandato.')}
              action={<Link to="/fornitori/mandati" className={buttonClass('primary')}>{tr('Vai ai mandati')}</Link>}
            />
          ) : (
            <div className="p-4 space-y-4">
              <Field label={tr('Agenzia o fornitori diretti da cui viene il file')} className="max-w-sm">
                <Select value={source?.key || ''} disabled={busy || sources.length === 1} onChange={(e) => void choose(e.target.value)}>
                  {sources.length > 1 && <option value="">{tr('— scegli —')}</option>}
                  {sources.map((s) => <option key={s.key} value={s.key}>{affiliationName(s)}</option>)}
                </Select>
              </Field>
              {source && (source.portalId === null ? <StatusImportPanel key={source.key} affiliation={source.key} busy={busy} setBusy={setBusy} /> : <PortalFile key={source.key} portalId={source.portalId} importing={busy} setImporting={setBusy} />)}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/** File letto dal modulo del portale: conosce già le sue colonne e i suoi stati. */
function PortalFile({ portalId, importing, setImporting }: { portalId: number; importing: boolean; setImporting: (importing: boolean) => void }) {
  const [result, setResult] = useState<{ rows: number; updatedContracts: number; createdContracts: number; statusChanges: number; toCheck?: number } | null>(null);
  const [error, setError] = useState('');
  const jobs = useJobRunner();

  const handleImportCrm = async (file: File | undefined) => {
    if (!file) return;
    setImporting(true);
    setError('');
    setResult(null);
    try {
      const fd = new FormData();
      fd.append('file', file);
      fd.append('portalId', String(portalId));
      const res = await jobs.run<{ rows: number; updatedContracts: number; createdContracts: number; statusChanges: number; toCheck?: number }>('/api/io/import/portal-export', {
        method: 'POST',
        body: fd
      });
      setResult(res);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setImporting(false);
    }
  };

  return (
    <>
      <label className={buttonClass('primary')}>
        <Upload className="w-4 h-4" aria-hidden="true" />
        {importing ? tr('Elaborazione…') : tr('Scegli il file Excel')}
        <input type="file" accept=".xlsx" className="hidden" onChange={(e) => handleImportCrm(e.target.files?.[0])} />
      </label>
      {error && <Notice tone="error">{error}</Notice>}
      {result && (
        <Notice tone="success" role="status">
          {tr('Import completato: {{rows}} righe · {{updatedContracts}} pratiche aggiornate · {{createdContracts}} nuove · {{statusChanges}} cambi di stato.', { rows: result.rows, updatedContracts: result.updatedContracts, createdContracts: result.createdContracts, statusChanges: result.statusChanges })}
        </Notice>
      )}
      {Boolean(result?.toCheck) && (
        <Notice tone="warning" role="status">
          {tr('Da controllare: {{n}}. Possono essere pratiche già in archivio con il codice di un altro agente.', { n: result!.toCheck! })}{' '}
          <Link to="/portali/pratiche?gruppo=controllo" className="font-semibold underline">{tr('Pratiche dal portale')}</Link>
        </Notice>
      )}
    </>
  );
}
