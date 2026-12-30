import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { useBlocker, useLocation, useNavigate } from 'react-router-dom';
import { useConfirm } from './ConfirmDialog';
import { tr } from '../../i18n';

/**
 * Modifiche non salvate (lotto v11, U2; tasto Indietro dal 20/12/2026, 5O.2).
 * Una pagina con un modulo dichiara `useUnsavedChanges('chiave', modificato, ambito?)`:
 * - chiudendo o ricaricando la scheda del browser compare l'avviso del browser;
 * - qualsiasi cambio di pagina dentro l'app (menu, schede, link, tasto Indietro/Avanti del browser) che esce
 *   dall'ambito del modulo chiede conferma. L'ambito è un prefisso di indirizzo (es. `/clienti/12`, così le
 *   linguette della scheda cliente non chiedono nulla); se manca vale l'indirizzo della pagina. Può indicare anche dei
 *   parametri (es. `/pratiche/moduli?modulo=scheda`): si esce dal modulo anche quando cambia uno di quelli.
 * Dove i moduli sono più di uno si passa anche un nome (`label`, es. la linguetta): la domanda dice dove sono le
 * modifiche e la pagina può segnarle con `useUnsavedLabels` (D16). Nelle pagine a riquadri il nome è quello del riquadro (`UnsavedPlace`).
 */
interface Entry { scope: string; label?: string }
interface Ctx {
  dirty: boolean;
  entries: Map<string, Entry>;
  setDirty: (key: string, value: boolean, scope?: string, label?: string) => void;
  allowNext: () => void;
}

const UnsavedContext = createContext<Ctx>({ dirty: false, entries: new Map(), setDirty: () => {}, allowNext: () => {} });
/** Nome del riquadro che contiene i moduli: vale per quelli che non ne passano uno loro. */
export const UnsavedPlace = createContext<string | undefined>(undefined);

/** Domanda di uscita; con i nomi dei moduli modificati dice dove sono le modifiche. */
function confirmOpts(entries: Entry[]) {
  const labels = [...new Set(entries.map((e) => e.label))];
  const where = labels.length > 0 && labels.every(Boolean) ? tr(' in: {{v}}', { v: labels.join(', ') }) : '';
  return {
    title: tr('Modifiche non salvate'),
    message: tr('Hai modificato dei dati senza salvarli{{where}}. Se continui, le modifiche vanno perse.', { where }),
    confirmLabel: tr('Esci senza salvare'),
    danger: true
  };
}

function inScope({ pathname, search }: { pathname: string; search: string }, scope: string): boolean {
  const [address, query] = scope.split('?');
  const s = address.replace(/\/+$/, '');
  const now = new URLSearchParams(search);
  return (pathname === s || pathname.startsWith(`${s}/`)) && [...new URLSearchParams(query)].every(([k, v]) => (now.get(k) ?? '') === v);
}

export function UnsavedChangesProvider({ children }: { children: React.ReactNode }) {
  const [entries, setEntries] = useState<Map<string, Entry>>(new Map());
  const setDirty = useCallback((key: string, value: boolean, scope?: string, label?: string) => {
    setEntries((prev) => {
      const old = prev.get(key);
      if (value ? old && old.scope === scope && old.label === label : !old) return prev;
      const next = new Map(prev);
      if (value) next.set(key, { scope: scope || window.location.pathname, label }); else next.delete(key);
      return next;
    });
  }, []);
  const dirty = entries.size > 0;

  // Uscita già confermata (useConfirmLeave): la navigazione che segue non chiede una seconda volta.
  const allowRef = useRef(false);
  const allowNext = useCallback(() => {
    allowRef.current = true;
    window.setTimeout(() => { allowRef.current = false; }, 1500);
  }, []);

  useEffect(() => {
    if (!dirty) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ''; };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [dirty]);

  const blocker = useBlocker(({ nextLocation }) => {
    if (!dirty) return false;
    if (allowRef.current) { allowRef.current = false; return false; }
    return Array.from(entries.values()).some((e) => !inScope(nextLocation, e.scope));
  });
  const confirm = useConfirm();
  const entriesRef = useRef(entries);
  entriesRef.current = entries;
  useEffect(() => {
    if (blocker.state !== 'blocked') return;
    const next = blocker.location;
    const leaving = Array.from(entriesRef.current.values()).filter((e) => !inScope(next, e.scope));
    void confirm(confirmOpts(leaving)).then((ok) => (ok ? blocker.proceed() : blocker.reset()));
  }, [blocker, confirm]);

  const value = useMemo(() => ({ dirty, entries, setDirty, allowNext }), [dirty, entries, setDirty, allowNext]);
  return <UnsavedContext.Provider value={value}>{children}</UnsavedContext.Provider>;
}

