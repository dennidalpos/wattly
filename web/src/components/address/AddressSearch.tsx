import React, { useEffect, useRef, useState } from 'react';
import { CircleCheck, Search } from 'lucide-react';
import { api } from '../../api/client';
import { useAuth } from '../../context/AuthContext';
import { tr } from '../../i18n';
import { SuggestList } from './SuggestList';
import { Button } from '../ui/Button';
import { Input } from '../ui/Field';
import { useSuggestList } from './useSuggestList';

export interface AddressValue { via: string; civico: string; cap: string; comune: string; provincia: string }
interface Suggestion extends AddressValue { precision: 'civico' | 'via' | 'comune' | null }
type State = '' | 'busy' | 'none' | { error: string } | { precision: Suggestion['precision']; key: string };

const keyOf = (a: AddressValue) => [a.via, a.civico, a.comune, a.provincia].map((v) => (v || '').trim().toUpperCase()).join('|');

/**
 * Campo della via con gli indirizzi suggeriti. Mentre si scrive propone quelli già presenti in Wattly; OpenStreetMap si interroga
 * solo con Cerca o Invio, perché le sue regole vietano la ricerca a ogni lettera. Scegliere compila tutto l'indirizzo; si può sempre scrivere a mano.
 * Gli altri attributi (id, aria-describedby…) passano al campo.
 */
export function AddressSearch({ value, onVia, onPick, ...rest }: Omit<React.InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange'> & {
  value: AddressValue;
  onVia: (via: string) => void;
  onPick: (address: AddressValue) => void;
}) {
  const { org } = useAuth();
  const [state, setState] = useState<State>('');
  const timer = useRef<number | undefined>(undefined);
  const seq = useRef(0);
  const box = useRef<HTMLDivElement>(null);
  const list = useSuggestList<Suggestion>(({ precision, ...a }) => {
    // Un CAP già scritto resta se il servizio non lo indica
    const next = { ...a, cap: a.cap || value.cap };
    onPick(next);
    setState({ precision, key: keyOf(next) });
  });
  const cancel = () => { window.clearTimeout(timer.current); seq.current++; };
  useEffect(() => cancel, []);
  const input = () => box.current?.querySelector('input');
  // Passando a un altro campo (o al pulsante Cerca) la risposta in arrivo non serve più. Si guarda dove arriva il focus, non chi lo perde:
  // il pulsante, spento durante la ricerca, lo lascia alla pagina e la ricerca deve continuare
  useEffect(() => {
    const onFocus = (e: FocusEvent) => {
      const to = e.target as Node;
      if (!box.current || to === input() || to.contains(box.current)) return;
      cancel();
      setState((s) => (s === 'busy' ? '' : s));
      list.close();
    };
    document.addEventListener('focusin', onFocus);
    return () => document.removeEventListener('focusin', onFocus);
  }, [list.close]); // eslint-disable-line react-hooks/exhaustive-deps -- cancel usa solo riferimenti

  const saved = (q: string) => {
    cancel();
    if (q.trim().length < 3) { list.show([]); return; }
    const mine = seq.current;
    timer.current = window.setTimeout(() => {
      api<{ suggestions: Suggestion[] }>(`/api/map/saved?q=${encodeURIComponent(q.trim())}`)
        .then((r) => { if (mine === seq.current && document.activeElement === input()) list.show(r.suggestions); })
        .catch(() => { /* senza suggerimenti si scrive a mano */ });
    }, 200);
  };

  const canSearch = org.mapsEnabled && !rest.disabled && (value.via || '').trim().length >= 3 && state !== 'busy';
  const search = async () => {
    if (!canSearch) return;
    cancel();
    const mine = seq.current;
    list.close();
    setState('busy');
    try {
      const { via, civico, cap, comune, provincia } = value;
      const { suggestions } = await api<{ suggestions: Suggestion[] }>('/api/map/suggest', { method: 'POST', body: JSON.stringify({ via, civico, cap, comune, provincia }) });
      if (mine !== seq.current) return;
      setState(suggestions.length ? '' : 'none');
      list.show(suggestions);
      input()?.focus();
    } catch (e) { if (mine === seq.current) setState({ error: (e as Error).message }); }
  };

  const status = typeof state === 'object' && 'key' in state && state.key !== keyOf(value) ? '' : state;
  return (
    <div ref={box} onBlur={(e) => { if (!box.current?.contains(e.relatedTarget as Node | null)) list.close(); }}>
      <div className="flex gap-1">
        <div className="relative flex-1 min-w-0">
          <Input
            autoComplete="off"
            {...rest}
            {...list.inputProps}
            value={value.via || ''}
            onChange={(e) => { const via = e.target.value.toUpperCase(); onVia(via); setState(''); saved(via); }}
            onKeyDown={(e) => {
              if (list.onKeyDown(e) || e.key !== 'Enter' || !canSearch) return;
              e.preventDefault(); // cerca, senza inviare il modulo
              void search();
            }}
            onFocus={list.reopen}
          />
          <SuggestList list={list} label={tr('Indirizzi trovati')} itemKey={keyOf} render={(a) => (
            <>
              <span className="min-w-0 font-medium text-slate-900">{[a.via, a.civico].filter(Boolean).join(' ')}, {[a.cap, a.comune].filter(Boolean).join(' ')}{a.provincia && ` (${a.provincia})`}</span>
              <span className="shrink-0 text-muted">{a.precision === 'civico' ? tr('Civico esatto') : a.precision === 'via' ? tr('Solo la via') : a.precision === 'comune' ? tr('Solo il comune') : tr('Già in Wattly')}</span>
            </>
          )} />
        </div>
        {org.mapsEnabled && !rest.disabled && (
          <Button onClick={() => void search()} disabled={!canSearch} title={tr('Cerca l\'indirizzo su OpenStreetMap')} aria-label={tr('Cerca l\'indirizzo su OpenStreetMap')} icon={<Search className="w-3.5 h-3.5" />}>{state === 'busy' ? tr('Cerco…') : tr('Cerca')}</Button>
        )}
      </div>
      <p role="status" className="text-xs text-muted">
        {status === 'none' ? <span className="mt-1 block">{tr('Indirizzo non trovato: puoi scriverlo a mano.')}</span>
          : typeof status === 'object' && 'error' in status ? <span className="mt-1 block">{status.error.replace(/\.?$/, '.')} {tr('Puoi scriverlo a mano.')}</span>
            : typeof status === 'object' ? (
              <span className="mt-1 flex items-center gap-1">
                {status.precision === 'civico' && <CircleCheck className="w-3.5 h-3.5 text-emerald-700" aria-hidden="true" />}
                {status.precision === 'civico' ? tr('Trovato sulla mappa al civico esatto.') : status.precision === 'via' ? tr('Trovata la via, non il civico: controllalo.') : status.precision === 'comune' ? tr('Trovato solo il comune: controlla via e civico.') : tr('Indirizzo già presente in Wattly.')}
              </span>
            ) : null}
      </p>
    </div>
  );
}
