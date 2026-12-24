import { useCallback, useRef } from 'react';

/**
 * Per gli elenchi che si ricaricano mentre si scrive: `const isLast = start()` prima della richiesta, poi si usa la
 * risposta solo se `isLast()`. Così una risposta lenta non copre quella della ricerca successiva.
 */
export function useLatest(): () => () => boolean {
  const last = useRef(0);
  return useCallback(() => {
    const mine = ++last.current;
    return () => mine === last.current;
  }, []);
}
