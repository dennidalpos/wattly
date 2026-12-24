import { useCallback, useEffect, useId, useState } from 'react';
import type React from 'react';

/**
 * Elenco di suggerimenti sotto un campo. Da tastiera: frecce per scorrere, Invio per scegliere, Esc per chiudere solo l'elenco.
 * Usato da ComuneAutocomplete e AddressSearch.
 */
export function useSuggestList<T>(choose: (item: T) => void) {
  const [items, setItems] = useState<T[]>([]);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const listId = useId();
  const expanded = open && items.length > 0;

  useEffect(() => {
    if (expanded && active >= 0) document.getElementById(`${listId}-${active}`)?.scrollIntoView({ block: 'nearest' });
  }, [expanded, active, listId]);

  const close = useCallback(() => { setOpen(false); setActive(-1); }, []);
  const show = useCallback((list: T[]) => { setItems(list); setOpen(list.length > 0); setActive(-1); }, []);
  const pick = (item: T) => { setItems([]); close(); choose(item); };

  /** Vero se il tasto è servito all'elenco. */
  const onKeyDown = (e: React.KeyboardEvent): boolean => {
    if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && items.length > 0) {
      const step = e.key === 'ArrowDown' ? 1 : -1;
      setActive(expanded && active >= 0 ? (active + step + items.length) % items.length : step > 0 ? 0 : items.length - 1);
      setOpen(true);
    } else if (e.key === 'Enter' && expanded && active >= 0) pick(items[active]); // sceglie, senza inviare il modulo
    else if (e.key === 'Escape' && expanded) { e.stopPropagation(); close(); } // chiude solo l'elenco, non il pannello che lo contiene
    else return false;
    e.preventDefault();
    return true;
  };

  return {
    items, expanded, active, setActive, show, close, pick, onKeyDown, listId,
    reopen: () => { if (items.length > 0) setOpen(true); },
    inputProps: {
      role: 'combobox' as const, 'aria-autocomplete': 'list' as const, 'aria-expanded': expanded,
      'aria-controls': expanded ? listId : undefined,
      'aria-activedescendant': expanded && active >= 0 ? `${listId}-${active}` : undefined
    }
  };
}
