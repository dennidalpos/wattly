import React, { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, CheckCircle2, Copy, ExternalLink, Link2, Loader2, RefreshCw, Unlink } from 'lucide-react';
import { api, can } from '../../api/client';
import { copyText } from '../../lib/clipboard';
import { useAuth } from '../../context/AuthContext';
import { fmtDateTime, syncResultText, type PortalInfo, usePortal } from '../../context/PortalContext';
import { PausedNotice } from '../../components/layout/RestoreOutcomeNotice';
import { useConfirm } from '../../components/ui/ConfirmDialog';
import { Checkbox, Button, buttonClass, Field, Input, Notice, useToast, useUnsavedChanges, CardHeader, cardClass } from '../../components/ui';
import { useMandateData } from './data';
import { isWebAddress } from '@shared/validators';
import { messageToEnglish } from '@shared/messages-en';
import { lang, tr } from '../../i18n';

/** Stato del portale, ultimo e prossimo aggiornamento, e il suo pulsante. Senza password salvata la chiede sul momento, senza nome utente apre le credenziali. */
function SyncStrip({ p, onCredentials }: { p: PortalInfo; onCredentials: () => void }) {
  const { sync, paused } = usePortal();
  const [askPassword, setAskPassword] = useState(false);
  const [password, setPassword] = useState('');
  const [starting, setStarting] = useState(false);
  const [err, setErr] = useState('');
  const acc = p.account!;
  const running = p.job?.status === 'running';

  const start = async (pwd?: string) => {
    if (!acc.username) { onCredentials(); return; }
    if (!pwd && !acc.hasSavedPassword) { setAskPassword(true); return; }
    setErr(''); setStarting(true);
    try {
      // Chi lo chiede a mano vuole anche i documenti di adesso; quello automatico li rilegge al massimo ogni 12 ore
      await sync(p.id, { forceDocuments: true, ...(pwd && { password: pwd }) });
      setAskPassword(false);
      setPassword('');
    } catch (e) { setErr((e as Error).message); } finally { setStarting(false); }
  };

  const [Icon, tone, text] = running ? [Loader2, 'text-brand', p.job!.currentStep] as const
    : [...(acc.lastSyncStatus === 'ok' ? [CheckCircle2, 'text-emerald-700'] as const
      : acc.lastSyncStatus === 'partial' ? [AlertTriangle, 'text-amber-700'] as const
        : acc.lastSyncStatus ? [AlertTriangle, 'text-rose-700'] as const
          : [RefreshCw, 'text-muted'] as const), syncResultText(acc.lastSyncStatus)] as const;
  const next = !isWebAddress(p.baseUrl) ? tr('fermo, manca l\'indirizzo')
    : !p.schedule.enabled ? tr('spento per questo portale')
    : !acc.hasSavedPassword ? tr('serve la password salvata')
      : !acc.autoSync ? tr('spento per il tuo accesso')
        : paused ? tr('in pausa dopo un ripristino')
        : !p.nextSyncAt ? '—'
          : Date.parse(p.nextSyncAt) <= Date.now() ? tr('tra pochi minuti') : fmtDateTime(p.nextSyncAt);

  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-line bg-page p-3 text-xs" data-portal={p.id}>
      <div className="min-w-0 space-y-0.5" role="status">
        <div className="flex items-center gap-1.5 text-sm font-semibold text-slate-900"><Icon className={`w-4 h-4 shrink-0 ${tone} ${running ? 'animate-spin' : ''}`} aria-hidden="true" /> {text}</div>
        <div className="text-slate-700">{tr('Ultimo aggiornamento:')} {fmtDateTime(acc.lastSyncAt)}</div>
        <div className="text-slate-700">{tr('Prossimo automatico:')} {next}</div>
      </div>
      {askPassword ? (
        <form onSubmit={(e) => { e.preventDefault(); void start(password); }} className="flex items-center gap-2">
          <Input type="password" required autoFocus autoComplete="off" aria-label={tr('Password {{name}}', { name: p.name })} placeholder={tr('Password {{name}}', { name: p.name })} value={password} onChange={(e) => setPassword(e.target.value)} className="w-44" />
          <Button type="submit" variant="primary" loading={starting}>{tr('Avvia')}</Button>
        </form>
      ) : (
        <Button variant="primary" onClick={() => void start()} loading={starting || running} disabled={!isWebAddress(p.baseUrl)} icon={<RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />} aria-label={tr('Aggiorna ora {{name}}', { name: p.name })} title={tr('Scarica stati pratiche, provvigioni e modulistica aggiornati dal portale')}>
          {running ? tr('Aggiornamento…') : tr('Aggiorna ora')}
        </Button>
      )}
      {err && <div role="alert" className="basis-full text-rose-700 font-medium">{err}</div>}
    </div>
  );
}

