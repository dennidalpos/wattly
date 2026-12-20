import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { AlertTriangle, CheckCircle2, Link2, Loader2, RefreshCw } from 'lucide-react';
import { fmtDateTime, usePortal } from '../context/PortalContext';
import { tr } from '../i18n';

/** Pulsante unico "Aggiorna dal portale" con stato dell'ultima sincronizzazione. */
export function PortalSyncButton({ variant = 'bar' }: { variant?: 'bar' | 'card' }) {
  const { primary, sync } = usePortal();
  const navigate = useNavigate();
  const [askPassword, setAskPassword] = useState(false);
  const [password, setPassword] = useState('');
  const [err, setErr] = useState('');

  if (!primary) return null;
  const acc = primary.account;
  const job = primary.job;
  const running = job?.status === 'running';

  const start = async (pwd?: string) => {
    setErr('');
    try {
      await sync(primary.id, pwd ? { password: pwd } : {});
      setAskPassword(false);
      setPassword('');
    } catch (e) {
      const msg = (e as Error).message;
      if (/password/i.test(msg) && !pwd) setAskPassword(true);
      else setErr(msg);
    }
  };

  if (!acc) {
    return (
      <button
        onClick={() => navigate('/impostazioni/portale')}
        className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-amber-100 hover:bg-amber-200 text-amber-900 text-xs font-bold cursor-pointer"
      >
        <Link2 className="w-3.5 h-3.5" /> {tr('Collega {{name}}', { name: primary.name })}
      </button>
    );
  }

  const statusIcon = running ? (
    <Loader2 className="w-3.5 h-3.5 animate-spin" />
  ) : acc.lastSyncStatus === 'ok' ? (
    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
  ) : acc.lastSyncStatus ? (
    <AlertTriangle className="w-3.5 h-3.5 text-amber-600" />
  ) : null;

  return (
    <div className={`flex items-center gap-2 ${variant === 'card' ? 'flex-wrap' : ''}`}>
      <div className="text-xs text-slate-500 leading-tight text-right hidden sm:block">
        <div className="flex items-center gap-1 justify-end font-semibold text-slate-700">{statusIcon} {primary.name}</div>
        <div>{running ? job?.currentStep : tr('Aggiornato: {{lastSyncAt}}', { lastSyncAt: fmtDateTime(acc.lastSyncAt) })}</div>
      </div>
      {askPassword ? (
        <form
          onSubmit={(e) => { e.preventDefault(); start(password); }}
          className="flex items-center gap-1"
        >
          <input
            type="password"
            autoFocus
            placeholder={tr('Password {{name}}', { name: primary.name })}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            className="px-2 py-1.5 border border-slate-300 rounded-lg text-xs w-40"
          />
          <button className="px-3 py-1.5 rounded-lg bg-sky-800 text-white text-xs font-bold cursor-pointer">{tr('Avvia')}</button>
        </form>
      ) : (
        <button
          onClick={() => start()}
          disabled={running}
          className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-sky-800 hover:bg-sky-900 disabled:opacity-60 text-white text-xs font-bold cursor-pointer"
          title={tr('Scarica stati pratiche, provvigioni e modulistica aggiornati dal portale')}
        >
          <RefreshCw className={`w-3.5 h-3.5 ${running ? 'animate-spin' : ''}`} /> {running ? tr('Aggiornamento…') : tr('Aggiorna dal portale')}
        </button>
      )}
      {err && <span className="text-xs text-red-600 font-semibold max-w-[220px]">{err}</span>}
    </div>
  );
}
