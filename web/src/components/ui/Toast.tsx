import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AlertTriangle, CheckCircle2, Info, X } from 'lucide-react';
import { tr } from '../../i18n';
import { useTopDialog } from './Dialog';

export type ToastKind = 'success' | 'error' | 'info';
interface ToastItem { id: number; kind: ToastKind; text: string }
interface ToastApi {
  success: (text: string) => void;
  error: (text: string) => void;
  info: (text: string) => void;
}

const ToastContext = createContext<ToastApi>({ success: () => {}, error: () => {}, info: () => {} });

/** Durata delle notifiche positive; gli errori restano finché non si chiudono. */
const AUTO_CLOSE_MS = 4500;
const MAX_VISIBLE = 4;

/**
 * Notifiche brevi in basso a destra (lotto v11, U4): sostituiscono i riquadri verdi/rossi in cima alle pagine,
 * lontani dal pulsante premuto. Con una finestra aperta stanno dentro di essa, altrimenti resterebbero coperte,
 * e a sinistra (in alto su telefono), altrimenti coprirebbero i suoi pulsanti Annulla e Salva. Quelle che si chiudono da sole
 * lasciano passare il clic al pulsante che hanno sotto (es. "Genera e scarica il PDF"). Annunciate ai lettori di schermo (aria-live).
 */
export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);
  const seq = useRef(0);
  const dialog = useTopDialog();

  const close = useCallback((id: number) => setItems((prev) => prev.filter((t) => t.id !== id)), []);
  const push = useCallback((kind: ToastKind, text: string) => {
    if (!text) return;
    const id = ++seq.current;
    setItems((prev) => [...prev.filter((t) => t.text !== text), { id, kind, text }].slice(-MAX_VISIBLE));
  }, []);

  const api = useRef<ToastApi>({
    success: (t) => push('success', t),
    error: (t) => push('error', t),
    info: (t) => push('info', t)
  }).current;

  return (
    <ToastContext.Provider value={api}>
      {children}
      {createPortal(<div className={`fixed ${dialog ? 'top-4 sm:top-auto sm:bottom-4 left-4' : 'bottom-4 right-4'} z-[60] flex flex-col gap-2 w-[min(92vw,380px)] pointer-events-none`} aria-live="polite" aria-relevant="additions">
        {items.map((t) => <ToastView key={t.id} item={t} onClose={() => close(t.id)} />)}
      </div>, dialog ?? document.body)}
    </ToastContext.Provider>
  );
}

function ToastView({ item, onClose }: { item: ToastItem; onClose: () => void }) {
  useEffect(() => {
    if (item.kind === 'error') return;
    const t = setTimeout(onClose, AUTO_CLOSE_MS);
    return () => clearTimeout(t);
  }, [item, onClose]);
  const tone =
    item.kind === 'success' ? 'bg-emerald-50 border-emerald-300 text-emerald-900'
      : item.kind === 'error' ? 'bg-rose-50 border-rose-300 text-rose-900'
        : 'bg-sky-50 border-sky-300 text-brand-strong';
  const Icon = item.kind === 'success' ? CheckCircle2 : item.kind === 'error' ? AlertTriangle : Info;
  return (
    <div role={item.kind === 'error' ? 'alert' : 'status'} className={`${item.kind === 'error' ? 'pointer-events-auto ' : ''}flex items-start gap-2 p-3 rounded-lg border shadow-lg text-sm ${tone}`}>
      <Icon className="w-4 h-4 mt-0.5 shrink-0" aria-hidden="true" />
      <div className="flex-1 whitespace-pre-line break-words">{item.text}</div>
      <button type="button" onClick={onClose} aria-label={tr('Chiudi notifica')} className="pointer-events-auto p-0.5 rounded hover:bg-black/5 cursor-pointer">
        <X className="w-4 h-4" />
      </button>
    </div>
  );
}

export function useToast(): ToastApi {
  return useContext(ToastContext);
}
