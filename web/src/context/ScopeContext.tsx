import React, { createContext, useContext, useEffect, useMemo, useState } from 'react';
import { Check, Layers } from 'lucide-react';
import { matchPath } from 'react-router-dom';
import { api, setDataScope } from '../api/client';
import { Button, Menu, menuItemClass, useConfirmLeave, useHasUnsaved } from '../components/ui';
import { tr } from '../i18n';
import { affiliationName } from '../lib/affiliations';
import { usePortal } from './PortalContext';
import { usePreference } from './PreferencesContext';

export interface ScopeChoice { key: string; kind: 'agenzia' | 'diretto' | 'portale' | 'letto' | 'nessuno'; name: string; portal: string | null }
interface ScopeCtx { scope: string; choices: ScopeChoice[]; choose: (key: string) => Promise<void> }
const Ctx = createContext<ScopeCtx>({ scope: '', choices: [], choose: async () => undefined });
export const useScope = () => useContext(Ctx);

export const originName = (c: ScopeChoice) => (c.kind === 'nessuno' ? tr('Senza mandato') : c.kind === 'letto' ? tr('Righe già lette') : affiliationName(c));
export const originDetail = (c: ScopeChoice) => ({
  agenzia: c.portal && c.portal !== c.name ? (/^portal/i.test(c.portal) ? `${tr('Agenzia')} · ${c.portal}` : tr('Agenzia · portale {{name}}', { name: c.portal })) : tr('Agenzia'),
  diretto: tr('Tutti i mandati diretti'), portale: tr('Portale senza agenzia'), letto: tr('Senza agenzia'), nessuno: tr('Pratiche da collegare a un mandato')
})[c.kind];

