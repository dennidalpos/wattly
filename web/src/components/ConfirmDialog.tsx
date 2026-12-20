import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { AlertTriangle } from 'lucide-react';
import { tr } from '../i18n';

export interface ConfirmOptions {
  title: string;
  /** Testo o elenco di cosa succederà */
  message?: React.ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  /** Azione che elimina o non si può annullare: pulsante rosso */
  danger?: boolean;
}

type ConfirmFn = (opts: ConfirmOptions | string) => Promise<boolean>;
const ConfirmContext = createContext<ConfirmFn | null>(null);

/**
 * Finestra di conferma dell'app (sostituisce window.confirm): mostra titolo, dettaglio di cosa succederà,
 * pulsanti chiari; Invio conferma, Esc annulla.
 */
export function ConfirmProvider({ children }: { children: React.ReactNode }) {
  const [state, setState] = useState<(ConfirmOptions & { resolve: (v: boolean) => void }) | null>(null);
  const okRef = useRef<HTMLButtonElement>(null);

  const confirm = useCallback<ConfirmFn>((opts) => {
    const o = typeof opts === 'string' ? { title: opts } : opts;
    return new Promise<boolean>((resolve) => setState({ ...o, resolve }));
  }, []);

  const close = (v: boolean) => { state?.resolve(v); setState(null); };

  useEffect(() => {
    if (!state) return;
    okRef.current?.focus();
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') close(false); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state]);

  return (
    <ConfirmContext.Provider value={confirm}>
      {children}
      {state && (
        <div className="fixed inset-0 z-[100] bg-black/50 flex items-center justify-center p-4" onClick={() => close(false)}>
          <div role="alertdialog" aria-modal="true" aria-labelledby="confirm-title" className="bg-white rounded-xl shadow-xl max-w-md w-full p-5 space-y-4 text-sm" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-start gap-3">
              {state.danger && <AlertTriangle className="w-5 h-5 text-rose-600 shrink-0 mt-0.5" aria-hidden="true" />}
              <div className="space-y-2">
                <h2 id="confirm-title" className="font-bold text-slate-900">{state.title}</h2>
                {state.message && <div className="text-slate-600 text-xs whitespace-pre-line">{state.message}</div>}
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => close(false)} className="px-4 py-2 rounded-lg border border-slate-300 font-bold text-slate-700 hover:bg-slate-50 cursor-pointer">
                {state.cancelLabel || tr('Annulla')}
              </button>
              <button
                ref={okRef}
                type="button"
                onClick={() => close(true)}
                className={`px-4 py-2 rounded-lg font-bold text-white cursor-pointer ${state.danger ? 'bg-rose-700 hover:bg-rose-800' : 'bg-sky-800 hover:bg-sky-900'}`}
              >
                {state.confirmLabel || tr('Conferma')}
              </button>
            </div>
          </div>
        </div>
      )}
    </ConfirmContext.Provider>
  );
}

export function useConfirm(): ConfirmFn {
  const c = useContext(ConfirmContext);
  // Fuori dal provider (non dovrebbe accadere) si ripiega sulla conferma del browser
  return c || (async (o) => window.confirm(typeof o === 'string' ? o : o.title));
}
