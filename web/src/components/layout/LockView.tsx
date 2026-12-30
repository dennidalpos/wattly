import React, { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Lock } from 'lucide-react';
import { ApiError } from '../../api/client';
import { useAuth } from '../../context/AuthContext';
import { keepAlive, unlockSession } from '../../lib/session-lock';
import { locale, tr } from '../../i18n';
import { Button } from '../ui';
import { useTopDialog } from '../ui/Dialog';
import { LoginFrame } from './LoginFrame';

/** Ogni quanto si dice al server che la finestra è ancora aperta: senza, dopo due ore la sessione scade e ciò che si stava scrivendo si perde. */
const KEEP_ALIVE_MS = 5 * 60_000;

/** Password per continuare. I colori non seguono il tema: il fondo è sempre scuro. */
function LockForm({ name }: { name: string }) {
  const { refresh, logout } = useAuth();
  const latest = useRef(refresh);
  latest.current = refresh;
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    input.current?.focus();
    const clock = setInterval(() => setNow(new Date()), 5000);
    const alive = setInterval(() => { void keepAlive(() => { void latest.current(); }); }, KEEP_ALIVE_MS);
    return () => { clearInterval(clock); clearInterval(alive); };
  }, []);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(''); setBusy(true);
    try {
      await unlockSession(password);
    } catch (ex) {
      if (ex instanceof ApiError && ex.status === 401) { await refresh(); return; } // sessione finita: si rientra dalla pagina di accesso
      setError((ex as Error).message);
      setPassword('');
      setBusy(false);
      input.current?.focus();
    }
  };

  return (
    <form onSubmit={(e) => void submit(e)} className="p-6 space-y-4 text-(--wl-slate-200)">
      <div className="text-center space-y-1">
        <div className="text-4xl font-light tabular-nums text-(--wl-slate-50)" aria-hidden="true">{now.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' })}</div>
        <p className="text-sm font-medium flex items-center justify-center gap-2"><Lock className="w-4 h-4" aria-hidden="true" />{tr('Vista bloccata per inattività')}</p>
        <p className="text-xs text-(--wl-slate-300)">{name}</p>
      </div>
      <div>
        <label htmlFor={id} className="block text-xs font-medium mb-1">{tr('Password')}</label>
        <input ref={input} id={id} type="password" required autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)}
          aria-invalid={Boolean(error)} aria-describedby={error ? `${id}-e` : undefined}
          className="w-full px-3 py-2 rounded-md border border-(--wl-slate-400) bg-(--wl-slate-900) text-(--wl-slate-50) text-sm focus-ring" />
        {error && <p id={`${id}-e`} role="alert" className="mt-1.5 text-xs font-medium text-(--wl-rose-300)">{error}</p>}
      </div>
      <Button type="submit" variant="primary" className="w-full" loading={busy}>{tr('Sblocca')}</Button>
      <button type="button" onClick={() => void logout()} className="block mx-auto text-xs underline text-(--wl-slate-300) cursor-pointer focus-ring rounded min-h-6">{tr('Esci e cambia utente')}</button>
    </form>
  );
}

/** Pagina aperta o ricaricata con la sessione già bloccata: del gestionale non si carica niente. */
export const LockPage = ({ name }: { name: string }) => <LoginFrame><LockForm name={name} /></LoginFrame>;

/**
 * Blocco sopra la pagina aperta, che resta com'era ma non si vede, non si cerca e non si stampa (`data-locked` in index.css). È una finestra
 * modale: il resto è fermo. Se intanto se ne apre un'altra, per esempio alla fine di un lavoro, questa torna davanti.
 */
export function LockView({ name }: { name: string }) {
  const ref = useRef<HTMLDialogElement>(null);
  const top = useTopDialog();
  useLayoutEffect(() => {
    const el = ref.current!;
    const before = document.activeElement as HTMLElement | null;
    const root = document.documentElement;
    root.setAttribute('data-locked', '');
    // Le scorciatoie della pagina ascoltano la finestra
    const quiet = (e: KeyboardEvent) => { e.stopPropagation(); if (e.key === 'Escape') e.preventDefault(); };
    // Il browser può chiuderla da solo, per esempio con il tasto Indietro del telefono
    const again = () => { if (el.isConnected && !el.open) { el.showModal(); el.querySelector('input')?.focus(); } };
    el.addEventListener('keydown', quiet);
    // L'attributo e non l'evento `close`, che in una scheda in secondo piano arriva tardi
    const watch = new MutationObserver(again);
    watch.observe(el, { attributes: true, attributeFilter: ['open'] });
    return () => {
      el.removeEventListener('keydown', quiet);
      watch.disconnect();
      root.removeAttribute('data-locked');
      el.close();
      before?.focus?.({ preventScroll: true });
    };
  }, []);
  useLayoutEffect(() => {
    const el = ref.current!;
    if (el.open) el.close();
    el.showModal();
    el.querySelector('input')?.focus();
  }, [top]);

  return createPortal(
    <dialog
      ref={ref}
      data-lock-view
      aria-label={tr('Vista bloccata per inattività')}
      onCancel={(e) => { e.preventDefault(); }}
      className="m-0 w-full h-dvh max-w-none max-h-none border-0 p-0 bg-(--wl-slate-950)"
    >
      <LoginFrame><LockForm name={name} /></LoginFrame>
    </dialog>,
    document.body
  );
}
