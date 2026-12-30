import React, { useCallback, useEffect, useRef, useState } from 'react';
import { History, Loader2, Search } from 'lucide-react';
import { api, ApiError, fieldErrorOf, RESTARTING_EVENT, serverInstance, type FieldError } from '../../api/client';
import { Button, CardHeader, cardClass, Dialog, Field, Input, Notice, ScrollBox } from '../../components/ui';
import { useAuth } from '../../context/AuthContext';
import { usePortal } from '../../context/PortalContext';
import { tr } from '../../i18n';
import { fmtDateTime, fmtNumber } from '../../lib/format';

type CopyState = 'checking' | 'ok' | 'damaged' | 'foreign' | 'newer' | 'unreadable';
interface Copy {
  name: string; at: string; bytes: number; totalBytes?: number; slot?: number | null; format?: 2 | 1; otherPc?: string;
  state: CopyState; version: number | null; passwords: 'ok' | 'unreadable' | 'none'; needed: number; clients?: number; contracts?: number;
}
interface Listing {
  aside: string; folder: string; hasKey: boolean; checking: boolean; latest: number; free: number;
  folders: Array<{ name: string; files: number; bytes: number }>; copies: Copy[];
}
interface Status { canRestart: boolean; job: { id: string; copy: string; step: string; copied: number; total: number } | null; failure: { id: string; copy: string; at: string; error: string } | null }

const size = (b: number) => (b < 1024 ** 3 ? tr('{{v}} MB', { v: fmtNumber(b / 1024 ** 2, 1) }) : tr('{{v}} GB', { v: fmtNumber(b / 1024 ** 3, 1) }));
/** Senza clienti né pratiche: succede con la copia di un'installazione nuova, e dalla data non si capisce. */
const isEmpty = (c: Copy) => c.clients === 0 && c.contracts === 0;
const contents = (c: Copy) => tr('Clienti: {{clients}} · Pratiche: {{contracts}}', { clients: fmtNumber(c.clients ?? 0), contracts: fmtNumber(c.contracts ?? 0) });
/** Ciò che dice di una copia: quelle non utilizzabili si vedono lo stesso, con il motivo. */
const stateText = (c: Copy, latest: number): string => {
  switch (c.state) {
    case 'checking': return tr('Controllo in corso…');
    case 'ok': return c.version !== null && c.version < latest ? tr('Utilizzabile, verrà aggiornata a questa versione') : tr('Utilizzabile');
    case 'damaged': return tr('Danneggiata o incompleta');
    case 'foreign': return tr('Non è un database di Wattly');
    case 'newer': return tr('Di una versione più nuova: aggiorna prima Wattly');
    default: return tr('Non si legge, forse è in uso: riprova');
  }
};

