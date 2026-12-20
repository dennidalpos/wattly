import React, { useState } from 'react';
import { CheckCircle2, Link2, Loader2, Unlink } from 'lucide-react';
import { api } from '../../api/client';
import { fmtDateTime, type PortalInfo, usePortal } from '../../context/PortalContext';
import { useConfirm } from '../../components/ConfirmDialog';
import { useToast, useUnsavedChanges } from '../../components/ui';
import { PortalEmptyHint } from '../../components/PortalEmptyHint';
import { tr } from '../../i18n';

function PortalCard({ p }: { p: PortalInfo }) {
  const confirm = useConfirm();
  const { reload, sync } = usePortal();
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
  const input = 'w-full px-3 py-2 border border-slate-300 rounded-lg text-sm focus:ring-2 focus:ring-sky-500 outline-none';

  return (
    <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-4 max-w-2xl">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h3 className="text-base font-extrabold text-slate-900">{p.name}</h3>
          <a href={p.baseUrl} target="_blank" rel="noreferrer" className="text-xs text-sky-700 hover:underline">{p.baseUrl}</a>
        </div>
        {p.account && !editing && (
          <span className="inline-flex items-center gap-1 text-xs font-bold text-emerald-700 bg-emerald-50 px-2 py-1 rounded-full">
            <CheckCircle2 className="w-3.5 h-3.5" /> {tr('Collegato{{v}}', { v: p.account.displayName ? ` · ${p.account.displayName}` : '' })}
          </span>
        )}
      </div>

      {editing ? (
        <form onSubmit={connect} className="space-y-3">
          <p className="text-xs text-slate-600">{tr('Inserisci le tue credenziali personali del portale. Vengono verificate subito; se scegli di salvarle sono conservate cifrate sul server dell\'ufficio.')}</p>
          <label className="block text-xs font-bold text-slate-700">{tr('Nome utente del portale')}
            <input required autoComplete="off" value={username} onChange={(e) => setUsername(e.target.value)} className={`${input} mt-1`} />
          </label>
          <label className="block text-xs font-bold text-slate-700">{tr('Password del portale')}
            <input required type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} className={`${input} mt-1`} />
          </label>
          <label className="flex items-center gap-2 text-xs text-slate-700">
            <input type="checkbox" checked={savePassword} onChange={(e) => setSavePassword(e.target.checked)} /> {tr('Ricorda la password (necessario per l\'aggiornamento automatico)')}
          </label>
          {savePassword && (
            <label className="flex items-center gap-2 text-xs text-slate-700">
              <input type="checkbox" checked={autoSync} onChange={(e) => setAutoSync(e.target.checked)} /> {tr('Aggiorna automaticamente ogni mattina')}
            </label>
          )}
          {err && <div className="p-2.5 rounded-lg bg-red-50 border border-red-200 text-red-700 text-xs font-semibold">{err}</div>}
          <div className="flex items-center gap-2">
            <button disabled={busy} className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-sky-800 hover:bg-sky-900 disabled:opacity-60 text-white text-xs font-bold cursor-pointer">
              {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Link2 className="w-3.5 h-3.5" />} {busy ? tr('Verifica sul portale…') : tr('Verifica e collega')}
            </button>
            {p.account && <button type="button" onClick={() => { setEditing(false); setPassword(''); setUsername(p.account?.username || ''); }}className="text-xs text-slate-500 underline cursor-pointer">{tr('Annulla')}</button>}
          </div>
        </form>
      ) : p.account && (
        <div className="space-y-3 text-xs">
          <div className="grid sm:grid-cols-2 gap-2 text-slate-700">
            <div><span className="text-slate-400">{tr('Utente portale:')}</span> <strong>{p.account.username}</strong></div>
            <div><span className="text-slate-400">{tr('Password:')}</span> {p.account.hasSavedPassword ? tr('salvata (cifrata)') : tr('richiesta ad ogni aggiornamento')}</div>
            <div><span className="text-slate-400">{tr('Ultimo aggiornamento:')}</span> {fmtDateTime(p.account.lastSyncAt)} {p.account.lastSyncStatus && `(${p.account.lastSyncStatus})`}</div>
            <div><span className="text-slate-400">{tr('Ultimo accesso al portale:')}</span> {fmtDateTime(p.account.lastLoginAt)}</div>
          </div>
          {p.account.hasSavedPassword && (
            <label className="flex items-center gap-2"><input type="checkbox" checked={autoSync} onChange={(e) => toggleAuto(e.target.checked)} /> {tr('Aggiorna automaticamente ogni mattina')}</label>
          )}
          {p.account.lastError && <div className="p-2.5 rounded-lg bg-amber-50 border border-amber-200 text-amber-800">{p.account.lastError}</div>}
          <div className="flex flex-wrap gap-2">
            <button onClick={() => setEditing(true)} className="px-3 py-1.5 rounded-lg border border-slate-300 font-bold text-slate-700 hover:bg-slate-50 cursor-pointer">{tr('Cambia credenziali')}</button>
            <button onClick={() => sync(p.id, { forceDocuments: true }).catch((e2) => setErr((e2 as Error).message))} disabled={job?.status === 'running'}
              className="px-3 py-1.5 rounded-lg border border-slate-300 font-bold text-slate-700 hover:bg-slate-50 cursor-pointer disabled:opacity-50">
              {tr('Aggiorna tutto (anche modulistica)')}
            </button>
            <button onClick={disconnect} className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-red-200 font-bold text-red-700 hover:bg-red-50 cursor-pointer"><Unlink className="w-3.5 h-3.5" /> {tr('Scollega')}</button>
          </div>
          {err && <div className="p-2.5 rounded-lg bg-red-50 border border-red-200 text-red-700 font-semibold">{err}</div>}
        </div>
      )}
      

      {job && (
        <div className="border-t border-slate-100 pt-3 space-y-2">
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
    </section>
  );
}

export function PortalSettingsPage() {
  const { portals } = usePortal();
  if (portals.length === 0) {
    return (
      <div className="bg-white border border-slate-200 rounded-xl">
        <PortalEmptyHint what={tr('stato delle pratiche, provvigioni e modulistica')} manual={tr('Il portale è facoltativo: senza, il gestionale funziona con i dati inseriti a mano o importati.')} />
      </div>
    );
  }
  return (
    <div className="space-y-4">
      <p className="text-xs text-slate-600 max-w-2xl">
        {tr('Il gestionale si collega al portale del mandante con il')} <strong>{tr('tuo')}</strong> {tr('account per scaricare stato delle pratiche, provvigioni, piani provvigionali e modulistica/CTE aggiornata. Ogni agente collega il proprio account: i dati scaricati restano nel tuo portafoglio.')}
      </p>
      {portals.map((p) => <PortalCard key={p.id} p={p} />)}
    </div>
  );
}
