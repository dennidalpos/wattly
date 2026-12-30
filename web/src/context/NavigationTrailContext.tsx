import React, { createContext, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';

export interface TrailEntry {
  path: string;
  label: string;
}

interface TrailContextValue {
  trail: TrailEntry[];
  previous: TrailEntry | null;
  setCurrentLabel: (label: string) => void;
}

const MAX_TRAIL = 10;

const PATH_LABELS: Array<[RegExp, string]> = [
  [/^\/$/, 'Oggi'],
  [/^\/clienti\/nuovo-da-documento/, 'Nuovo cliente da documento'],
  [/^\/clienti\/importa/, 'Importa clienti'],
  [/^\/clienti\/\d+/, 'Scheda cliente'],
  [/^\/clienti/, 'Clienti'],
  [/^\/pratiche\/aggiorna-da-file/, 'Aggiorna pratiche da file'],
  [/^\/pratiche\/verifica/, 'Verifica regole'],
  [/^\/pratiche\/moduli/, 'Moduli da compilare'],
  [/^\/pratiche/, 'Pratiche'],
  [/^\/provvigioni/, 'Provvigioni'],
  [/^\/offerte/, 'Documenti e CTE'],
  [/^\/fornitori\/agenzie\/[^/]+/, 'Agenzia'],
  [/^\/fornitori\/agenzie/, 'Agenzie'],
  [/^\/fornitori\/mandati/, 'Mandati'],
  [/^\/fornitori/, 'Fornitori'],
  [/^\/portali\/accessi/, 'Accessi ai portali'],
  [/^\/portali/, 'Pratiche dal portale'],
  [/^\/impostazioni\/profilo/, 'Il mio profilo'],
  [/^\/impostazioni\/preferenze/, 'Preferenze'],
  [/^\/impostazioni\/informazioni/, 'Fonti e informazioni'],
  [/^\/impostazioni\/utenti/, 'Utenti'],
  [/^\/impostazioni/, 'Impostazioni'],
  [/^\/primi-passi/, 'Primi passi']
];

export function labelForPath(fullPath: string): string {
  const pathname = fullPath.split(/[?#]/)[0] || '/';
  const hit = PATH_LABELS.find(([re]) => re.test(pathname));
  return hit ? hit[1] : 'Pagina precedente';
}

const TrailContext = createContext<TrailContextValue>({ trail: [], previous: null, setCurrentLabel: () => {} });

/** Ricorda le ultime pagine visitate e i riferimenti `state.from` per offrire breadcrumb e ritorno indietro. */
export function NavigationTrailProvider({ children }: { children: React.ReactNode }) {
  const location = useLocation();
  const fullPath = `${location.pathname}${location.search}${location.hash}`;
  const stateFrom = (location.state as { from?: TrailEntry } | null)?.from;
  const [trail, setTrail] = useState<TrailEntry[]>([]);
  const lastPath = useRef('');

  useEffect(() => {
    if (lastPath.current === fullPath) return;
    lastPath.current = fullPath;
    const current: TrailEntry = { path: fullPath, label: labelForPath(fullPath) };
    setTrail((prev) => {
      if (stateFrom?.path && stateFrom.path !== fullPath) {
        const idx = prev.findIndex((e) => e.path === stateFrom.path);
        const base = idx >= 0 ? prev.slice(0, idx + 1) : [...prev, { path: stateFrom.path, label: stateFrom.label || labelForPath(stateFrom.path) }];
        return [...base, current].slice(-MAX_TRAIL);
      }
      const existing = prev.findIndex((e) => e.path === fullPath);
      if (existing >= 0) return prev.slice(0, existing + 1);
      return [...prev, current].slice(-MAX_TRAIL);
    });
  }, [fullPath, stateFrom?.path, stateFrom?.label]);

  const setCurrentLabel = (label: string) => {
    if (!label) return;
    setTrail((prev) => {
      if (prev.length === 0) return prev;
      const last = prev[prev.length - 1];
      if (last.label === label) return prev;
      return [...prev.slice(0, -1), { ...last, label }];
    });
  };

  const value = useMemo<TrailContextValue>(() => ({
    trail,
    previous: stateFrom?.path ? { path: stateFrom.path, label: stateFrom.label || labelForPath(stateFrom.path) } : trail.length >= 2 ? trail[trail.length - 2] : null,
    setCurrentLabel
  }), [trail, stateFrom?.path, stateFrom?.label]);

  return <TrailContext value={value}>{children}</TrailContext>;
}

export function useNavigationTrail() {
  return useContext(TrailContext);
}

/** Stato da passare ai `<Link state={fromHere(label)}>` per garantire il ritorno alla pagina corrente. */
export function useFromHere() {
  const location = useLocation();
  const path = `${location.pathname}${location.search}${location.hash}`;
  return (label?: string) => ({ from: { path, label: label || labelForPath(path) } satisfies TrailEntry });
}