/** Ripristino di una copia, solo per il ruolo Amministratore: lo stesso controllo è sul server. */
export function RestoreSection({ dir }: { dir: string }) {
  const { user } = useAuth();
  const [folder, setFolder] = useState('');
  const [asked, setAsked] = useState('');
  const [list, setList] = useState<Listing | null>(null);
  const [status, setStatus] = useState<Status | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<FieldError | null>(null);
  const [chosen, setChosen] = useState<Copy | null>(null);
  /** Ripristino da seguire: chiesto da qui, o già in corso quando si apre la pagina. */
  const [following, setFollowing] = useState<{ id: string; instance: string; aside: string } | null>(null);
  const admin = user?.role === 'admin';

  const readStatus = useCallback(() => {
    if (!admin) return;
    void (async () => {
      try {
        const [now, instance] = await Promise.all([api<Status>('/api/system/restore'), serverInstance()]);
        setStatus(now);
        if (now.job && instance) setFollowing({ id: now.job.id, instance, aside: '' });
      } catch { /* la sezione resta utilizzabile: il server ricontrolla tutto */ }
    })();
  }, [admin]);
  useEffect(readStatus, [readStatus]);

  const read = useCallback(async (where: string, refresh: boolean) => {
    try {
      setList(await api<Listing>(`/api/system/restore/copies?folder=${encodeURIComponent(where)}${refresh ? '&refresh=1' : ''}`));
      setErr(null);
    } catch (e) { setList(null); setErr(fieldErrorOf(e)); }
  }, []);

  // Lo stato di ogni copia arriva mentre si controlla
  useEffect(() => {
    if (!list?.checking) return;
    const t = window.setTimeout(() => void read(asked, false), 1000);
    return () => window.clearTimeout(t);
  }, [list, asked, read]);

  if (!admin) return null;

  const search = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    const where = folder.trim();
    setAsked(where);
    await read(where, true);
    setBusy(false);
  };
  const files = list?.folders.filter((f) => f.files > 0) ?? [];

  return (
    <section className={cardClass}>
      <CardHeader level={3} title={tr('Ripristina una copia')} info={tr('Se Wattly non si apre più, si può ripristinare anche senza la pagina: il README spiega come, con ripristina_backup.ps1.')} />
      <div className="p-4 space-y-3 text-xs">
        <p className="text-slate-700">{tr('Riporta clienti, pratiche e impostazioni a com\'erano in una copia. I dati di adesso si mettono da parte, non si eliminano.')}</p>
        {status && !status.canRestart && <Notice tone="warning">{tr('Da qui non si può: un ripristino finisce con un riavvio, e nessuno riaccenderebbe Wattly. Chiudilo e riaprilo come fai di solito, poi torna qui.')}</Notice>}
        {status?.failure && !following && (
          <Notice tone="error" title={tr('Ripristino non riuscito il {{at}}', { at: fmtDateTime(status.failure.at) })}>
            <p className="mt-1 wrap-anywhere">{status.failure.copy}: {status.failure.error}</p>
            <p className="mt-1">{tr('I dati sono rimasti com\'erano: puoi continuare a lavorare.')}</p>
          </Notice>
        )}
        <form onSubmit={(e) => void search(e)} className="space-y-3">
          <Field label={tr('Cartella in cui cercare')} error={err?.field === 'folder' && err.text} hint={tr('Vuoto = cartella impostata qui sopra. Per un\'altra scrivi il percorso completo, sul PC su cui gira Wattly: è quella che contiene «db».')}>
            <Input value={folder} onChange={(e) => setFolder(e.target.value)} placeholder={dir} className="font-mono" />
          </Field>
          <Button type="submit" loading={busy} icon={<Search className="w-4 h-4" aria-hidden="true" />}>{tr('Cerca le copie')}</Button>
        </form>
        {err && err.field !== 'folder' && <div role="alert" className="text-rose-700 font-medium">{err.text}</div>}
        {list && (
          <div className="space-y-2">
            <div className="text-slate-600">{tr('Cartella:')} <span className="font-mono break-all">{list.folder}</span></div>
            <div className="text-slate-600">
              {list.hasKey ? tr('Chiave delle password: c\'è.') : tr('Chiave delle password: manca.')}{' '}
              {files.length > 0
                ? tr('File salvati: {{list}}.', { list: files.map((f) => `${f.name} (${f.files})`).join(', ') })
                : tr('Nessun file salvato oltre al database.')}
            </div>
            <ScrollBox height="md" className="border border-line rounded-md">
              <ul className="divide-y divide-line" aria-label={tr('Copie trovate')}>
                {list.copies.map((c) => (
                  <li key={c.name} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
                    <div className="min-w-0">
                      <div className="font-semibold text-slate-900 flex flex-wrap items-center gap-1.5">
                        {c.slot != null && <span className="px-1.5 py-0.5 rounded bg-sky-100 text-brand font-mono text-xs">#{String(c.slot).padStart(2, '0')}</span>}
                        <span>{fmtDateTime(c.at)}</span>
                        {c.format === 1 && <span className="px-1.5 py-0.5 rounded bg-slate-200 text-slate-700 font-normal">v1</span>}
                      </div>
                      {c.otherPc && <div className="text-amber-800">{tr('Di un\'altra installazione: {{name}}', { name: c.otherPc })}</div>}
                      <div className="text-slate-600">{size(c.totalBytes && c.totalBytes > c.bytes ? c.totalBytes : c.bytes)}{c.version !== null && ` · ${tr('database versione {{n}}', { n: c.version })}`}</div>
                      {c.clients !== undefined && <div className={isEmpty(c) ? 'text-amber-800 font-medium' : 'text-slate-600'}>{isEmpty(c) ? tr('Vuota: nessun cliente e nessuna pratica') : contents(c)}</div>}
                      <div className={c.state === 'ok' ? 'text-emerald-800' : c.state === 'checking' ? 'text-muted' : 'text-rose-700'}>{stateText(c, list.latest)}</div>
                    </div>
                    {c.state === 'ok' && <Button disabled={status?.canRestart === false} onClick={() => setChosen(c)} aria-label={tr('Ripristina la copia del {{at}}', { at: fmtDateTime(c.at) })} icon={<History className="w-4 h-4" aria-hidden="true" />}>{tr('Ripristina…')}</Button>}
                  </li>
                ))}
              </ul>
            </ScrollBox>
          </div>
        )}
      </div>
      {chosen && list && <ConfirmRestore copy={chosen} list={list} folder={asked} onClose={() => setChosen(null)} onStarted={(s) => { setChosen(null); setFollowing(s); }} />}
      {following && <RestoreProgress {...following} onClose={() => { setFollowing(null); readStatus(); }} />}
    </section>
  );
}

