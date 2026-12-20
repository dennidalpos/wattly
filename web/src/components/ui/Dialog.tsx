import React, { useLayoutEffect, useRef, useSyncExternalStore } from 'react';

/** Finestre aperte, dalla prima all'ultima: le notifiche si mostrano dentro quella in primo piano (vedi Toast). */
let openDialogs: HTMLDialogElement[] = [];
const listeners = new Set<() => void>();
const setOpenDialogs = (next: HTMLDialogElement[]) => { openDialogs = next; listeners.forEach((l) => l()); };
const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };
const topDialog = () => openDialogs[openDialogs.length - 1] ?? null;

/** Finestra in primo piano, o null. Tutto ciò che sta fuori da una finestra nativa aperta è coperto e non cliccabile. */
export function useTopDialog(): HTMLDialogElement | null {
  return useSyncExternalStore(subscribe, topDialog, () => null);
}

const FIELD = 'input:not([type="hidden"]):not(:disabled),select:not(:disabled),textarea:not(:disabled)';

/**
 * Base di tutte le finestre e i pannelli: elemento nativo `<dialog>` aperto come modale. Il browser tiene il tasto Tab
 * dentro la finestra, rende inattiva la pagina sotto e alla chiusura riporta il focus dov'era.
 * Esc e clic sullo sfondo chiamano `onClose`, che può chiedere conferma e lasciare aperta la finestra.
 * Si monta quando serve e si smonta per chiudere. Focus iniziale: elemento con `data-autofocus`, poi il primo campo.
 */
export function Dialog({ onClose, className = '', children, ...rest }: Omit<React.DialogHTMLAttributes<HTMLDialogElement>, 'onClose' | 'open'> & { onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const closing = useRef(false);
  const pressedOutside = useRef(false);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  // Layout effect: alla chiusura deve girare prima che l'elemento esca dalla pagina, altrimenti il focus non torna dov'era
  useLayoutEffect(() => {
    const el = ref.current!;
    closing.current = false;
    el.showModal();
    (el.querySelector<HTMLElement>('[data-autofocus]') ?? el.querySelector<HTMLElement>(FIELD))?.focus();
    setOpenDialogs([...openDialogs, el]);
    return () => {
      closing.current = true;
      setOpenDialogs(openDialogs.filter((d) => d !== el));
      el.close();
    };
  }, []);

  return (
    <dialog
      ref={ref}
      // Gli eventi di un elenco aperto o di un campo file dentro la finestra non la chiudono
      onKeyDown={(e) => { if (e.key === 'Escape' && !e.defaultPrevented) { e.preventDefault(); onCloseRef.current(); } }}
      onCancel={(e) => { if (e.target === e.currentTarget) { e.preventDefault(); onCloseRef.current(); } }}
      // Il browser può chiuderla da solo (es. tasto Indietro ripetuto su telefono): decide comunque `onClose`
      onClose={(e) => { if (e.target === e.currentTarget && !closing.current) { e.currentTarget.showModal(); onCloseRef.current(); } }}
      onPointerDown={(e) => { pressedOutside.current = e.target === e.currentTarget; }}
      onClick={(e) => { if (e.target === e.currentTarget && pressedOutside.current) onCloseRef.current(); }}
      className={className}
      {...rest}
    >
      {children}
    </dialog>
  );
}