function PortalCard({ p, usedBy }: { p: PortalInfo; usedBy: string }) {
  const confirm = useConfirm();
  const { user } = useAuth();
  const { reload, sync } = usePortal();
  const [username, setUsername] = useState(p.account?.username || '');
  const [password, setPassword] = useState('');
  const [savePassword, setSavePassword] = useState(p.account ? p.account.hasSavedPassword : true);
  const [autoSync, setAutoSync] = useState(p.account ? p.account.autoSync : true);
  const [editing, setEditing] = useState(!p.account);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const toast = useToast();
  const consoleRef = useRef<HTMLPreElement>(null);
  // D14: credenziali scritte e non ancora verificate contano come modifiche non salvate.
  useUnsavedChanges(`portal-account-${p.id}`, editing && (password !== '' || username.trim() !== (p.account?.username || '')));

  const connect = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr(''); setBusy(true);
    try {
      const r = await api<{ displayName: string | null }>(`/api/portal/${p.id}/account`, {
        method: 'PUT',
        body: JSON.stringify({ username: username.trim(), password, savePassword, autoSync })
      });
      setPassword('');
      setEditing(false);
      toast.success(tr('Collegato{{v}}. Avvio il primo aggiornamento…', { v: r.displayName ? tr(' come {{displayName}}', { displayName: r.displayName }) : '' }));
      await reload();
      await sync(p.id, savePassword ? {} : { password });
    } catch (e2) {
      setErr((e2 as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const disconnect = async () => {
    if (!(await confirm(tr('Scollegare l\'account {{name}}? Le pratiche già scaricate restano nel gestionale.', { name: p.name })))) return;
    setErr('');
    try {
      await api(`/api/portal/${p.id}/account`, { method: 'DELETE' });
      setEditing(true);
      await reload();
    } catch (e) { setErr((e as Error).message); }
  };

  const toggleAuto = async (v: boolean) => {
    setAutoSync(v); setErr('');
    try {
      await api(`/api/portal/${p.id}/account`, { method: 'PATCH', body: JSON.stringify({ autoSync: v }) });
    } catch (e) {
      setAutoSync(!v); // non salvato: la casella torna com'era
      setErr((e as Error).message);
      return;
    }
    await reload().catch(() => {});
  };

  const job = p.job;
  const run = p.lastRun;
  const consoleStatus = job?.status ?? (run?.status === 'ok' || run?.status === 'partial' || run?.status === 'error' ? run.status : null);
  const consoleFinishedAt = job?.finishedAt ?? run?.finished_at ?? null;
  const consoleErrors = job?.result.errors ?? run?.summary?.errors ?? [];
  const consoleLines = job ? job.log : (run?.log ?? []);
  useEffect(() => {
    if (job?.status === 'running' && consoleRef.current) {
      consoleRef.current.scrollTop = consoleRef.current.scrollHeight;
    }
  }, [job?.status, consoleLines.length]);
  const copyLog = async () => {
    if (!consoleLines.length) return;
    const ok = await copyText(consoleLines.join('\n'));
    if (ok) toast.success(tr('Log copiato negli appunti.'));
    else toast.error(tr('Impossibile copiare negli appunti.'));
  };
  /** Senza indirizzo non si può entrare */
  const ready = isWebAddress(p.baseUrl);
  const autoLabel = p.schedule.enabled
    ? tr('Aggiorna da solo ogni giorno dalle {{hour}}:00', { hour: String(p.schedule.hour).padStart(2, '0') })
    : tr('Aggiorna da solo ogni giorno (ora spento per questo portale)');

  return (
    <section className={`${cardClass}`}>
      <CardHeader
        title={p.name}
        info={tr('Ogni agente collega il proprio account. I dati scaricati restano nel suo portafoglio.')}
        actions={p.account?.username && !editing && (
          <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-800 bg-emerald-100 px-2 py-1 rounded">
            <CheckCircle2 className="w-3.5 h-3.5" /> {tr('Collegato{{v}}', { v: p.account.displayName ? ` · ${p.account.displayName}` : '' })}
          </span>
        )}
      />
      <div className="p-4 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <span className="text-muted">{usedBy}</span>
          {ready && <a href={p.baseUrl} target="_blank" rel="noreferrer" className={buttonClass('secondary', 'sm')}><ExternalLink className="w-3.5 h-3.5" aria-hidden="true" /> {tr('Apri nel browser')}</a>}
        </div>
        {!ready && (
          <Notice tone="warning">{tr('L\'indirizzo di questo portale è ancora da inserire: finché manca non ci si può collegare.')}{' '}
            {can(user, 'settings.manage') ? <Link to="/impostazioni/moduli" className="font-semibold underline">{tr('Apri i moduli')}</Link> : tr('Chiedi all\'amministratore.')}</Notice>
        )}
        {!ready && !p.account ? null : editing && ready ? (
          <form onSubmit={connect} className="space-y-3">
            <Field label={tr('Nome utente del portale')}><Input required autoComplete="off" value={username} onChange={(e) => setUsername(e.target.value)}  />
            </Field>
            <Field label={tr('Password del portale')} info={tr('Viene verificata subito. Se la salvi, resta cifrata sul server dell\'ufficio.')}><Input required type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)}  />
            </Field>
            <Checkbox checked={savePassword} onChange={(e) => setSavePassword(e.target.checked)} className="text-xs text-slate-700">
              {tr('Ricorda la password (necessario per l\'aggiornamento automatico)')}
            </Checkbox>
            {savePassword && (
              <Checkbox checked={autoSync} onChange={(e) => setAutoSync(e.target.checked)} className="text-xs text-slate-700">
                {autoLabel}
              </Checkbox>
            )}
            {err && <Notice tone="error">{err}</Notice>}
            <div className="flex items-center gap-2">
              <Button type="submit" disabled={busy} variant="primary">
                {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Link2 className="w-3.5 h-3.5" />} {busy ? tr('Verifica sul portale…') : tr('Verifica e collega')}
              </Button>
              {p.account && <Button variant="link" onClick={() => { setEditing(false); setPassword(''); setUsername(p.account?.username || ''); }} className="text-slate-600">{tr('Annulla')}</Button>}
            </div>
          </form>
        ) : p.account && (
          <div className="space-y-3 text-xs">
            <SyncStrip p={p} onCredentials={() => setEditing(true)} />
            <div className="grid sm:grid-cols-2 gap-2 text-slate-700">
              <div><span className="text-muted">{tr('Utente portale:')}</span> <strong>{p.account.username || tr('da inserire')}</strong></div>
              <div><span className="text-muted">{tr('Password:')}</span> {!p.account.username ? tr('da inserire') : p.account.hasSavedPassword ? tr('salvata (cifrata)') : tr('richiesta ad ogni aggiornamento')}</div>
              <div><span className="text-muted">{tr('Ultimo accesso al portale:')}</span> {fmtDateTime(p.account.lastLoginAt)}</div>
            </div>
            {p.account.hasSavedPassword && (
              <Checkbox checked={autoSync} onChange={(e) => toggleAuto(e.target.checked)}>{autoLabel}</Checkbox>
            )}
            {p.account.lastError && <Notice tone="warning">{lang === 'en' ? messageToEnglish(p.account.lastError) : p.account.lastError}</Notice>}
            <div className="flex flex-wrap gap-2">
              <Button onClick={() => setEditing(true)} disabled={!ready} size="sm">{tr('Cambia credenziali')}</Button>
              <Button onClick={disconnect} variant="dangerOutline" size="sm"><Unlink className="w-3.5 h-3.5" /> {tr('Scollega')}</Button>
            </div>
            {err && <Notice tone="error">{err}</Notice>}
          </div>
        )}
        {(p.account || job || run) && (
          <div className="border-t border-line pt-3 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-xs font-semibold text-slate-700 flex items-center gap-2">
                {consoleStatus === 'running' && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                {consoleStatus === 'running'
                  ? job?.currentStep
                  : consoleStatus
                    ? tr('Ultima esecuzione: {{v}} ({{finishedAt}})', { v: consoleStatus === 'ok' ? tr('completata') : consoleStatus === 'partial' ? tr('completata con avvisi') : tr('non riuscita'), finishedAt: fmtDateTime(consoleFinishedAt) })
                    : tr('Console portale')}
              </div>
              {consoleLines.length > 0 && (
                <Button size="xs" onClick={() => void copyLog()} icon={<Copy className="w-3.5 h-3.5" aria-hidden="true" />}>
                  {tr('Copia log')}
                </Button>
              )}
            </div>
            {consoleErrors.length > 0 && consoleStatus !== 'running' && (
              <ul className="text-xs text-amber-800 list-disc pl-4">{consoleErrors.slice(0, 8).map((e, i) => <li key={i}>{e}</li>)}</ul>
            )}
            <pre ref={consoleRef} className="portal-console text-xs leading-relaxed rounded-md p-3 max-h-56 overflow-y-auto whitespace-pre-wrap font-mono">
              {consoleLines.length > 0
                ? consoleLines.join('\n')
                : consoleStatus === 'running'
                  ? '…'
                  : tr('Nessuna esecuzione registrata finora. Premi «Aggiorna ora» per avviare la lettura.')}
            </pre>
          </div>
        )}
      </div>
    </section>
  );
}

/** Fornitori e agenzie → I miei accessi: ogni agente collega il proprio account; qui è scritto cosa fa il gestionale una volta entrato. */
export function AccessPage() {
  const { portals, paused } = usePortal();
  const { user } = useAuth();
  const { mandates } = useMandateData();
  const usedBy = (id: number) => {
    const names = mandates.filter((m) => m.userId === user?.id && m.portalId === id && m.status !== 'CESSATO').map((m) => m.label);
    return names.length ? tr('Usato dai tuoi mandati: {{names}}', { names: [...new Set(names)].join(', ') }) : tr('Nessun tuo mandato usa questo portale.');
  };
  const how: Array<[string, string]> = [
    [tr('Come entra'), tr('Con il nome utente e la password che hai sul portale. Il gestionale fa l\'accesso dal server dell\'ufficio, separato dal tuo browser: ogni agente entra con il suo account.')],
    [tr('Cosa legge'), tr('Stati delle pratiche, provvigioni, piani provvigionali, CTE e moduli. Ogni agente riceve solo quello che vede sul portale con il suo accesso.')],
    [tr('Cosa non fa'), tr('Non inserisce contratti e non modifica nulla sul portale. Una pratica nuova la carichi tu: «Copia dati» nella scheda del cliente prepara i dati da incollare.')],
    [tr('Dove sta la password'), tr('Se la fai ricordare resta cifrata sul server e serve per l\'aggiornamento automatico. Altrimenti viene chiesta a ogni aggiornamento. Gli accessi con codice di verifica non sono supportati.')],
    [tr('Un altro portale o CRM'), tr('Scrivi il suo indirizzo nell\'agenzia, in Sito web: lo apri da Agenzie e stati e provvigioni si inseriscono a mano. Per leggerne i dati da soli serve un modulo fatto per quel portale.')]
  ];
  return (
    <div className="grid lg:grid-cols-[3fr_2fr] items-start gap-4">
      <div className="space-y-4 min-w-0">
        {paused && <PausedNotice title={tr('Letture automatiche dei portali in pausa dopo un ripristino')} />}
        {portals.map((p) => <PortalCard key={p.id} p={p} usedBy={usedBy(p.id)} />)}
      </div>
      <section className={cardClass}>
        <CardHeader title={tr('Come funziona il collegamento')} />
        <dl className="p-4 space-y-3 text-xs">
          {how.map(([t, d]) => <div key={t}><dt className="font-semibold text-slate-900">{t}</dt><dd className="text-slate-700">{d}</dd></div>)}
        </dl>
      </section>
    </div>
  );
}