const DIALOG = 'm-auto w-[calc(100%-2rem)] max-w-lg max-h-[90dvh] overflow-y-auto bg-white text-slate-900 rounded-lg shadow-xl backdrop:bg-black/50';

function ConfirmRestore({ copy, list, folder, onClose, onStarted }: { copy: Copy; list: Listing; folder: string; onClose: () => void; onStarted: (s: { id: string; instance: string; aside: string }) => void }) {
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<FieldError | null>(null);
  const at = fmtDateTime(copy.at);
  const { hasPortals } = usePortal();
  const noSpace = list.free < copy.needed;

  const start = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true); setErr(null);
    try {
      onStarted(await api<{ id: string; instance: string; aside: string }>('/api/system/restore', { method: 'POST', body: JSON.stringify({ folder, copy: copy.name, password }) }));
    } catch (ex) { setErr(fieldErrorOf(ex)); setBusy(false); }
  };

  return (
    <Dialog onClose={() => { if (!busy) onClose(); }} aria-labelledby="restore-title" className={DIALOG}>
      <form onSubmit={(e) => void start(e)} className="p-5 space-y-4 text-xs">
        <h2 id="restore-title" className="text-sm font-semibold">{tr('Ripristinare la copia del {{at}}?', { at })}</h2>
        {isEmpty(copy)
          ? <Notice tone="warning">{tr('Questa copia è vuota: dopo il ripristino non vedrai nessun cliente e nessuna pratica.')}</Notice>
          : copy.clients !== undefined && <p className="text-slate-700">{contents(copy)}</p>}
        <ul className="list-disc pl-5 space-y-1.5 text-slate-700 wrap-anywhere">
          <li>{tr('Database, chiave delle password e file tornano come nella copia.')}</li>
          <li><strong>{tr('Quello che è stato inserito o modificato dopo il {{at}} non sarà più in Wattly.', { at })}</strong> {tr('Resta in una cartella messa da parte accanto ai dati, che si chiamerà {{name}} con data e ora.', { name: list.aside })}</li>
          <li>{tr('Anche il registro delle attività torna quello della copia.')}</li>
          <li>{tr('Utenti e password sono quelli della copia: tutti, te compreso, devono entrare di nuovo.')}</li>
          <li>{tr('I file caricati non hanno una data: tornano gli ultimi salvati, non quelli di quel giorno.')}</li>
          {copy.passwords === 'unreadable' && <li className="text-rose-700 font-medium">{hasPortals ? tr('La chiave di questa copia non c\'è: le password salvate dei portali e della posta non si leggono e andranno inserite di nuovo.') : tr('La chiave di questa copia non c\'è: le password salvate non si leggono e andranno inserite di nuovo.')}</li>}
          <li>{tr('Un modulo resta acceso solo se è acceso adesso e nella copia ha gli stessi file: gli altri tornano spenti, e li riaccendi tu in Impostazioni → Moduli.')}</li>
          <li>{tr('Cartella e orario delle copie di sicurezza restano quelli di adesso.')}</li>
          <li>{tr('Prima Wattly salva una copia dei dati di adesso, poi si riavvia. Se la copia non si apre, tornano da soli i dati di prima.')}</li>
          <li className={noSpace ? 'text-rose-700 font-medium' : undefined}>{tr('Spazio necessario sul disco: {{needed}}. Libero: {{free}}.', { needed: size(copy.needed), free: size(list.free) })}</li>
        </ul>
        <Field label={tr('La tua password')} error={err?.field === 'password' && err.text}>
          <Input type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
        </Field>
        {err && err.field !== 'password' && <div role="alert" className="text-rose-700 font-medium">{err.text}</div>}
        <div className="flex flex-wrap justify-end gap-2">
          <Button onClick={onClose} disabled={busy}>{tr('Annulla')}</Button>
          <Button type="submit" variant="danger" loading={busy} disabled={noSpace || !password}>{tr('Ripristina questa copia')}</Button>
        </div>
      </form>
    </Dialog>
  );
}

