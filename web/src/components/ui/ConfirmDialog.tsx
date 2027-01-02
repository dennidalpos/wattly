import React, { createContext, useCallback, useContext, useRef, useState } from 'react';
import { AlertTriangle } from 'lucide-react';
import { tr } from '../../i18n';
import { Button } from './Button';
import { Dialog } from './Dialog';

interface ConfirmOptions {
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
  const [state, setState] = useState<ConfirmOptions | null>(null);
  const answer = useRef<((v: boolean) => void) | null>(null);

  const confirm = useCallback<ConfirmFn>((opts) => {
    const o = typeof opts === 'string' ? { title: opts } : opts;
    // Una domanda nuova prende il posto di quella aperta, che vale come annullata: chi la aspetta non resta fermo
    answer.current?.(false);
    return new Promise<boolean>((resolve) => { answer.current = resolve; setState(o); });
  }, []);

  const close = (v: boolean) => { answer.current?.(v); answer.current = null; setState(null); };

  return (
    <ConfirmContext.Provider value={confirm}>
      {children}
      {state && (
        <Dialog onClose={() => close(false)} role="alertdialog" aria-labelledby="confirm-title" className="m-auto w-[calc(100%-2rem)] max-w-md max-h-[90dvh] bg-white text-slate-900 rounded-lg shadow-xl backdrop:bg-black/50">
          <div className="p-5 space-y-4 text-sm">
            <div className="flex items-start gap-3">
              {state.danger && <AlertTriangle className="w-5 h-5 text-rose-600 shrink-0 mt-0.5" aria-hidden="true" />}
              <div className="space-y-2">
                <h2 id="confirm-title" className="font-semibold text-slate-900">{state.title}</h2>
                {state.message && <div className="text-slate-600 text-xs whitespace-pre-line">{state.message}</div>}
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <Button onClick={() => close(false)}>{state.cancelLabel || tr('Annulla')}</Button>
              <Button data-autofocus variant={state.danger ? 'danger' : 'primary'} onClick={() => close(true)}>{state.confirmLabel || tr('Conferma')}</Button>
            </div>
          </div>
        </Dialog>
      )}
    </ConfirmContext.Provider>
  );
}

export function useConfirm(): ConfirmFn {
  const c = useContext(ConfirmContext);
  // Fuori dal provider (non dovrebbe accadere) si ripiega sulla conferma del browser
  return c || (async (o) => window.confirm(typeof o === 'string' ? o : o.title));
}
