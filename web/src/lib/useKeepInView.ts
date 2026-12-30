import { useEffect } from 'react';

const ACTIONS = ['wheel', 'touchstart', 'pointerdown', 'click', 'keydown'] as const;

/**
 * Porta in vista l'elemento chiesto dall'indirizzo e lo tiene lì mentre arrivano i dati di ciò che gli sta sopra, finché la persona
 * non fa qualcosa. `visit` è la chiave della visita: lo stesso collegamento seguito di nuovo riporta all'elemento.
 */
export function useKeepInView(id: string | undefined, visit: string, block: ScrollLogicalPosition = 'start') {
  useEffect(() => {
    const target = id && document.getElementById(id);
    if (!target) return;
    const watch = new ResizeObserver(() => target.scrollIntoView({ block }));
    const stop = () => {
      watch.disconnect();
      for (const a of ACTIONS) window.removeEventListener(a, stop, true);
    };
    target.scrollIntoView({ block });
    watch.observe(document.body);
    for (const a of ACTIONS) window.addEventListener(a, stop, { capture: true, passive: true });
    return stop;
  }, [id, visit, block]);
}
