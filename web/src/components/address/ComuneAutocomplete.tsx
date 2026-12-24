import React, { useEffect, useRef } from 'react';
import { api } from '../../api/client';
import { tr } from '../../i18n';
import { SuggestList } from './SuggestList';
import { Input } from '../ui/Field';
import { useSuggestList } from './useSuggestList';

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
  placeholder = tr('Es. VERONA'),
  ...rest
}: Omit<React.InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange' | 'onSelect'> & {
  value: string;
  onChange: (val: string) => void;
  onSelect: (comune: ComuneHit) => void;
}) {
  const timerRef = useRef<number | undefined>(undefined);
  const seqRef = useRef(0);
  const inputWrap = useRef<HTMLDivElement>(null);
  const list = useSuggestList<ComuneHit>(onSelect);

  /** Annulla la ricerca in attesa: una risposta arrivata tardi non riapre l'elenco. */
  const cancelSearch = () => { window.clearTimeout(timerRef.current); seqRef.current++; };
  useEffect(() => cancelSearch, []);

  const triggerSearch = (q: string) => {
    cancelSearch();
    const trimmed = q.trim();
    if (trimmed.length < 2) { list.show([]); return; }
    const seq = seqRef.current;
    timerRef.current = window.setTimeout(async () => {
      let hits: ComuneHit[] = [];
      try {
        hits = (await api<{ comuni: ComuneHit[] }>(`/api/utils/comuni?q=${encodeURIComponent(trimmed)}&limit=12`)).comuni || [];
      } catch { /* senza suggerimenti si scrive a mano */ }
      if (seq === seqRef.current) list.show(hits);
    }, 180);
  };

  return (
    <div ref={inputWrap} className="relative" onBlur={(e) => { if (!inputWrap.current?.contains(e.relatedTarget as Node | null)) { cancelSearch(); list.close(); } }}>
      <Input
        autoComplete="off"
        {...rest}
        value={value}
        placeholder={placeholder}
        {...list.inputProps}
        onChange={(e) => {
          const up = e.target.value.toUpperCase();
          onChange(up);
          triggerSearch(up);
        }}
        onKeyDown={(e) => { if (list.onKeyDown(e)) cancelSearch(); }}
        onFocus={list.reopen}
      />
      <SuggestList list={list} label={tr('Comuni trovati')} itemKey={(c) => `${c.belf}-${c.nome}`} render={(c) => (
        <>
          <span className="font-medium text-slate-900 truncate">{c.nome} ({c.prov})</span>
          <span className="font-mono text-xs text-muted shrink-0">{c.belf}</span>
        </>
      )} />
    </div>
  );
}
