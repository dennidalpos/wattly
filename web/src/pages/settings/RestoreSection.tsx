import React, { useCallback, useEffect, useRef, useState } from 'react';
import { FolderOpen, History, Loader2, Search, Trash2 } from 'lucide-react';
import { api, ApiError, fieldErrorOf, RESTARTING_EVENT, serverInstance, type FieldError } from '../../api/client';
import { Button, CardHeader, cardClass, Dialog, Field, Input, Notice, ScrollBox, useToast } from '../../components/ui';
import { useConfirm } from '../../components/ui/ConfirmDialog';
import { useFolderPicker } from '../../components/ui/FolderPickerModal';
import { useAuth } from '../../context/AuthContext';
import { usePortal } from '../../context/PortalContext';
import { tr } from '../../i18n';
import { fmtDateTime, fmtNumber } from '../../lib/format';
import { useLatest } from '../../lib/useLatest';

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

/** Ripristino e gestione delle copie, solo per il ruolo Amministratore: lo stesso controllo è sul server. */
export function RestoreSection({ dir, refreshKey = 0, onCopiesChanged }: { dir: string; refreshKey?: number; onCopiesChanged?: () => void }) {
  const { user } = useAuth();
  const confirm = useConfirm();
  const toast = useToast();
  const admin = user?.role === 'admin';
  const folderPicker = useFolderPicker(admin);
  const [folder, setFolder] = useState('');
  /** `asked` è la cartella di queste copie: si ripristina e si elimina lì, anche se intanto se ne cerca un'altra. */
  const [list, setList] = useState<(Listing & { asked: string }) | null>(null);
  const start = useLatest();
  const [status, setStatus] = useState<Status | null>(null);
  const [busy, setBusy] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const [err, setErr] = useState<FieldError | null>(null);
  const [chosen, setChosen] = useState<Copy | null>(null);
  /** Ripristino da seguire: chiesto da qui, o già in corso quando si apre la pagina. */
  const [following, setFollowing] = useState<{ id: string; instance: string; aside: string } | null>(null);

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
    const isLast = start();
    try {
      const next = await api<Listing>(`/api/system/restore/copies?folder=${encodeURIComponent(where)}${refresh ? '&refresh=1' : ''}`);
      if (!isLast()) return;
      setList({ ...next, asked: where });
      setSelected((prev) => new Set([...prev].filter((n) => next.copies.some((c) => c.name === n))));
      setErr(null);
    } catch (e) { if (!isLast()) return; setList(null); setSelected(new Set()); setErr(fieldErrorOf(e)); }
  }, [start]);

  // Aggiorna l'elenco se già aperto quando cambiano le copie dalla card superiore
  const lastRefresh = useRef(refreshKey);
  useEffect(() => {
    if (refreshKey === lastRefresh.current) return;
    lastRefresh.current = refreshKey;
    if (list) void read(list.asked, true);
  }, [refreshKey, list, read]);

  // Lo stato di ogni copia arriva mentre si controlla
  useEffect(() => {
    if (!list?.checking) return;
    const t = window.setTimeout(() => void read(list.asked, false), 1000);
    return () => window.clearTimeout(t);
  }, [list, read]);

  if (!admin) return null;

  const find = async (where: string) => {
    setBusy(true);
    // Le copie di due cartelle possono avere gli stessi nomi: la selezione non passa dall'una all'altra
    setSelected(new Set());
    await read(where, true);
    setBusy(false);
  };

  const search = async (e: React.FormEvent) => {
    e.preventDefault();
    await find(folder.trim());
  };

  const browse = async () => {
    const picked = await folderPicker.pick({ initialDir: folder.trim() || dir, title: tr('Scegli la cartella in cui cercare le copie') });
    if (!picked) return;
    setFolder(picked);
    await find(picked);
  };

  const removeCopies = async (targets: Copy[]) => {
    if (!targets.length || !list) return;
    const where = list.asked;
    const details = targets.slice(0, 8).map((c) => `• ${fmtDateTime(c.at)} (${c.name})${c.clients !== undefined ? ` — ${contents(c)}` : ''}`).join('\n');
    const more = targets.length > 8 ? `\n${tr('e altre {{n}} copie', { n: targets.length - 8 })}` : '';
    const message = [
      details + more,
      tr('I file collegati tramite hardlink nelle altre copie conservate restano integri.'),
      tr('Gli slot delle copie di questa installazione verranno rinumerati automaticamente.'),
      tr('Questa operazione non si può annullare.')
    ].join('\n\n');
    const ok = await confirm({
      title: targets.length === 1 ? tr('Eliminare questa copia di backup?') : tr('Eliminare {{n}} copie di backup?', { n: targets.length }),
      message,
      confirmLabel: targets.length === 1 ? tr('Elimina copia') : tr('Elimina copie'),
      danger: true
    });
    if (!ok) return;
    setDeleting(true);
    try {
      const r = await api<{ deleted: string[]; failed: Array<{ name: string; error: string }> }>('/api/system/restore/copies/delete', {
        method: 'POST',
        body: JSON.stringify({ folder: where, copies: targets.map((c) => c.name) })
      });
      if (r.deleted.length) toast.success(r.deleted.length === 1 ? tr('Copia eliminata.') : tr('{{n}} copie eliminate.', { n: r.deleted.length }));
      if (r.failed.length) toast.error(tr('Non eliminate: {{list}}', { list: r.failed.map((f) => `${f.name} (${f.error})`).join('; ') }));
      setSelected(new Set());
      onCopiesChanged?.();
      await read(where, true);
    } catch (e) {
      toast.error(tr('Eliminazione non riuscita: {{message}}', { message: (e as Error).message }));
    } finally {
      setDeleting(false);
    }
  };

  const toggleSelect = (name: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(name)) next.delete(name); else next.add(name);
      return next;
    });
  };

  const files = list?.folders.filter((f) => f.files > 0) ?? [];
  const brokenCopies = list?.copies.filter((c) => ['damaged', 'foreign'].includes(c.state)) ?? [];
  const selectedCopies = list?.copies.filter((c) => selected.has(c.name)) ?? [];

  return (
    <section className={cardClass}>
      <CardHeader level={3} title={tr('Ripristina una copia')} info={<>{tr('Riporta clienti, pratiche e impostazioni a com\'erano in una copia. I dati di adesso si mettono da parte, non si eliminano.')} {tr('Se Wattly non si apre più, si può ripristinare anche senza la pagina: il README spiega come, con ripristina_backup.ps1.')}</>} />
      <div className="p-4 space-y-3 text-xs">
        {status && !status.canRestart && <Notice tone="warning">{tr('Da qui non si può: un ripristino finisce con un riavvio, e nessuno riaccenderebbe Wattly. Chiudilo e riaprilo come fai di solito, poi torna qui.')}</Notice>}
        {status?.failure && !following && (
          <Notice tone="error" title={tr('Ripristino non riuscito il {{at}}', { at: fmtDateTime(status.failure.at) })}>
            <p className="mt-1 wrap-anywhere">{status.failure.copy}: {status.failure.error}</p>
            <p className="mt-1">{tr('I dati sono rimasti com\'erano: puoi continuare a lavorare.')}</p>
          </Notice>
        )}
        <form onSubmit={(e) => void search(e)} className="space-y-3">
          <div className="flex items-start gap-2">
            <Field className="flex-1 min-w-0" label={tr('Cartella in cui cercare')} error={err?.field === 'folder' && err.text} hint={tr('Vuoto = cartella impostata qui sopra. Per un\'altra scrivi il percorso completo o sfoglia con il pulsante.')}>
              <Input value={folder} onChange={(e) => setFolder(e.target.value)} placeholder={dir} className="font-mono" />
            </Field>
            <Button
              type="button"
              loading={folderPicker.picking}
              onClick={() => void browse()}
              icon={<FolderOpen className="w-4 h-4" aria-hidden="true" />}
              className="shrink-0 mt-[22px]"
            >
              {tr('Sfoglia…')}
            </Button>
          </div>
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
            {(selectedCopies.length > 0 || brokenCopies.length > 0) && (
              <div className="flex flex-wrap items-center gap-2 rounded-md border border-line bg-head px-3 py-2">
                {selectedCopies.length > 0 && (
                  <>
                    <span className="font-semibold text-slate-800">{selectedCopies.length === 1 ? tr('1 copia selezionata') : tr('{{n}} copie selezionate', { n: selectedCopies.length })}</span>
                    <Button size="xs" variant="dangerOutline" loading={deleting} onClick={() => void removeCopies(selectedCopies)} icon={<Trash2 className="w-3.5 h-3.5" aria-hidden="true" />}>
                      {tr('Elimina selezionate')}
                    </Button>
                    <Button size="xs" variant="link" onClick={() => setSelected(new Set())}>{tr('Annulla selezione')}</Button>
                  </>
                )}
                {brokenCopies.length > 0 && (
                  <Button size="xs" variant="dangerOutline" loading={deleting} onClick={() => void removeCopies(brokenCopies)} className="ml-auto" icon={<Trash2 className="w-3.5 h-3.5" aria-hidden="true" />}>
                    {tr('Pulisci danneggiate ({{n}})', { n: brokenCopies.length })}
                  </Button>
                )}
              </div>
            )}
            <ScrollBox height="md" className="border border-line rounded-md">
              <ul className="divide-y divide-line" aria-label={tr('Copie trovate')}>
                {list.copies.map((c) => (
                  <li key={c.name} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
                    <div className="flex items-start gap-2.5 min-w-0">
                      <input
                        type="checkbox"
                        checked={selected.has(c.name)}
                        onChange={() => toggleSelect(c.name)}
                        aria-label={tr('Seleziona copia {{name}}', { name: c.name })}
                        className="mt-0.5 cursor-pointer"
                      />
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
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                      {c.state === 'ok' && <Button disabled={status?.canRestart === false} onClick={() => setChosen(c)} aria-label={tr('Ripristina la copia del {{at}}', { at: fmtDateTime(c.at) })} icon={<History className="w-4 h-4" aria-hidden="true" />}>{tr('Ripristina…')}</Button>}
                      <Button
                        variant="dangerOutline"
                        size="sm"
                        disabled={deleting}
                        onClick={() => void removeCopies([c])}
                        aria-label={tr('Elimina la copia {{name}}', { name: c.name })}
                        icon={<Trash2 className="w-3.5 h-3.5" aria-hidden="true" />}
                      >
                        {tr('Elimina')}
                      </Button>
                    </div>
                  </li>
                ))}
              </ul>
            </ScrollBox>
          </div>
        )}
      </div>
      {chosen && list && <ConfirmRestore copy={chosen} list={list} folder={list.asked} onClose={() => setChosen(null)} onStarted={(s) => { setChosen(null); setFollowing(s); }} />}
      {following && <RestoreProgress {...following} onClose={() => { setFollowing(null); readStatus(); }} />}
      {folderPicker.dialog}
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
