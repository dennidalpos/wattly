import React, { createContext, useContext, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { Link, matchPath, Navigate, useLocation, useNavigationType } from 'react-router-dom';
import { TabBar, tabClass } from '../ui/Tabs';
import { useGuardedLink, useHasUnsaved } from '../ui/UnsavedChanges';
import { InfoTip, PageHeader, PageSkeleton } from '../ui';
import { MenuCount } from '../../context/MenuCounts';
import { useTopBar } from '../../context/TopBarContext';
import { PageNotFound } from './PageNotFound';

export interface HubTab {
  /** Indirizzo intero: da qui nascono linguette, menu, ricerca e rotte */
  to: string;
  label: string;
  element: React.ReactNode;
  hidden?: boolean;
  /** Non si sa ancora se la pagina c'è: nel menu non compare, ma chi ha seguito un link aspetta invece di leggere che non c'è */
  pending?: boolean;
  /** I filtri possono stare nell'indirizzo: un link con filtri fa ripartire la pagina anche se è già aperta */
  linkFilters?: boolean;
  /** Parti della pagina che la ricerca generale trova con il loro nome */
  contains?: Array<{ link: string; label: string }>;
}

/** Da mettere in `state` quando è la pagina stessa a cambiare i filtri nell'indirizzo: non è un link seguito e non riparte. */
export const OWN_FILTERS = { ownFilters: true };

/** La prima pagina che l'utente può aprire. */
const firstOf = (tabs: HubTab[]): HubTab | undefined => tabs.find((t) => !t.hidden);
const isOpen = (pathname: string, to: string) => matchPath(to, pathname) !== null;

/** Linguette di una sezione, uguali su PC e telefono; dentro `Frame` vanno nella TopBar condivisa. */
export function HubTabs({ title, tabs, inline = false }: { title: string; tabs: HubTab[]; inline?: boolean }) {
  const { pathname } = useLocation();
  const guardLink = useGuardedLink();
  const topBar = useTopBar();
  const visible = tabs.filter((t) => !t.hidden);
  if (visible.length < 2) return null;
  const bar = (
    <TabBar role="navigation" aria-label={title} className={topBar?.tabs && !inline ? 'border-b-0 -mb-px' : ''}>
      {visible.map((t) => {
        const active = isOpen(pathname, t.to);
        return (
          <Link key={t.to} to={t.to} onClick={(e) => guardLink(e, t.to)} aria-current={active ? 'page' : undefined} className={`${tabClass(active)} ${topBar?.tabs && !inline ? 'py-1.5 mb-0' : ''} flex items-center gap-1.5`}>
            {t.label}<MenuCount to={t.to} />
          </Link>
        );
      })}
    </TabBar>
  );
  if (topBar?.tabs && !inline) return createPortal(bar, topBar.tabs);
  return bar;
}

const HeaderSlots = createContext<{ info: HTMLElement | null; subtitle: HTMLElement | null; actions: HTMLElement | null; about: string }>({ info: null, subtitle: null, actions: null, about: '' });

/** Spiegazione in ⓘ, conteggio e pulsanti di una pagina, nella TopBar accanto al titolo e nella fascia azioni/sottotitolo. */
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
 * Sezione con più pagine, ognuna con il suo indirizzo: titolo, spiegazione, azioni e linguette vanno nella TopBar condivisa.
 * `base` è l'indirizzo della sezione: senza una pagina sua apre la prima che l'utente può vedere.
 * `heading` è il titolo da mostrare, se non basta il testo; `nav` prende il posto delle linguette (es. barra dei passi).
 */
export function TabHub({ base, title, heading = title, tabs, nav }: { base: string; title: string; heading?: React.ReactNode; tabs: HubTab[]; nav?: React.ReactNode }) {
  const { pathname, search, hash, key, state } = useLocation();
  const topBar = useTopBar();
  // Ultimo link con filtri seguito, anche due volte lo stesso. Indietro/Avanti non fa perdere un modulo con modifiche
  const back = useNavigationType() === 'POP';
  const unsaved = useHasUnsaved();
  const [info, setInfo] = useState<HTMLElement | null>(null);
  const [subtitle, setSubtitle] = useState<HTMLElement | null>(null);
  const [actions, setActions] = useState<HTMLElement | null>(null);
  const page = tabs.find((t) => isOpen(pathname, t.to));
  const about = page?.label ?? title;
  const slots = useMemo(
    () => ({
      info,
      subtitle: topBar?.subtitle ?? subtitle,
      actions: topBar?.actions ?? actions,
      about
    }),
    [info, topBar?.subtitle, topBar?.actions, subtitle, actions, about]
  );
  const [seen, setSeen] = useState({ key, link: key });
  if (seen.key !== key) setSeen({ key, link: search && !state?.ownFilters && !(back && unsaved) ? key : seen.link });
  if (page?.pending) return <PageSkeleton />;
  if (!page || page.hidden) {
    const first = isOpen(pathname, base) && firstOf(tabs);
    return first ? <Navigate to={{ pathname: first.to, search, hash }} replace /> : <PageNotFound hidden={Boolean(page)} />;
  }
  return (
    <div className="space-y-4">
      <PageHeader
        title={heading}
        beside={<span ref={setInfo} className="inline-flex items-center" />}
        subtitle={topBar?.subtitle ? undefined : <span ref={setSubtitle} />}
        actions={topBar?.actions ? undefined : <div ref={setActions} className="contents" />}
      />
      {nav ?? <HubTabs title={title} tabs={tabs} />}
      <HeaderSlots value={slots}>
        <div key={page.linkFilters ? `${page.to} ${seen.link}` : page.to} className="hub-tab">{page.element}</div>
      </HeaderSlots>
    </div>
  );
}
