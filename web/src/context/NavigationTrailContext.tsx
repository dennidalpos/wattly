import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { tr } from '../i18n';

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
  [/^\/clienti\/nuovo-da-documento/, 'Nuovo cliente da bolletta'],
  [/^\/clienti\/importa/, 'Importa clienti'],
  [/^\/clienti\/mappa/, 'Mappa'],
  [/^\/clienti\/da-sistemare/, 'Da completare'],
  [/^\/clienti\/\d+/, 'Scheda cliente'],
  [/^\/clienti/, 'Clienti'],
  [/^\/pratiche\/aggiorna-da-file/, 'Aggiorna da file'],
  [/^\/pratiche\/scadenze/, 'Scadenze'],
  [/^\/pratiche\/verifica/, 'Verifica regole'],
  [/^\/pratiche\/moduli/, 'Moduli da compilare'],
  [/^\/pratiche/, 'Pratiche'],
  [/^\/provvigioni\/piani/, 'Piani'],
  [/^\/provvigioni\/compensi/, 'Registro compensi'],
  [/^\/provvigioni/, 'Provvigioni'],
  [/^\/offerte/, 'Documenti e CTE'],
  [/^\/fornitori\/agenzie\/[^/]+/, 'Agenzia'],
  [/^\/fornitori\/agenzie/, 'Agenzie'],
  [/^\/fornitori\/mandati/, 'Mandati'],
  [/^\/fornitori/, 'Fornitori'],
  [/^\/portali\/accessi/, 'Accessi ai portali'],
  [/^\/portali/, 'Pratiche dal portale'],
  [/^\/impostazioni\/profilo/, 'Profilo'],
  [/^\/impostazioni\/azienda/, 'Azienda'],
  [/^\/impostazioni\/utenti/, 'Utenti'],
  [/^\/impostazioni\/dati/, 'Dati'],
  [/^\/impostazioni\/moduli/, 'Moduli'],
  [/^\/impostazioni\/informazioni/, 'Informazioni'],
  [/^\/impostazioni/, 'Impostazioni'],
  [/^\/primi-passi/, 'Primi passi']
];

/** Chiave logica della pagina: ignora query/hash e normalizza le sub-tab di cliente e agenzia per non duplicare il percorso. */
export function logicalRouteKey(fullPath: string): string {
  const pathname = (fullPath.split(/[?#]/)[0] || '/').replace(/\/+$/, '') || '/';
  const clientMatch = pathname.match(/^(\/clienti\/\d+)(?:\/.*)?$/);
  if (clientMatch) return clientMatch[1];
  const agencyMatch = pathname.match(/^(\/fornitori\/agenzie\/[^/]+)(?:\/.*)?$/);
  if (agencyMatch) return agencyMatch[1];
  return pathname;
}

export function labelForPath(fullPath: string): string {
  const pathname = fullPath.split(/[?#]/)[0] || '/';
  const hit = PATH_LABELS.find(([re]) => re.test(pathname));
  return tr(hit ? hit[1] : 'Pagina precedente');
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
    const currentKey = logicalRouteKey(fullPath);
    const current: TrailEntry = { path: fullPath, label: labelForPath(fullPath) };
    setTrail((prev) => {
      if (prev.length > 0 && logicalRouteKey(prev[prev.length - 1].path) === currentKey) {
        const last = prev[prev.length - 1];
        return [...prev.slice(0, -1), { path: fullPath, label: last.label }];
      }
      if (stateFrom?.path && logicalRouteKey(stateFrom.path) !== currentKey) {
        const fromKey = logicalRouteKey(stateFrom.path);
        const idx = prev.findIndex((e) => logicalRouteKey(e.path) === fromKey);
        const base = idx >= 0 ? prev.slice(0, idx + 1) : [...prev, { path: stateFrom.path, label: stateFrom.label || labelForPath(stateFrom.path) }];
        return [...base, current].slice(-MAX_TRAIL);
      }
      const existing = prev.findIndex((e) => logicalRouteKey(e.path) === currentKey);
      if (existing >= 0) {
        const kept = prev.slice(0, existing + 1);
        const last = kept[kept.length - 1];
        return [...kept.slice(0, -1), { path: fullPath, label: last.label }];
      }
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

  const value = useMemo<TrailContextValue>(() => {
    const currentKey = logicalRouteKey(fullPath);
    const explicitPrev = stateFrom?.path && logicalRouteKey(stateFrom.path) !== currentKey
      ? { path: stateFrom.path, label: stateFrom.label || labelForPath(stateFrom.path) }
      : null;
    let trailPrev: TrailEntry | null = null;
    for (let i = trail.length - 1; i >= 0; i--) {
      if (logicalRouteKey(trail[i].path) !== currentKey) {
        trailPrev = trail[i];
        break;
      }
    }
    return {
      trail,
      previous: explicitPrev ?? trailPrev,
      setCurrentLabel
    };
  }, [trail, fullPath, stateFrom?.path, stateFrom?.label]);

  return <TrailContext value={value}>{children}</TrailContext>;
}

export function useNavigationTrail() {
  return useContext(TrailContext);
}

/** Stato da passare ai `<Link state={fromHere(label)}>` per garantire il ritorno alla pagina corrente. */
export function useFromHere() {
  const location = useLocation();
  const path = `${location.pathname}${location.search}${location.hash}`;
  return useCallback((label?: string) => ({ from: { path, label: label || labelForPath(path) } satisfies TrailEntry }), [path]);
}
