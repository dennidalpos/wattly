import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { CheckCircle2, ExternalLink, Link2, Loader2, Unlink } from 'lucide-react';
import { api, can } from '../../api/client';
import { useAuth } from '../../context/AuthContext';
import { fmtDateTime, type PortalInfo, usePortal } from '../../context/PortalContext';
import { useConfirm } from '../../components/ConfirmDialog';
import { Button, buttonClass, EmptyState, Field, Input, Notice, useToast, useUnsavedChanges, CardHeader, cardClass } from '../../components/ui';
import { useMandateData } from './data';
import { tr } from '../../i18n';

/** Portale o CRM che il gestionale non legge: solo il pulsante per aprirlo nel browser. */
function LinkCard({ p, usedBy }: { p: PortalInfo; usedBy: string }) {
  return (
    <section className={cardClass}>
      <CardHeader title={p.name} actions={<span className="text-xs font-bold text-slate-700 bg-slate-200 px-2 py-1 rounded-full">{tr('Solo collegamento')}</span>} />
      <div className="p-4 space-y-3 text-xs">
        {usedBy && <div className="text-muted">{usedBy}</div>}
        <p className="text-slate-700">{tr('Si apre in una nuova scheda: entri con le tue credenziali, che il gestionale non conosce. Stati e provvigioni si aggiornano a mano.')}</p>
        <a href={p.baseUrl} target="_blank" rel="noreferrer" className={buttonClass('primary')}><ExternalLink className="w-3.5 h-3.5" aria-hidden="true" /> {tr('Apri {{name}}', { name: p.name })}</a>
      </div>
    </section>
  );
}

function PortalCard({ p, usedBy }: { p: PortalInfo; usedBy: string }) {
  const confirm = useConfirm();
  const { reload, sync, connector } = usePortal();
  const [username, setUsername] = useState(p.account?.username || '');
  const [password, setPassword] = useState('');
  const [savePassword, setSavePassword] = useState(p.account ? p.account.hasSavedPassword : true);
  const [autoSync, setAutoSync] = useState(p.account ? p.account.autoSync : true);
  const [editing, setEditing] = useState(!p.account);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [msg, setMsg] = useState('');
  const toast = useToast();
  // D14: credenziali scritte e non ancora verificate contano come modifiche non salvate.
  useUnsavedChanges(`portal-account-${p.id}`, editing && (password !== '' || username.trim() !== (p.account?.username || '')));

  const connect = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr(''); setMsg(''); setBusy(true);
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
    await api(`/api/portal/${p.id}/account`, { method: 'DELETE' });
    setEditing(true);
    await reload();
  };

  const toggleAuto = async (v: boolean) => {
    setAutoSync(v);
    await api(`/api/portal/${p.id}/account`, { method: 'PATCH', body: JSON.stringify({ autoSync: v }) });
    await reload();
  };

  const job = p.job;

  return (
    <section className={`${cardClass}`}>
      <CardHeader
        title={p.name}
        info={tr('Ogni agente collega il proprio account. I dati scaricati restano nel suo portafoglio.')}
        actions={p.account && !editing && (
          <span className="inline-flex items-center gap-1 text-xs font-bold text-emerald-800 bg-emerald-100 px-2 py-1 rounded-full">
            <CheckCircle2 className="w-3.5 h-3.5" /> {tr('Collegato{{v}}', { v: p.account.displayName ? ` · ${p.account.displayName}` : '' })}
          </span>
        )}
      />
      <div className="p-4 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <span className="text-muted">{usedBy || p.baseUrl}</span>
          <a href={p.baseUrl} target="_blank" rel="noreferrer" className={buttonClass('secondary', 'sm')}><ExternalLink className="w-3.5 h-3.5" aria-hidden="true" /> {tr('Apri nel browser')}</a>
        </div>
        {!connector && !p.account ? (
          <Notice tone="warning">{tr('Il modulo di collegamento non è installato su questo server. Gli stati si aggiornano da Strumenti → Stati da file.')}</Notice>
        ) : editing ? (
          <form onSubmit={connect} className="space-y-3">
            <Field label={tr('Nome utente del portale')}><Input required autoComplete="off" value={username} onChange={(e) => setUsername(e.target.value)}  />
            </Field>
            <Field label={tr('Password del portale')} info={tr('Viene verificata subito. Se la salvi, resta cifrata sul server dell\'ufficio.')}><Input required type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)}  />
            </Field>
            <label className="flex items-center gap-2 text-xs text-slate-700">
              <input type="checkbox" checked={savePassword} onChange={(e) => setSavePassword(e.target.checked)} /> {tr('Ricorda la password (necessario per l\'aggiornamento automatico)')}
            </label>
            {savePassword && (
              <label className="flex items-center gap-2 text-xs text-slate-700">
                <input type="checkbox" checked={autoSync} onChange={(e) => setAutoSync(e.target.checked)} /> {tr('Aggiorna automaticamente ogni mattina')}
              </label>
            )}
            {err && <Notice tone="error">{err}</Notice>}
            <div className="flex items-center gap-2">
              <Button type="submit" disabled={busy} variant="primary">
                {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Link2 className="w-3.5 h-3.5" />} {busy ? tr('Verifica sul portale…') : tr('Verifica e collega')}
              </Button>
              {p.account && <button type="button" onClick={() => { setEditing(false); setPassword(''); setUsername(p.account?.username || ''); }} className="text-xs text-muted underline cursor-pointer">{tr('Annulla')}</button>}
            </div>
          </form>
        ) : p.account && (
          <div className="space-y-3 text-xs">
            <div className="grid sm:grid-cols-2 gap-2 text-slate-700">
              <div><span className="text-muted">{tr('Utente portale:')}</span> <strong>{p.account.username}</strong></div>
              <div><span className="text-muted">{tr('Password:')}</span> {p.account.hasSavedPassword ? tr('salvata (cifrata)') : tr('richiesta ad ogni aggiornamento')}</div>
              <div><span className="text-muted">{tr('Ultimo aggiornamento:')}</span> {fmtDateTime(p.account.lastSyncAt)} {p.account.lastSyncStatus && `(${p.account.lastSyncStatus})`}</div>
              <div><span className="text-muted">{tr('Ultimo accesso al portale:')}</span> {fmtDateTime(p.account.lastLoginAt)}</div>
            </div>
            {p.account.hasSavedPassword && (
              <label className="flex items-center gap-2"><input type="checkbox" checked={autoSync} onChange={(e) => toggleAuto(e.target.checked)} /> {tr('Aggiorna automaticamente ogni mattina')}</label>
            )}
            {p.account.lastError && <div className="p-2.5 rounded-lg bg-amber-50 border border-amber-200 text-amber-800">{p.account.lastError}</div>}
            <div className="flex flex-wrap gap-2">
              <Button onClick={() => setEditing(true)} size="sm">{tr('Cambia credenziali')}</Button>
              <Button onClick={() => sync(p.id, { forceDocuments: true }).catch((e2) => setErr((e2 as Error).message))} disabled={job?.status === 'running'}
                size="sm">
                {tr('Aggiorna tutto (anche modulistica)')}
              </Button>
              <Button onClick={disconnect} variant="dangerOutline" size="sm"><Unlink className="w-3.5 h-3.5" /> {tr('Scollega')}</Button>
            </div>
            {err && <div className="p-2.5 rounded-lg bg-rose-50 border border-rose-200 text-rose-700 font-semibold">{err}</div>}
          </div>
        )}
        {job && (
          <div className="border-t border-slate-200 pt-3 space-y-2">
            <div className="text-xs font-bold text-slate-700 flex items-center gap-2">
              {job.status === 'running' && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              {job.status === 'running' ? job.currentStep : tr('Ultima esecuzione: {{v}} ({{finishedAt}})', { v: job.status === 'ok' ? tr('completata') : job.status === 'partial' ? tr('completata con avvisi') : tr('non riuscita'), finishedAt: fmtDateTime(job.finishedAt) })}
            </div>
            {job.result.errors.length > 0 && job.status !== 'running' && (
              <ul className="text-xs text-amber-800 list-disc pl-4">{job.result.errors.slice(0, 8).map((e, i) => <li key={i}>{e}</li>)}</ul>
            )}
            <pre className="bg-slate-900 text-slate-100 text-xs leading-relaxed rounded-lg p-3 max-h-48 overflow-y-auto whitespace-pre-wrap">{job.log.join('\n') || '…'}</pre>
          </div>
        )}
      </div>
    </section>
  );
}