/** Scelta di portale o mandato, ricordata per ogni utente. Le richieste al server la portano da sole (`setDataScope`). */
export function ScopeProvider({ children }: { children: React.ReactNode }) {
  const [stored, setSaved] = usePreference<string>('scope', '');
  // Prima ogni mandato diretto era una voce a sé (`d:<id>`): una scelta salvata allora vale «Fornitori diretti»
  const saved = /^d:\d+$/.test(stored) ? 'diretti' : stored;
  const [choices, setChoices] = useState<ScopeChoice[] | null>(null);
  const { lastFinishedAt } = usePortal();
  const confirmLeave = useConfirmLeave();
  useEffect(() => {
    let left = false;
    const load = () => { api<{ choices: ScopeChoice[] }>('/api/mandates/scope').then((r) => { if (!left) setChoices(r.choices); }).catch(() => undefined); };
    load();
    window.addEventListener('focus', load);
    return () => { left = true; window.removeEventListener('focus', load); };
  }, [lastFinishedAt]);
  // Una scelta che non esiste più (mandato tolto) torna a "Tutti". Cambiandola la pagina riparte: con modifiche non salvate
  // si aspetta che siano salvate o lasciate, e intanto pagina e richieste restano sulla scelta di prima
  const wanted = choices && (choices.length < 2 || !choices.some((c) => c.key === saved)) ? '' : saved;
  const unsaved = useHasUnsaved();
  const [scope, setScope] = useState(wanted);
  if (scope !== wanted && (!unsaved || wanted === saved)) setScope(wanted);
  // Prima dei figli: le loro richieste partono già con la scelta giusta
  setDataScope(scope);
  const value = useMemo(() => ({
    scope, choices: choices || [],
    choose: async (key: string) => { if (key !== scope && await confirmLeave()) setSaved(key); }
  }), [scope, choices, confirmLeave]); // eslint-disable-line react-hooks/exhaustive-deps -- setSaved cambia a ogni disegno ma fa sempre la stessa cosa
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

/** Selettore nella barra in alto: c'è solo quando i dati arrivano da almeno due mandati o portali. */
export function ScopeMenu() {
  const { scope, choices, choose } = useScope();
  if (choices.length < 2) return null;
  const current = choices.find((c) => c.key === scope);
  const label = current ? originName(current) : tr('Tutti i mandati');
  return (
    <Menu label={tr('Mandato mostrato: {{name}}', { name: label })} variant={current ? 'secondary' : 'ghost'}
      trigger={<><Layers className={`w-4 h-4 ${current ? 'text-brand' : ''}`} aria-hidden="true" /> <span className="max-lg:hidden max-w-40 truncate">{label}</span></>}>
      {[null, ...choices].map((c) => {
        const active = (c?.key || '') === scope;
        return (
          <button key={c?.key || 'all'} type="button" aria-pressed={active} className={menuItemClass}
            onClick={(e) => { e.currentTarget.closest<HTMLElement>('[popover]')?.hidePopover(); void choose(c?.key || ''); }}>
            <Check className={`w-4 h-4 shrink-0 text-brand ${active ? '' : 'invisible'}`} aria-hidden="true" />
            <span className="min-w-0">
              <span className="block font-medium truncate">{c ? originName(c) : tr('Tutti i mandati')}</span>
              {c && <span className="block text-muted">{originDetail(c)}</span>}
            </span>
          </button>
        );
      })}
    </Menu>
  );
}

/** Pagine in cui la scelta filtra i dati. */
const SCOPED = ['/', '/clienti/da-sistemare', '/pratiche', '/pratiche/scadenze', '/pratiche/portale', '/provvigioni/riepilogo', '/offerte'];

/** In cima alle pagine filtrate: cosa si sta vedendo e come tornare a vedere tutto. Agenzie e Importi non seguono la scelta, e lo dicono. */
export function ScopeNotice({ pathname }: { pathname: string }) {
  const { scope } = useScope();
  const total = pathname === '/provvigioni';
  const all = total || pathname === '/fornitori/agenzie';
  const space = matchPath('/fornitori/agenzie/:key/*', pathname)?.params.key;
  const everything = all || (space !== undefined && space !== scope);
  if (!everything) return SCOPED.includes(pathname) ? <ScopeLine /> : null;
  return <ScopeLine text={(name) => (space ? tr('In alto hai scelto {{name}}: vale per le altre pagine, non per questa agenzia.', { name })
    : total ? tr('In alto hai scelto {{name}}: qui il totale è sempre di tutte le agenzie e di tutti i mandati.', { name })
      : tr('In alto hai scelto {{name}}: vale per le altre pagine, qui le vedi tutte.', { name }))} />;
}

/** La riga dell'avviso, anche dentro un riquadro filtrato di una pagina che per il resto non lo è. */
export function ScopeLine({ text = (name) => tr('Vedi solo: {{name}}', { name }) }: { text?: (name: string) => string }) {
  const { scope, choices, choose } = useScope();
  if (!scope) return null;
  const c = choices.find((x) => x.key === scope);
  return (
    <div role="status" className="mb-4 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-md border border-line bg-white px-3 py-2 text-xs text-slate-700">
      <Layers className="w-4 h-4 text-brand" aria-hidden="true" />
      <span className="min-w-0 wrap-anywhere">{text(c ? originName(c) : '…')}</span>
      <Button size="xs" variant="link" onClick={() => void choose('')}>{tr('Mostra tutti')}</Button>
    </div>
  );
}

/**
 * Provenienza di una riga; compare solo se ci sono più mandati o portali e, salvo `always`, se si vedono tutti insieme.
 * Con `supplier` tace quando ripeterebbe il nome del fornitore (un'agenzia o un portale che si chiama come lui).
 */
export function OriginTag({ origin, always = false, supplier }: { origin?: string | null; always?: boolean; supplier?: string }) {
  const { scope, choices } = useScope();
  const c = choices.length > 1 && (always || !scope) ? choices.find((x) => x.key === origin) : undefined;
  return c && originName(c) !== supplier ? <div className="text-xs text-muted min-[87.5rem]:whitespace-nowrap" title={originDetail(c)}>{originName(c)}</div> : null;
}

/** Come `OriginTag`, per le righe in cui serve il solo testo. */
export function useOriginName(): (origin?: string | null) => string {
  const { scope, choices } = useScope();
  return (origin) => { const c = choices.length > 1 && !scope ? choices.find((x) => x.key === origin) : undefined; return c ? originName(c) : ''; };
}
