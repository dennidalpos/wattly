import { useEffect, useRef } from 'react';
import { DATA_CHANGED_EVENT } from '../api/client';

/** Carica i dati all'apertura e dopo ogni salvataggio, anche di un altro riquadro della stessa pagina. */
export function useFreshData(load: () => void) {
  const latest = useRef(load);
  latest.current = load;
  useEffect(() => {
    const again = () => { latest.current(); };
    again();
    window.addEventListener(DATA_CHANGED_EVENT, again);
    return () => window.removeEventListener(DATA_CHANGED_EVENT, again);
  }, []);
}
