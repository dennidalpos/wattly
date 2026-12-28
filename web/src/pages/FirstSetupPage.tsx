import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { KeyRound } from 'lucide-react';
import { api, ApiError, fieldErrorOf, type FieldError, type UserInfo } from '../api/client';
import { LoginFrame } from '../components/layout/LoginFrame';
import { LanguageSelect, pickLangBeforeLogin } from '../components/layout/LanguageSelect';
import { useAuth } from '../context/AuthContext';
import { Button, Field, Input, Notice } from '../components/ui';
import { tr } from '../i18n';

/** Al posto dell'accesso finché manca la prima password dell'amministratore. Da un altro PC dice solo dove sceglierla. */
export function FirstSetupPage({ allowed }: { allowed: boolean }) {
  const { enter } = useAuth();
  const navigate = useNavigate();
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [err, setErr] = useState<FieldError | null>(null);
  const [busy, setBusy] = useState(false);
  const errOf = (k: string) => err?.field === k && err.text;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr(null);
    if (password.length < 8) { setErr({ field: 'password', text: tr('La nuova password deve avere almeno 8 caratteri') }); return; }
    if (password !== confirm) { setErr({ field: 'confirm', text: tr('Le due password nuove non coincidono') }); return; }
    setBusy(true);
    try {
      const { user } = await api<{ user: UserInfo }>('/api/auth/setup', { method: 'POST', body: JSON.stringify({ password, confirm }) });
      void navigate('/primi-passi', { replace: true });
      enter(user);
    } catch (ex) {
      // 404: intanto la password è stata scelta da un'altra finestra, o si sono ripristinati dei dati
      setErr(ex instanceof ApiError && ex.status === 404 ? { field: '', text: tr('La password è già stata scelta. Ricarica la pagina per entrare.') } : fieldErrorOf(ex));
      setBusy(false);
    }
  };

  const here = `${window.location.protocol}//localhost${window.location.port ? `:${window.location.port}` : ''}`;
  return (
    <LoginFrame>
      {allowed ? (
        <form onSubmit={submit} className="p-6 space-y-4">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">{tr('Scegli la password dell\'amministratore')}</h2>
            <p className="text-xs text-muted mt-1">{tr('Serve per entrare in Wattly, da questo PC e dagli altri. Annotala: nessuno te la può ridire.')}</p>
          </div>
          <Field label={tr('Nome utente')}><Input readOnly autoComplete="username" value="admin" className="bg-(--wl-slate-950)/60 font-mono" /></Field>
          <Field label={tr('Password (min. 8 caratteri)')} error={errOf('password')}>
            <Input type="password" required autoFocus autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} className="bg-(--wl-slate-950)/60" />
          </Field>
          <Field label={tr('Ripeti la password')} error={errOf('confirm')}>
            <Input type="password" required autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} className="bg-(--wl-slate-950)/60" />
          </Field>
          {err && !err.field && <Notice tone="error">{err.text}</Notice>}
          <Button type="submit" disabled={busy} variant="primary" className="w-full"><KeyRound className="w-3.5 h-3.5" /> {busy ? tr('Salvataggio…') : tr('Salva ed entra')}</Button>
          <LanguageSelect onPick={pickLangBeforeLogin} className="text-muted" />
        </form>
      ) : (
        <div className="p-6 space-y-4">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">{tr('Wattly è ancora da preparare')}</h2>
            <p className="text-xs text-muted mt-1">{tr('La prima password si sceglie sul PC dove è in funzione Wattly: lì apri nel browser questo indirizzo. Poi ricarica questa pagina.')}</p>
          </div>
          <p className="text-xs font-mono text-slate-900 select-all [overflow-wrap:anywhere]">{here}</p>
          {/* Con HOST su un solo indirizzo il server non risponde a localhost */}
          {window.location.origin !== here && <p className="text-xs text-muted">{tr('Se lì non si apre, usa')} <span className="font-mono text-slate-900 select-all [overflow-wrap:anywhere]">{window.location.origin}</span></p>}
          <Button onClick={() => window.location.reload()} className="w-full">{tr('Ricarica la pagina')}</Button>
          <LanguageSelect onPick={pickLangBeforeLogin} className="text-muted" />
        </div>
      )}
    </LoginFrame>
  );
}
