import React, { Suspense, useEffect, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { useLocation, useNavigate } from 'react-router-dom';
import { cardClass, Notice, PageSkeleton, UnsavedPlace, useUnsavedLabels } from '../ui';
import { tr } from '../../i18n';
import { ErrorBoundary } from './ErrorBoundary';
import type { HubTab } from './TabHub';

export interface Panel {
  /** Indirizzo intero: la pagina e, dopo `#`, il nome del riquadro. Quello che segue un `/` (`#riferimenti/voce`) lo legge il riquadro */
  link: string;
  label: string;
  element: React.ReactNode;
  hidden?: boolean;
}

/** Pagina fatta di riquadri: c'è se l'utente ne vede almeno uno, e la ricerca li trova per nome. */
export function panelsPage(all: Panel[]): Pick<HubTab, 'element' | 'hidden' | 'contains'> {
  const panels = all.filter((p) => !p.hidden);
  return { element: <Panels panels={panels} />, hidden: panels.length === 0, contains: panels };
}

const idOf = (p: Panel) => p.link.split('#')[1];

/**
 * Riquadri uno sotto l'altro, da aprire e chiudere: all'inizio è aperto quello dell'indirizzo, o il primo. Uno mai aperto non chiede i suoi
 * dati; uno chiuso resta in pagina, con quello che vi si è scritto.
 */
function Panels({ panels }: { panels: Panel[] }) {
  const { hash, key, state } = useLocation();
  const navigate = useNavigate();
  const unsaved = useUnsavedLabels();
  const [name, detail] = hash.slice(1).split('/');
  const target = panels.map(idOf).find((id) => id === name);
  /** Aperto o chiuso; manca chi non è mai stato aperto. */
  const [open, setOpen] = useState<Record<string, boolean>>({ [target ?? idOf(panels[0])]: true });
  const [arrival] = useState(key);
  const [seen, setSeen] = useState(key);
  if (seen !== key) {
    setSeen(key);
    if (target && !open[target]) setOpen({ ...open, [target]: true });
  }
  // Aperto a mano è già sotto gli occhi, salvo arrivando (pagina ricaricata, Indietro). Con un dettaglio nell'indirizzo è il riquadro a portare in vista la voce chiesta
  const follow = !detail && (key === arrival || !state?.byHand) ? target : undefined;
  useEffect(() => { if (follow) document.getElementById(follow)?.scrollIntoView(); }, [follow, key]);

  const toggle = (id: string) => {
    setOpen((now) => ({ ...now, [id]: !now[id] }));
    // L'indirizzo ricorda l'ultimo aperto: ricaricando la pagina si torna lì
    if (!open[id]) void navigate({ hash: id }, { replace: true, state: { byHand: true } });
  };

  return (
    <div className="space-y-3">
      {name && !target && <Notice tone="warning">{tr('La parte di pagina chiesta non c\'è, oppure il tuo ruolo non la comprende. Se ti serve, chiedi a un amministratore.')}</Notice>}
      {panels.map((p) => {
        const id = idOf(p);
        const shown = Boolean(open[id]);
        return (
          <section key={id} id={id} aria-labelledby={`${id}-titolo`} className="scroll-mt-4">
            <h2>
              <button id={`${id}-titolo`} type="button" aria-expanded={shown} aria-controls={id in open ? `${id}-contenuto` : undefined} onClick={() => toggle(id)}
                className={`${cardClass} w-full px-4 py-3 flex items-center gap-2 text-left text-sm font-semibold text-slate-900 cursor-pointer hover:bg-slate-50 transition-colors focus-ring`}>
                <ChevronDown className={`w-4 h-4 shrink-0 text-muted transition-transform ${shown ? '' : '-rotate-90'}`} aria-hidden="true" />
                <span className="min-w-0">
                  {p.label}
                  {unsaved.has(p.label) && <span title={tr('Modifiche non salvate')}><span aria-hidden="true"> •</span><span className="sr-only"> {tr('(modifiche non salvate)')}</span></span>}
                </span>
              </button>
            </h2>
            {id in open && (
              <div id={`${id}-contenuto`} hidden={!shown} className="pt-3 pb-2">
                <UnsavedPlace value={p.label}>
                  <ErrorBoundary><Suspense fallback={<PageSkeleton />}>{p.element}</Suspense></ErrorBoundary>
                </UnsavedPlace>
              </div>
            )}
          </section>
        );
      })}
    </div>
  );
}