/** Senza risposta per tanto: è un riavvio lento, o Wattly non è ripartito. Lo dice ServerNotice. */
const SILENCE_MS = 60_000;

/**
 * Segue la preparazione; quando Wattly si chiude, l'attesa e la nuova apertura della pagina sono di ServerNotice. Una richiesta persa non
 * basta per dirlo: può essere la rete, e finché risponde lo stesso server si continua a seguire.
 */
function RestoreProgress({ id, instance, aside, onClose }: { id: string; instance: string; aside: string; onClose: () => void }) {
  const [job, setJob] = useState<Status['job']>(null);
  const [error, setError] = useState('');
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  useEffect(() => {
    let stopped = false;
    let timer: number | undefined;
    let heard = Date.now();
    const again = (ms: number) => { timer = window.setTimeout(poll, ms); };
    const poll = async () => {
      let now: Status | null = null;
      try { now = await api<Status>('/api/system/restore'); } catch (e) {
        // Accesso scaduto, chiuso da un'altra scheda, o già ripartito con gli utenti della copia: si ricarica, e si rientra
        if (!stopped && e instanceof ApiError && [401, 403].includes(e.status)) { window.location.reload(); return; }
      }
      if (stopped) return;
      if (now?.failure?.id === id) { setError(now.failure.error); return; }
      if (now?.job?.id === id && now.job.step !== 'riavvio') { heard = Date.now(); setJob(now.job); again(700); return; }
      if (now?.job?.step !== 'riavvio') {
        const server = await serverInstance();
        if (stopped) return;
        if (server === instance) {
          if (now) { closeRef.current(); return; } // finito, e intanto ne è stato chiesto un altro
          heard = Date.now();
        }
        if (server === instance || (!server && Date.now() - heard < SILENCE_MS)) { again(1000); return; }
      }
      window.dispatchEvent(new CustomEvent(RESTARTING_EVENT, { detail: instance }));
      closeRef.current();
    };
    void poll();
    return () => { stopped = true; window.clearTimeout(timer); };
  }, [id, instance]);

  return (
    <Dialog onClose={() => { if (error) onClose(); }} role="alertdialog" aria-labelledby="restore-progress" className={DIALOG}>
      <div className="p-5 space-y-3 text-xs">
        <h2 id="restore-progress" className="text-sm font-semibold">{error ? tr('Ripristino non riuscito') : tr('Ripristino in corso…')}</h2>
        {error ? (
          <>
            <p role="alert" className="text-rose-700 font-medium">{error}</p>
            <p className="text-slate-700">{tr('I dati sono rimasti com\'erano: puoi continuare a lavorare.')}</p>
            <div className="flex justify-end"><Button data-autofocus onClick={onClose}>{tr('Chiudi')}</Button></div>
          </>
        ) : (
          <>
            <p className="flex items-center gap-2 text-slate-700" role="status">
              <Loader2 className="w-4 h-4 animate-spin text-brand" aria-hidden="true" />
              {job?.step === 'salvataggio' ? tr('Copia di sicurezza dei dati di adesso…')
                : job?.step === 'copia' && job.total > 0 ? tr('Preparazione della copia: {{done}} di {{total}}', { done: size(job.copied), total: size(job.total) })
                  : tr('Controllo della copia…')}
            </p>
            <p className="text-slate-700">{tr('Poi Wattly si riavvia da solo e dovrai entrare di nuovo. Non spegnere il PC su cui gira.')}</p>
            {aside && <p className="text-slate-700">{tr('I dati di adesso andranno nella cartella {{aside}}.', { aside })}</p>}
          </>
        )}
      </div>
    </Dialog>
  );
}
