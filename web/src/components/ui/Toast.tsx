import React, { createContext, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AlertTriangle, CheckCircle2, Info, X } from 'lucide-react';
import { tr } from '../../i18n';
import { useTopDialog } from './Dialog';

type ToastKind = 'success' | 'error' | 'info';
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

/** Distanza dal fondo dello schermo (bottom-4) e da una barra che le notifiche scavalcano, in pixel. */
const EDGE = 16;
const GAP = 8;

/** Sposta le notifiche sopra le barre con pulsanti fisse in fondo (`data-toast-above`, es. il salvataggio della scheda), seguendole. */
function useAboveBars(box: React.RefObject<HTMLDivElement | null>, active: boolean) {
  useLayoutEffect(() => {
    const el = box.current;
    if (!el || !active) return;
    const place = () => {
      // Il confronto è con il posto di sempre, non con quello attuale: così non rimbalzano
      const low = window.innerHeight - EDGE;
      const { left, right, height } = el.getBoundingClientRect();
      let bottom = 0;
      for (const bar of document.querySelectorAll('[data-toast-above]')) {
        const r = bar.getBoundingClientRect();
        if (r.top < low && r.bottom > low - height && r.left < right && r.right > left) bottom = Math.max(bottom, window.innerHeight - r.top + GAP);
      }
      const value = bottom ? `${Math.round(bottom)}px` : '';
      if (el.style.bottom !== value) el.style.bottom = value;
    };
    place();
    // La barra compare con la prima modifica e si muove con lo scorrimento
    const changes = new MutationObserver(place);
    changes.observe(document.body, { childList: true, subtree: true, attributes: true, characterData: true });
    window.addEventListener('scroll', place, true);
    window.addEventListener('resize', place);
    return () => {
      changes.disconnect();
      window.removeEventListener('scroll', place, true);
      window.removeEventListener('resize', place);
      el.style.bottom = '';
    };
  }, [box, active]);
}

/** Su telefono, dentro una finestra, le notifiche stanno in alto: se lì c'è il pulsante «Chiudi» della finestra si spostano sotto, così resta libero. */
function useBelowClose(box: React.RefObject<HTMLDivElement | null>, dialog: HTMLDialogElement | null, active: boolean) {
  useLayoutEffect(() => {
    const el = box.current;
    if (!el || !dialog || !active) return;
    const phone = window.matchMedia('(max-width: 639.98px)');
    const place = () => {
      let top = 0;
      if (phone.matches) {
        const { left, right, height } = el.getBoundingClientRect();
        for (const b of dialog.querySelectorAll(`button[aria-label="${tr('Chiudi')}"]`)) {
          const r = b.getBoundingClientRect();
          // Come sopra: il confronto è con il posto di sempre
          if (r.width && r.top < EDGE + height && r.bottom > EDGE && r.left < right && r.right > left) top = Math.max(top, r.bottom + GAP);
        }
      }
      const value = top ? `${Math.round(top)}px` : '';
      if (el.style.top !== value) el.style.top = value;
    };
    place();
    const changes = new MutationObserver(place);
    changes.observe(dialog, { childList: true, subtree: true });
    window.addEventListener('scroll', place, true);
    window.addEventListener('resize', place);
    return () => {
      changes.disconnect();
      window.removeEventListener('scroll', place, true);
      window.removeEventListener('resize', place);
      el.style.top = '';
    };
  }, [box, dialog, active]);
}

/**
 * Notifiche brevi in basso a destra (lotto v11, U4): sostituiscono i riquadri verdi/rossi in cima alle pagine,
 * lontani dal pulsante premuto. Con una finestra aperta stanno dentro di essa, altrimenti resterebbero coperte,
 * e a sinistra (in alto su telefono, sotto il suo Chiudi), altrimenti coprirebbero i suoi pulsanti Annulla e Salva. Quelle che si chiudono da sole
 * lasciano passare il clic al pulsante che hanno sotto (es. "Genera e scarica il PDF"). Annunciate ai lettori di schermo (aria-live).
 */
export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);
  const seq = useRef(0);
  const dialog = useTopDialog();
  const box = useRef<HTMLDivElement>(null);
  // Dentro una finestra la pagina sotto è coperta: le sue barre non contano
  useAboveBars(box, items.length > 0 && !dialog);
  useBelowClose(box, dialog, items.length > 0);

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
      {createPortal(<div ref={box} className={`fixed ${dialog ? 'top-4 sm:top-auto sm:bottom-4 left-4' : 'bottom-4 right-4'} z-[60] flex flex-col gap-2 w-[min(92vw,380px)] pointer-events-none`} aria-live="polite" aria-relevant="additions">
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
        : 'tone-info-toast';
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
