import React, { useState } from 'react';
import { KeyRound } from 'lucide-react';
import { api, fieldErrorOf, type FieldError } from '../api/client';
import { tr } from '../i18n';
import { Button, Field, Input } from './ui';

export function ChangePasswordForm({ onDone, compact = false }: { onDone?: () => void; compact?: boolean }) {
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState<FieldError | null>(null);
  const errOf = (k: string) => err?.field === k && err.text;
  const [busy, setBusy] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr(null);
    setMsg('');
    if (next !== confirm) { setErr({ field: 'confirm', text: tr('Le due password nuove non coincidono') }); return; }
    if (next.length < 8) { setErr({ field: 'newPassword', text: tr('La nuova password deve avere almeno 8 caratteri') }); return; }
    setBusy(true);
    try {
      await api('/api/auth/change-password', { method: 'POST', body: JSON.stringify({ currentPassword: current, newPassword: next }) });
      setCurrent(''); setNext(''); setConfirm('');
      setMsg(tr('Password aggiornata.'));
      onDone?.();
    } catch (e2) {
      setErr(fieldErrorOf(e2));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} className={`space-y-3 ${compact ? 'max-w-sm' : ''}`}>
      <Field label={tr('Password attuale')} error={errOf('currentPassword')}><Input type="password" required autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)}  />
      </Field>
      <Field label={tr('Nuova password (min. 8 caratteri)')} error={errOf('newPassword')}><Input type="password" required autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)}  />
      </Field>
      <Field label={tr('Ripeti nuova password')} error={errOf('confirm')}><Input type="password" required autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)}  />
      </Field>
      {err && !err.field && <div role="alert" className="p-2.5 rounded-lg bg-rose-50 border border-rose-200 text-rose-700 text-xs font-semibold">{err.text}</div>}
      {msg && <div className="p-2.5 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-semibold">{msg}</div>}
      <Button type="submit" disabled={busy} variant="primary">
        <KeyRound className="w-3.5 h-3.5" /> {busy ? tr('Salvataggio…') : tr('Cambia password')}
      </Button>
    </form>
  );
}

export function ForcedPasswordChange({ onDone, onLogout, name }: { onDone: () => void; onLogout: () => void; name: string }) {
  return (
    <div className="min-h-screen bg-page flex items-center justify-center p-4">
      <div className="w-full max-w-sm bg-white rounded-2xl shadow-xl border border-line p-6 space-y-4">
        <div>
          <h1 className="text-lg font-extrabold text-slate-900">{tr('Benvenuto, {{name}}', { name })}</h1>
          <p className="text-xs text-muted mt-1">{tr('Scegli una password personale per continuare: quella iniziale o provvisoria serve solo per il primo accesso.')}</p>
        </div>
        <ChangePasswordForm onDone={onDone} />
        <button onClick={onLogout} className="text-xs text-muted underline cursor-pointer">{tr('Esci')}</button>
      </div>
    </div>
  );
}
