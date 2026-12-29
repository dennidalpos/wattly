import React, { createContext, useContext, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { Link, matchPath, Navigate, useLocation, useNavigationType } from 'react-router-dom';
import { choiceClass, TabBar, tabClass } from '../ui/Tabs';
import { useGuardedLink, useHasUnsaved } from '../ui/UnsavedChanges';
import { InfoTip, PageHeader, PageSkeleton } from '../ui';
import { MenuCount } from '../../context/MenuCounts';
import { PageNotFound } from './PageNotFound';

export interface HubTab {
  /** Indirizzo intero: da qui nascono linguette, menu, ricerca e rotte */
  to: string;
  label: string;
  /** Manca solo quando la pagina è divisa in `parts` */
  element?: React.ReactNode;
  hidden?: boolean;
  /** Non si sa ancora se la pagina c'è: nel menu non compare, ma chi ha seguito un link aspetta invece di leggere che non c'è */
  pending?: boolean;
  /** I filtri possono stare nell'indirizzo: un link con filtri fa ripartire la pagina anche se è già aperta */
  linkFilters?: boolean;
  /** Parti della pagina che la ricerca generale trova con il loro nome */
  contains?: Array<{ link: string; label: string }>;
  /** Pagine ancora separate sotto la stessa linguetta: si scelgono da una seconda riga */
  parts?: HubTab[];
}

/** Da mettere in `state` quando è la pagina stessa a cambiare i filtri nell'indirizzo: non è un link seguito e non riparte. */
export const OWN_FILTERS = { ownFilters: true };

/** Le pagine vere di una linguetta: lei stessa, o le sue parti. */
export const leavesOf = (t: HubTab): HubTab[] => t.parts ?? [t];
/** La prima pagina che l'utente può aprire; se non ce n'è nessuna la linguetta non compare. */
export const firstOf = (tabs: HubTab[]): HubTab | undefined => tabs.flatMap(leavesOf).find((t) => !t.hidden);
const isOpen = (pathname: string, to: string) => matchPath(to, pathname) !== null;

/** Linguette di una sezione, uguali su PC e telefono. */
export function HubTabs({ title, tabs }: { title: string; tabs: HubTab[] }) {
  const { pathname } = useLocation();
  const guardLink = useGuardedLink();
  const visible = tabs.flatMap((t) => { const first = firstOf([t]); return first ? [{ ...t, first: first.to }] : []; });
  if (visible.length < 2) return null;
  return (
    <TabBar role="navigation" aria-label={title}>
      {visible.map((t) => {
        const active = leavesOf(t).some((x) => isOpen(pathname, x.to));
        return (
          <Link key={t.to} to={t.first} onClick={(e) => guardLink(e, t.first)} aria-current={active ? (isOpen(pathname, t.first) ? 'page' : 'true') : undefined} className={`${tabClass(active)} flex items-center gap-1.5`}>
            {t.label}{leavesOf(t).map((x) => <MenuCount key={x.to} to={x.to} />)}
          </Link>
        );
      })}
    </TabBar>
  );
}

/** Seconda riga: le parti della linguetta aperta. */
function HubParts({ tab }: { tab: HubTab }) {
  const { pathname } = useLocation();
  const guardLink = useGuardedLink();
  const parts = (tab.parts ?? []).filter((t) => !t.hidden);
  if (parts.length < 2) return null;
  return (
    <nav aria-label={tab.label} className="flex flex-wrap gap-2">
      {parts.map((t) => {
        const active = isOpen(pathname, t.to);
        return <Link key={t.to} to={t.to} onClick={(e) => guardLink(e, t.to)} aria-current={active ? 'page' : undefined} className={choiceClass(active)}>{t.label}</Link>;
      })}
    </nav>
  );
}

const HeaderSlots = createContext<{ info: HTMLElement | null; subtitle: HTMLElement | null; actions: HTMLElement | null; about: string }>({ info: null, subtitle: null, actions: null, about: '' });

/** Spiegazione in ⓘ, conteggio e pulsanti di una pagina, accanto al titolo della sezione che la contiene: una sola testata invece di due righe. */
export function HubHeader({ info, subtitle, actions }: { info?: React.ReactNode; subtitle?: React.ReactNode; actions?: React.ReactNode }) {
  const slots = useContext(HeaderSlots);
  return (
    <>
      {info && slots.info && createPortal(<InfoTip about={slots.about}>{info}</InfoTip>, slots.info)}
      {subtitle && slots.subtitle && createPortal(subtitle, slots.subtitle)}
      {actions && slots.actions && createPortal(actions, slots.actions)}
    </>
  );
}

/**
 * Sezione con più pagine, ognuna con il suo indirizzo: in alto il nome della sezione, sotto le linguette, uguali su PC e telefono.
 * `base` è l'indirizzo della sezione: senza una pagina sua apre la prima che l'utente può vedere.
 * `heading` è il titolo da mostrare, se non basta il testo; `nav` prende il posto delle linguette (es. barra dei passi).
 */
export function TabHub({ base, title, heading = title, tabs, nav }: { base: string; title: string; heading?: React.ReactNode; tabs: HubTab[]; nav?: React.ReactNode }) {
  const { pathname, search, hash, key, state } = useLocation();
  // Ultimo link con filtri seguito, anche due volte lo stesso. Indietro/Avanti non fa perdere un modulo con modifiche
  const back = useNavigationType() === 'POP';
  const unsaved = useHasUnsaved();
  const [info, setInfo] = useState<HTMLElement | null>(null);
  const [subtitle, setSubtitle] = useState<HTMLElement | null>(null);
  const [actions, setActions] = useState<HTMLElement | null>(null);
  const tab = tabs.find((t) => leavesOf(t).some((x) => isOpen(pathname, x.to)));
  const page = tab && leavesOf(tab).find((x) => isOpen(pathname, x.to));
  const about = page?.label ?? title;
  const slots = useMemo(() => ({ info, subtitle, actions, about }), [info, subtitle, actions, about]);
  const [seen, setSeen] = useState({ key, link: key });
  if (seen.key !== key) setSeen({ key, link: search && !state?.ownFilters && !(back && unsaved) ? key : seen.link });
  if (page?.pending) return <PageSkeleton />;
  if (!tab || !page || page.hidden) {
    // Indirizzo di una sezione, o di una linguetta con le parti: si apre la prima che c'è
    const group = isOpen(pathname, base) ? tabs : tabs.filter((t) => t.parts && isOpen(pathname, t.to));
    const first = firstOf(group);
    return first ? <Navigate to={{ pathname: first.to, search, hash }} replace /> : <PageNotFound hidden={Boolean(page)} />;
  }
  return (
    <div className="space-y-4">
      <PageHeader title={heading} beside={<span ref={setInfo} />} subtitle={<span ref={setSubtitle} />} actions={<div ref={setActions} className="contents" />} />
      {nav ?? <HubTabs title={title} tabs={tabs} />}
      <HubParts tab={tab} />
      <HeaderSlots value={slots}>
        <div key={page.linkFilters ? `${page.to} ${seen.link}` : page.to} className="hub-tab">{page.element}</div>
      </HeaderSlots>
    </div>
  );
}
