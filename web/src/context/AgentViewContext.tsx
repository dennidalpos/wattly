import React, { createContext, useContext, useEffect, useMemo, useState } from 'react';
import { Check, Users } from 'lucide-react';
import { api, can, setDataAgent, type UserInfo } from '../api/client';
import { Button, Menu, menuItemClass, useConfirmLeave } from '../components/ui';
import { tr } from '../i18n';
import { AGENT_VIEW_KEY, useAuth } from './AuthContext';

interface Agent { id: number; fullName: string }
interface AgentView {
  /** Id dell'utente di cui si vedono i dati, 'all' per tutti, vuoto per chi vede comunque solo i propri. */
  view: string;
  /** Si vedono i dati di un solo agente anche se si potrebbero vedere tutti: filtri e colonne per agente non servono. */
  narrowed: boolean;
  /** L'agente scelto, se non è chi guarda. */
  other: Agent | null;
  /** A chi vanno i dati nuovi: l'agente scelto o chi guarda. */
  ownerId: number;
  choices: Agent[];
  choose: (view: string) => Promise<void>;
}
const Ctx = createContext<AgentView>({ view: '', narrowed: false, other: null, ownerId: 0, choices: [], choose: async () => undefined });
export const useAgentView = () => useContext(Ctx);

/** Scelta di questa scheda del browser: resta ricaricando la pagina, non dopo un nuovo accesso (`AuthContext`). */
const KEY = AGENT_VIEW_KEY;
interface Saved { user: number; id: number; name: string }
const ALL = 0;
function readSaved(userId: number): Saved | null {
  try { const s = JSON.parse(sessionStorage.getItem(KEY) || 'null') as Saved | null; return s && s.user === userId && Number.isInteger(s.id) ? s : null; } catch { return null; }
}

/** Per chi può vedere i clienti di tutti: entrando vede i propri dati, poi sceglie un agente o tutti. */
export function AgentViewProvider({ user, children }: { user: UserInfo; children: React.ReactNode }) {
  const wide = can(user, 'clients.all');
  const [saved, setSaved] = useState<Saved | null>(() => readSaved(user.id));
  const [choices, setChoices] = useState<Agent[]>([]);
  const confirmLeave = useConfirmLeave();
  useEffect(() => {
    if (!wide) return;
    let left = false;
    const load = () => { api<{ users: Agent[] }>('/api/users/assignable').then((r) => { if (!left) setChoices(r.users.filter((u) => u.id !== user.id)); }).catch(() => undefined); };
    load();
    window.addEventListener('focus', load);
    return () => { left = true; window.removeEventListener('focus', load); };
  }, [wide, user.id]);
  const view = !wide ? '' : !saved ? String(user.id) : saved.id === ALL ? 'all' : String(saved.id);
  // Prima dei figli: le loro richieste partono già con la scelta giusta
  setDataAgent(view);
  useEffect(() => () => { setDataAgent(''); }, []);
  const value = useMemo<AgentView>(() => {
    const other = view && view !== 'all' && saved ? { id: saved.id, fullName: choices.find((c) => c.id === saved.id)?.fullName ?? saved.name } : null;
    return {
      view, narrowed: view !== '' && view !== 'all', other, ownerId: other?.id ?? user.id, choices,
      choose: async (next) => {
        if (next === view || !(await confirmLeave())) return;
        const s = next === 'all' ? { user: user.id, id: ALL, name: '' } : next === String(user.id) ? null : { user: user.id, id: Number(next), name: choices.find((c) => String(c.id) === next)?.fullName ?? '' };
        try { if (s) sessionStorage.setItem(KEY, JSON.stringify(s)); else sessionStorage.removeItem(KEY); } catch { /* memoria del browser non disponibile: vale finché la pagina resta aperta */ }
        setSaved(s);
      }
    };
  }, [view, saved, choices, user.id, confirmLeave]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

/** Selettore nella barra in alto. */
export function AgentViewMenu() {
  const { view, other, choices, choose } = useAgentView();
  const { user } = useAuth();
  if (!view || !user) return null;
  const label = view === 'all' ? tr('Tutti gli agenti') : other ? other.fullName : tr('Solo i miei');
  const mine = String(user.id);
  return (
    <Menu label={tr('Dati mostrati: {{name}}', { name: label })} variant={view === mine ? 'ghost' : 'secondary'}
      trigger={<><Users className={`w-4 h-4 ${view === mine ? '' : 'text-brand'}`} aria-hidden="true" /> <span className="max-xl:hidden max-w-28 2xl:max-w-40 truncate">{label}</span></>}>
      {[{ key: mine, name: tr('Solo i miei') }, { key: 'all', name: tr('Tutti gli agenti') }, ...choices.map((c) => ({ key: String(c.id), name: c.fullName }))].map((c) => (
        <button key={c.key} type="button" aria-pressed={c.key === view} className={menuItemClass}
          onClick={(e) => { e.currentTarget.closest<HTMLElement>('[popover]')?.hidePopover(); void choose(c.key); }}>
          <Check className={`w-4 h-4 shrink-0 text-brand ${c.key === view ? '' : 'invisible'}`} aria-hidden="true" />
          <span className="min-w-0 font-medium truncate">{c.name}</span>
        </button>
      ))}
    </Menu>
  );
}

/** Pagine che non seguono la scelta: impostazioni, primi passi e accessi ai portali sono di chi è entrato. */
const OWN_PAGES = /^\/(impostazioni|primi-passi|fornitori\/accessi)(\/|$)/;

/** In cima alle pagine quando i dati sono di un altro agente: di chi sono, che cosa succede scrivendo e come tornare ai propri. */
export function AgentViewNotice({ pathname }: { pathname: string }) {
  const { other, choose } = useAgentView();
  const { user } = useAuth();
  if (!other || !user || OWN_PAGES.test(pathname)) return null;
  return (
    <div role="status" className="mb-4 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900">
      <Users className="w-4 h-4" aria-hidden="true" />
      <span className="min-w-0 wrap-anywhere">{tr('Stai vedendo i dati di {{name}}: i clienti nuovi vanno a questo agente, nel registro resta il tuo nome.', { name: other.fullName })}</span>
      <Button size="xs" variant="link" onClick={() => void choose(String(user.id))}>{tr('Torna ai miei dati')}</Button>
    </div>
  );
}
