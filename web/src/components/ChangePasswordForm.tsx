import React, { useState } from 'react';
import { KeyRound } from 'lucide-react';
import { api } from '../api/client';
import { tr } from '../i18n';

export function ChangePasswordForm({ onDone, compact = false }: { onDone?: () => void; compact?: boolean }) {
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr('');
    setMsg('');
    if (next !== confirm) { setErr(tr('Le due password nuove non coincidono')); return; }
    if (next.length < 8) { setErr(tr('La nuova password deve avere almeno 8 caratteri')); return; }
    setBusy(true);
    try {
      await api('/api/auth/change-password', { method: 'POST', body: JSON.stringify({ currentPassword: current, newPassword: next }) });
      setCurrent(''); setNext(''); setConfirm('');
      setMsg(tr('Password aggiornata.'));
      onDone?.();
    } catch (e2) {
      setErr((e2 as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const input = 'w-full px-3 py-2 border border-slate-300 rounded-lg text-sm focus:ring-2 focus:ring-sky-500 outline-none';
  return (
    <form onSubmit={submit} className={`space-y-3 ${compact ? 'max-w-sm' : ''}`}>
      <label className="block text-xs font-bold text-slate-700">{tr('Password attuale')}
        <input type="password" required autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} className={`${input} mt-1`} />
      </label>
      <label className="block text-xs font-bold text-slate-700">{tr('Nuova password (min. 8 caratteri)')}
        <input type="password" required autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} className={`${input} mt-1`} />
      </label>
      <label className="block text-xs font-bold text-slate-700">{tr('Ripeti nuova password')}
        <input type="password" required autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} className={`${input} mt-1`} />
      </label>
      {err && <div className="p-2.5 rounded-lg bg-red-50 border border-red-200 text-red-700 text-xs font-semibold">{err}</div>}
      {msg && <div className="p-2.5 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-semibold">{msg}</div>}
      <button disabled={busy} className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-sky-800 hover:bg-sky-900 disabled:opacity-60 text-white text-xs font-bold cursor-pointer">
        <KeyRound className="w-3.5 h-3.5" /> {busy ? tr('Salvataggio…') : tr('Cambia password')}
      </button>
    </form>
  );
}

export function ForcedPasswordChange({ onDone, onLogout, name }: { onDone: () => void; onLogout: () => void; name: string }) {
  return (
    <div className="min-h-screen bg-slate-100 flex items-center justify-center p-4">
      <div className="w-full max-w-sm bg-white rounded-2xl shadow-xl border border-slate-200 p-6 space-y-4">
        <div>
          <h1 className="text-lg font-extrabold text-slate-900">{tr('Benvenuto, {{name}}', { name })}</h1>
          <p className="text-xs text-slate-500 mt-1">{tr('Al primo accesso (o dopo un reset) scegli una password personale.')}</p>
        </div>
        <ChangePasswordForm onDone={onDone} />
        <button onClick={onLogout} className="text-xs text-slate-500 underline cursor-pointer">{tr('Esci')}</button>
      </div>
    </div>
  );
}
