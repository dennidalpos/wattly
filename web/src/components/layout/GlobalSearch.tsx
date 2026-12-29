import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ClipboardList, FileText, Search, Users, X, Zap } from 'lucide-react';
import { api } from '../../api/client';
import { tr } from '../../i18n';
import { statusLabel } from '../records/StatusBadge';
import { Dialog, useTopDialog } from '../ui/Dialog';
import { IconButton } from '../ui/Button';

export interface PageLink { to: string; label: string; section?: string }
interface Found {
  clients: Array<{ id: number; name: string; clientType: string; code: string | null }>;
  supplies: Array<{ id: number; clientId: number; clientName: string; commodity: string; code: string | null; address: string }>;
  contracts: Array<{ id: number; clientId: number; clientName: string; supplierName: string; offerName: string | null; commodity: string; status: string; code: string | null }>;
}
interface Item { key: string; to: string; title: string; detail: string }
interface Group { title: string; icon: typeof Users; items: Item[] }

const NONE: Found = { clients: [], supplies: [], contracts: [] };
const MAX_PAGES = 8;
/** Confronto senza maiuscole né accenti. */
const plain = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
const details = (...parts: Array<string | null | undefined>) => parts.filter(Boolean).join(' · ');

/** Ricerca globale: Ctrl+K (o Cmd+K) da qualsiasi pagina, tranne con un'altra finestra aperta. */
export function useSearchShortcut(open: () => void) {
  const dialog = useTopDialog();
  const ref = useRef(open);
  ref.current = open;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey || e.key.toLowerCase() !== 'k') return;
      e.preventDefault(); // nel browser porterebbe alla barra degli indirizzi
      if (!dialog) ref.current();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [dialog]);
}