/** Segnala che il modulo `key` ha modifiche non salvate; si azzera da solo quando il componente esce. */
export function useUnsavedChanges(key: string, isDirty: boolean, scope?: string, label?: string) {
  const { setDirty } = useContext(UnsavedContext);
  const { pathname } = useLocation();
  const effectiveScope = scope || pathname;
  const place = useContext(UnsavedPlace);
  const name = label ?? place;
  useEffect(() => { setDirty(key, isDirty, effectiveScope, name); }, [key, isDirty, effectiveScope, name, setDirty]);
  useEffect(() => () => setDirty(key, false), [key, setDirty]);
}

/** Vero se nella pagina ci sono modifiche non salvate. */
export function useHasUnsaved(): boolean {
  return useContext(UnsavedContext).dirty;
}

/** Nomi (`label`) dei moduli con modifiche non salvate, per segnarli nella pagina. */
export function useUnsavedLabels(): Set<string> {
  const { entries } = useContext(UnsavedContext);
  return useMemo(() => new Set(Array.from(entries.values()).map((e) => e.label).filter((l): l is string => Boolean(l))), [entries]);
}

/**
 * Modulo confrontato con la sua "fotografia" iniziale (D14): è modificato quando `value` è diverso dall'ultima
 * versione salvata. `markSaved(v)` aggiorna la fotografia (dopo il salvataggio o quando arrivano i dati dal server);
 * senza argomento usa il valore attuale. `enabled = false` (es. modulo chiuso) non segnala nulla.
 */
export function useFormSnapshot<T>(key: string, value: T, opts?: { scope?: string; enabled?: boolean; label?: string }) {
  const current = JSON.stringify(value ?? null);
  const [baseline, setBaseline] = useState(current);
  const currentRef = useRef(current);
  currentRef.current = current;
  const dirty = (opts?.enabled ?? true) && current !== baseline;
  useUnsavedChanges(key, dirty, opts?.scope, opts?.label);
  const markSaved = useCallback((v?: T) => {
    setBaseline(v === undefined ? currentRef.current : JSON.stringify(v ?? null));
  }, []);
  return { dirty, markSaved };
}

/**
 * Da usare nell'onClick dei link (menu, schede): con modifiche non salvate blocca il link, chiede conferma
 * e solo se l'utente accetta porta all'indirizzo `to`. Un link a un altro riquadro della stessa pagina non fa perdere nulla e non chiede.
 */
export function useGuardedLink(): (e: React.MouseEvent, to: string) => void {
  const { dirty, entries } = useContext(UnsavedContext);
  const confirmLeave = useConfirmLeave();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  return useCallback((e: React.MouseEvent, to: string) => {
    if (!dirty || e.ctrlKey || e.metaKey || e.shiftKey || e.button !== 0) return;
    const next = new URL(to, window.location.origin);
    if (next.hash && next.pathname === pathname && [...entries.values()].every((x) => inScope(next, x.scope))) return;
    e.preventDefault();
    void confirmLeave().then((ok) => { if (ok) void navigate(to); });
  }, [dirty, entries, pathname, confirmLeave, navigate]);
}

/** Per uscite già confermate dalla pagina con una sua domanda: la navigazione subito dopo non chiede di nuovo. */
export function useAllowLeave(): () => void {
  return useContext(UnsavedContext).allowNext;
}

/**
 * Restituisce una funzione che, se ci sono modifiche non salvate, chiede conferma prima di lasciare la pagina. Con `only` conta solo il
 * modulo con quella chiave: lo si svuota restando nella pagina, e gli altri non c'entrano.
 */
export function useConfirmLeave(): (only?: string) => Promise<boolean> {
  const { entries, allowNext } = useContext(UnsavedContext);
  const confirm = useConfirm();
  const entriesRef = useRef(entries);
  entriesRef.current = entries;
  return useCallback(async (only?: string) => {
    const lost = [...entriesRef.current].filter(([key]) => !only || key === only).map(([, entry]) => entry);
    if (lost.length === 0) return true;
    const ok = await confirm(confirmOpts(lost));
    if (ok && !only) allowNext();
    return ok;
  }, [confirm, allowNext]);
}

/** Chiusura di un pannello con un modulo: se ci sono modifiche non salvate chiede conferma prima di perderle. */
export function usePanelClose(dirty: boolean, onClose: () => void): () => Promise<void> {
  const confirm = useConfirm();
  return async () => {
    if (dirty && !(await confirm({ title: tr('Modifiche non salvate'), message: tr('Chiudendo il pannello le modifiche vanno perse.'), confirmLabel: tr('Chiudi senza salvare'), danger: true }))) return;
    onClose();
  };
}
