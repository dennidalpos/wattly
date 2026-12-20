import React, { useEffect, useId, useRef, useState } from 'react';
import { api } from '../api/client';
import { tr } from '../i18n';
import { Input } from './ui/Field';

export interface ComuneHit {
  belf: string;
  prov: string;
  nome: string;
}

/**
 * Campo comune con suggerimenti. Da tastiera: frecce per scorrere, Invio per scegliere, Esc per chiudere l'elenco.
 * Gli altri attributi (id, aria-label…) passano al campo.
 */
export function ComuneAutocomplete({
  value,
  onChange,
  onSelect,
  placeholder = tr('Digita comune...'),
  ...rest
}: Omit<React.InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange' | 'onSelect'> & {
  value: string;
  onChange: (val: string) => void;
  onSelect: (comune: ComuneHit) => void;
}) {
  const [results, setResults] = useState<ComuneHit[]>([]);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const timerRef = useRef<number | undefined>(undefined);
  const seqRef = useRef(0);
  const inputWrap = useRef<HTMLDivElement>(null);
  const listId = useId();
  const expanded = open && results.length > 0;

  /** Annulla la ricerca in attesa: una risposta arrivata tardi non riapre l'elenco. */
  const cancelSearch = () => { window.clearTimeout(timerRef.current); seqRef.current++; };
  useEffect(() => cancelSearch, []);
  useEffect(() => {
    if (expanded && active >= 0) document.getElementById(`${listId}-${active}`)?.scrollIntoView({ block: 'nearest' });
  }, [expanded, active, listId]);

  const close = () => { cancelSearch(); setOpen(false); setActive(-1); };
  const choose = (c: ComuneHit) => { onSelect(c); setResults([]); close(); };

  const triggerSearch = (q: string) => {
    cancelSearch();
    setActive(-1);
    const trimmed = q.trim();
    if (trimmed.length < 2) { setResults([]); setOpen(false); return; }
    const seq = seqRef.current;
    timerRef.current = window.setTimeout(async () => {
      let hits: ComuneHit[] = [];
      try {
        hits = (await api<{ comuni: ComuneHit[] }>(`/api/utils/comuni?q=${encodeURIComponent(trimmed)}&limit=12`)).comuni || [];
      } catch { /* senza suggerimenti si scrive a mano */ }
      if (seq !== seqRef.current) return;
      setResults(hits);
      setOpen(hits.length > 0);
    }, 180);
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      if (results.length === 0) return;
      e.preventDefault();
      const step = e.key === 'ArrowDown' ? 1 : -1;
      setActive(expanded && active >= 0 ? (active + step + results.length) % results.length : step > 0 ? 0 : results.length - 1);
      setOpen(true);
    } else if (e.key === 'Enter' && expanded && active >= 0) {
      e.preventDefault(); // sceglie il comune, senza inviare il modulo
      choose(results[active]);
    } else if (e.key === 'Escape' && expanded) {
      e.preventDefault(); // chiude solo l'elenco, non il pannello che lo contiene
      close();
    }
  };

  return (
    <div ref={inputWrap} className="relative" onBlur={(e) => { if (!inputWrap.current?.contains(e.relatedTarget as Node | null)) close(); }}>
      <Input
        autoComplete="off"
        {...rest}
        value={value}
        placeholder={placeholder}
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={expanded}
        aria-controls={expanded ? listId : undefined}
        aria-activedescendant={expanded && active >= 0 ? `${listId}-${active}` : undefined}
        onChange={(e) => {
          const up = e.target.value.toUpperCase();
          onChange(up);
          triggerSearch(up);
        }}
        onKeyDown={onKeyDown}
        onFocus={() => { if (results.length > 0) setOpen(true); }}
      />
      {expanded && (
        <div id={listId} role="listbox" aria-label={tr('Comuni trovati')} className="absolute z-40 left-0 right-0 mt-1 bg-white border border-field rounded-lg shadow-lg max-h-52 overflow-y-auto">
          {results.map((c, i) => (
            <div
              key={`${c.belf}-${c.nome}`}
              id={`${listId}-${i}`}
              role="option"
              aria-selected={i === active}
              // mousedown: il campo non perde il focus prima della scelta
              onMouseDown={(e) => { e.preventDefault(); choose(c); }}
              onMouseEnter={() => setActive(i)}
              className={`px-3 py-1.5 max-md:py-2.5 text-xs flex items-center justify-between gap-2 cursor-pointer border-b border-slate-100 last:border-0 ${i === active ? 'bg-sky-100' : ''}`}
            >
              <span className="font-semibold text-slate-900 truncate">{c.nome} ({c.prov})</span>
              <span className="font-mono text-xs text-muted shrink-0">{c.belf}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