/** Mandati e portali → I miei accessi: ogni agente collega il proprio account; qui è scritto cosa fa il gestionale una volta entrato. */
export function AccessPage() {
  const { portals } = usePortal();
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
    [tr('Un altro portale o CRM'), tr('L\'amministrazione lo aggiunge in Portali come «Solo collegamento» e lo abbina all\'agenzia: da qui lo apri nel browser. Per leggerne i dati da soli serve un modulo fatto per quel portale.')]
  ];
  return (
    <div className="grid lg:grid-cols-[3fr_2fr] items-start gap-4">
      <div className="space-y-4 min-w-0">
        {portals.length === 0 && (
          <div className={cardClass}>
            <EmptyState
              title={tr('Nessun portale da collegare')}
              description={can(user, 'settings.manage')
                ? tr('È facoltativo. Se un\'agenzia ha un portale o un CRM, registralo e abbinalo a lei.')
                : tr('È facoltativo. Se la tua agenzia ha un portale o un CRM, chiedi all\'amministrazione di registrarlo.')}
              action={can(user, 'settings.manage') ? <Link to="/mandati/portali" className={buttonClass('primary')}>{tr('Vai ai portali')}</Link> : undefined}
            />
          </div>
        )}
        {portals.map((p) => (p.linkOnly ? <LinkCard key={p.id} p={p} usedBy={usedBy(p.id)} /> : <PortalCard key={p.id} p={p} usedBy={usedBy(p.id)} />))}
      </div>
      <section className={cardClass}>
        <CardHeader title={tr('Come funziona il collegamento')} />
        <dl className="p-4 space-y-3 text-xs">
          {how.map(([t, d]) => <div key={t}><dt className="font-bold text-slate-900">{t}</dt><dd className="text-slate-700">{d}</dd></div>)}
        </dl>
      </section>
    </div>
  );
}