/** Finestra di ricerca: clienti, utenze, pratiche (dal server) e pagine del gestionale; prima di scrivere, le voci del menu. Frecce per scorrere, Invio per aprire. */
export function GlobalSearch({ menu, pages, onClose }: { menu: PageLink[]; pages: PageLink[]; onClose: () => void }) {
  const navigate = useNavigate();
  const [q, setQ] = useState('');
  const [found, setFound] = useState<Found>(NONE);
  /** Testo a cui si riferiscono i risultati: finché è diverso da quello scritto la ricerca è in corso. */
  const [answered, setAnswered] = useState('');
  const [error, setError] = useState('');
  const [active, setActive] = useState(0);
  const listId = useId();
  const text = q.trim();
  const ask = text.length >= 2;

  useEffect(() => {
    setActive(0);
    setError('');
    if (!ask) { setFound(NONE); setAnswered(''); return; }
    const stop = new AbortController();
    const t = window.setTimeout(() => {
      api<Found>(`/api/search?q=${encodeURIComponent(text)}`, { signal: stop.signal })
        .then((r) => { setFound(r); setAnswered(text); setActive(0); })
        .catch((e) => { if (!stop.signal.aborted) { setFound(NONE); setAnswered(text); setError((e as Error).message); } });
    }, 180);
    return () => { window.clearTimeout(t); stop.abort(); };
  }, [text, ask]);

  const groups = useMemo<Group[]>(() => {
    const words = plain(text).split(/\s+/);
    return [
      { title: tr('Clienti'), icon: Users, items: found.clients.map((c) => ({ key: `c${c.id}`, to: `/clienti/${c.id}`, title: c.name, detail: c.code || '' })) },
      { title: tr('Forniture'), icon: Zap, items: found.supplies.map((s) => ({ key: `s${s.id}`, to: `/clienti/${s.clientId}/utenze`, title: details(tr(s.commodity), s.code) , detail: details(s.clientName, s.address) })) },
      {
        title: tr('Pratiche'), icon: ClipboardList,
        items: found.contracts.map((c) => ({ key: `p${c.id}`, to: `/clienti/${c.clientId}/pratiche?pratica=${c.id}`, title: c.clientName, detail: details(c.supplierName, tr(c.commodity), c.offerName, c.code, statusLabel(c.status)) }))
      },
      {
        title: tr('Pagine'), icon: FileText,
        items: (text ? pages.filter((p) => { const s = plain(`${p.section || ''} ${p.label}`); return words.every((w) => s.includes(w)); }) : menu)
          .slice(0, MAX_PAGES).map((p) => ({ key: `${p.to} ${p.label}`, to: p.to, title: p.label, detail: p.section || '' }))
      }
    ].filter((g) => g.items.length > 0);
  }, [found, menu, pages, text]);
  const items = groups.flatMap((g) => g.items);
  const current = Math.min(active, items.length - 1);
  const searching = ask && answered !== text;

  useEffect(() => {
    if (current >= 0) document.getElementById(`${listId}-${current}`)?.scrollIntoView({ block: 'nearest' });
  }, [current, listId]);

  const go = (item: Item | undefined) => {
    if (!item) return;
    onClose();
    void navigate(item.to);
  };
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (items.length === 0) return;
    if (e.key === 'ArrowDown') { e.preventDefault(); setActive((current + 1) % items.length); }
    if (e.key === 'ArrowUp') { e.preventDefault(); setActive((current - 1 + items.length) % items.length); }
    // Con i risultati ancora in arrivo Invio aprirebbe quelli della ricerca precedente
    if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); if (!searching) go(items[current]); }
  };

  let n = -1;
  return (
    <Dialog onClose={onClose} aria-label={tr('Cerca nel gestionale')} className="mx-auto mt-[8dvh] w-[calc(100%-2rem)] max-w-xl max-h-[80dvh] rounded-lg bg-white text-slate-900 shadow-2xl backdrop:bg-slate-900/40">
      <div className="flex max-h-[80dvh] flex-col">
        <div className="flex items-center gap-2 border-b border-line px-4 py-3">
          <Search className="w-4 h-4 text-muted shrink-0" aria-hidden="true" />
          <input
            type="search"
            data-autofocus
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={onKeyDown}
            role="combobox"
            aria-label={tr('Cerca nel gestionale')}
            aria-autocomplete="list"
            aria-expanded={items.length > 0}
            aria-controls={listId}
            aria-activedescendant={current >= 0 ? `${listId}-${current}` : undefined}
            autoComplete="off"
            placeholder={tr('Cliente, POD/PDR, indirizzo, codice pratica, pagina…')}
            className="min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-muted [&::-webkit-search-cancel-button]:hidden"
          />
          <IconButton label={tr('Chiudi')} onClick={onClose}><X className="w-4 h-4" /></IconButton>
        </div>
        <div id={listId} role="listbox" aria-label={tr('Risultati')} className="overflow-y-auto p-2 text-xs">
          {groups.map((g) => (
            <div key={g.title} role="group" aria-label={g.title} className="pb-1">
              <div className="px-2 py-1.5 font-semibold text-muted" aria-hidden="true">{g.title}</div>
              {g.items.map((item) => {
                const i = ++n;
                return (
                  <div
                    key={item.key}
                    id={`${listId}-${i}`}
                    role="option"
                    aria-selected={i === current}
                    onMouseMove={() => setActive(i)}
                    onClick={() => go(item)}
                    className={`flex items-center gap-2.5 rounded-md px-2 py-2 max-md:py-2.5 cursor-pointer ${i === current ? 'bg-sky-100' : ''}`}
                  >
                    <g.icon className="w-4 h-4 text-muted shrink-0" aria-hidden="true" />
                    <div className="min-w-0">
                      <div className="truncate font-semibold">{item.title}</div>
                      {item.detail && <div className="truncate text-muted">{item.detail}</div>}
                    </div>
                  </div>
                );
              })}
            </div>
          ))}
        </div>
        <div role="status" className="px-4 pb-3 text-xs text-muted empty:hidden">
          {error ? <span className="text-rose-700 font-medium">{error}</span>
            : searching ? tr('Ricerca in corso…')
            : ask && items.length === 0 ? tr('Nessun risultato per «{{q}}».', { q: text }) : null}
        </div>
      </div>
    </Dialog>
  );
}
