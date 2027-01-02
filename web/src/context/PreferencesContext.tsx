import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../api/client';
import { onBeforeLogout } from '../lib/before-logout';
import { useAuth } from './AuthContext';

/**
 * Preferenze personali persistenti (salvate sul server per utente, con copia locale per avvio istantaneo).
 * Ogni utente ha le proprie: cambiando utente si ricaricano.
 */
interface PrefsCtx {
  ready: boolean;
  /** Il server ha risposto (o non risponde): prima può esserci solo la copia di questo browser, vuota su un PC nuovo. */
  synced: boolean;
  get: <T>(key: string) => T | undefined;
  set: (key: string, value: unknown) => void;
  remove: (key: string) => void;
  keys: string[];
}

const PreferencesContext = createContext<PrefsCtx>({ ready: false, synced: false, get: () => undefined, set: () => {}, remove: () => {}, keys: [] });

const localKey = (userId: number) => `prefs:u${userId}`;

function readLocal(userId: number): Record<string, unknown> {
  try { return JSON.parse(localStorage.getItem(localKey(userId)) || '{}'); } catch { return {}; }
}

function writeLocal(userId: number, prefs: Record<string, unknown>): void {
  try { localStorage.setItem(localKey(userId), JSON.stringify(prefs)); } catch { /* memoria del browser piena o spenta: le preferenze restano sul server */ }
}

export function PreferencesProvider({ children }: { children: React.ReactNode }) {
  const { user } = useAuth();
  const userId = user?.id ?? null;
  const [prefs, setPrefs] = useState<Record<string, unknown>>({});
  const [ready, setReady] = useState(false);
  const [synced, setSynced] = useState(false);
  const timers = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());
  // Valori in attesa di salvataggio: se si lascia la pagina o si esce dall'account prima dei 500 ms partono subito (keepalive), non si perdono
  const pending = useRef<Map<string, unknown>>(new Map());
  /** Chiavi cambiate o tolte prima che il server rispondesse: la sua risposta è più vecchia e non le copre. */
  const touched = useRef<Set<string>>(new Set());

  useEffect(() => {
    const flush = () => {
      const saves: Array<Promise<unknown>> = [];
      for (const [key, value] of pending.current) {
        const t = timers.current.get(key);
        if (t) clearTimeout(t);
        timers.current.delete(key);
        saves.push(api(`/api/preferences/${encodeURIComponent(key)}`, { method: 'PUT', body: JSON.stringify({ value }), keepalive: true }).catch(() => {}));
      }
      pending.current.clear();
      return Promise.all(saves);
    };
    const onHide = () => void flush();
    window.addEventListener('pagehide', onHide);
    const forget = onBeforeLogout(flush);
    return () => { window.removeEventListener('pagehide', onHide); forget(); };
  }, []);

  useEffect(() => {
    // Cambio utente: annulla i salvataggi pendenti del precedente
    for (const t of timers.current.values()) clearTimeout(t);
    timers.current.clear();
    pending.current.clear();
    touched.current.clear();
    setSynced(false);
    if (userId == null || user?.mustChangePassword) { setPrefs({}); setReady(false); return; }
    setPrefs(readLocal(userId));
    setReady(true);
    let cancelled = false;
    api<{ preferences: Record<string, unknown> }>('/api/preferences')
      .then((r) => {
        if (cancelled) return;
        setPrefs((now) => {
          const next = { ...r.preferences };
          for (const key of touched.current) if (key in now) next[key] = now[key]; else delete next[key];
          writeLocal(userId, next);
          return next;
        });
        setSynced(true);
      })
      .catch(() => { if (!cancelled) setSynced(true); /* offline: resta la copia locale */ });
    return () => { cancelled = true; };
  }, [userId, user?.mustChangePassword]);

  const set = useCallback((key: string, value: unknown) => {
    if (userId == null) return;
    touched.current.add(key);
    setPrefs((prev) => {
      const next = { ...prev, [key]: value };
      writeLocal(userId, next);
      return next;
    });
    const old = timers.current.get(key);
    if (old) clearTimeout(old);
    pending.current.set(key, value);
    timers.current.set(key, setTimeout(() => {
      timers.current.delete(key);
      pending.current.delete(key);
      api(`/api/preferences/${encodeURIComponent(key)}`, { method: 'PUT', body: JSON.stringify({ value }) }).catch(() => {});
    }, 500));
  }, [userId]);

  const remove = useCallback((key: string) => {
    if (userId == null) return;
    touched.current.add(key);
    setPrefs((prev) => {
      const next = { ...prev };
      delete next[key];
      writeLocal(userId, next);
      return next;
    });
    const old = timers.current.get(key);
    if (old) { clearTimeout(old); timers.current.delete(key); }
    pending.current.delete(key);
    api(`/api/preferences/${encodeURIComponent(key)}`, { method: 'DELETE' }).catch(() => {});
  }, [userId]);

  const get = useCallback(<T,>(key: string) => prefs[key] as T | undefined, [prefs]);

  const keys = useMemo(() => Object.keys(prefs), [prefs]);
  return <PreferencesContext.Provider value={{ ready, synced, get, set, remove, keys }}>{children}</PreferencesContext.Provider>;
}

/** true quando le preferenze dell'utente sono caricate (almeno la copia locale). */
export function usePreferencesReady(): boolean {
  return useContext(PreferencesContext).ready;
}

/** true quando le preferenze sono quelle salvate sul server, non solo la copia di questo browser. */
export function usePreferencesSynced(): boolean {
  return useContext(PreferencesContext).synced;
}

/** Chiavi salvate e cancellazione in blocco (Preferenze → azzera filtri, colonne, ordinamenti). */
export function usePreferenceKeys(): { keys: string[]; removeWhere: (test: (key: string) => boolean) => number } {
  const { keys, remove } = useContext(PreferencesContext);
  return {
    keys,
    removeWhere: (test) => {
      const hit = keys.filter(test);
      for (const k of hit) remove(k);
      return hit.length;
    }
  };
}

/** Valore persistente per l'utente corrente (come useState, ma salvato sul server). */
export function usePreference<T>(key: string, fallback: T): [T, (v: T) => void, () => void] {
  const { get, set, remove } = useContext(PreferencesContext);
  const stored = get<T>(key);
  const value = stored === undefined ? fallback : stored;
  return [value, (v: T) => set(key, v), () => remove(key)];
}

/**
 * Filtro di una tabella ricordato per l'utente (chiave `filter.<pagina>.<nome>`).
 * Un valore arrivato dall'indirizzo (es. link "pratiche KO" da Oggi) vale solo per la visita corrente
 * (vuoto = nessun filtro) e non sovrascrive il filtro salvato, finché l'utente non cambia il filtro a mano.
 */
export function useRememberedFilter(key: string, urlValue?: string | null): [string, (v: string) => void] {
  const [saved, setSaved] = usePreference<string>(`filter.${key}`, '');
  const [override, setOverride] = useState<string | null>(urlValue ?? null);
  const value = override ?? (typeof saved === 'string' ? saved : '');
  const set = (v: string) => {
    setOverride(null);
    setSaved(v);
  };
  return [value, set];
}
