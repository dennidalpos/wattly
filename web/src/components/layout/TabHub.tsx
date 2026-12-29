import React, { createContext, useContext, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { Link, Navigate, useLocation, useNavigationType } from 'react-router-dom';
import { TabBar, tabClass } from '../ui/Tabs';
import { useGuardedLink, useHasUnsaved } from '../ui/UnsavedChanges';
import { PageHeader, PageSkeleton } from '../ui';

export interface HubTab {
  path: string; // segmento relativo, es. "scadenze"
  label: string;
  element: React.ReactNode;
  hidden?: boolean;
  /** Non si sa ancora se la pagina c'è: nel menu non compare, ma chi ha seguito un link aspetta invece di essere mandato altrove */
  pending?: boolean;
  /** I filtri possono stare nell'indirizzo: un link con filtri fa ripartire la pagina anche se è già aperta */
  linkFilters?: boolean;
  /** Titolo del gruppo nell'elenco laterale (Impostazioni) */
  group?: string;
  /** Indirizzo diverso da /sezione/pagina, per le pagine spostate in un'altra sezione */
  to?: string;
}

/** Da mettere in `state` quando è la pagina stessa a cambiare i filtri nell'indirizzo: non è un link seguito e non riparte. */
export const OWN_FILTERS = { ownFilters: true };

export const tabTo = (base: string, t: HubTab): string => t.to ?? `${base}/${t.path}`;

/** Linguette di una sezione: su telefono, dove il menu laterale è nascosto, e con `wide` sempre, se il menu ha solo la sezione. */
export function HubTabs({ base, title, tabs, wide = false, className = wide ? '' : 'md:hidden' }: { base: string; title: string; tabs: HubTab[]; wide?: boolean; className?: string }) {
  const { pathname } = useLocation();
  const guardLink = useGuardedLink();
  const visible = tabs.filter((t) => !t.hidden);
  if (visible.length < 2) return null;
  return (
    <TabBar role="navigation" aria-label={title} className={className}>
      {visible.map((t) => {
        const to = tabTo(base, t);
        const active = isOpen(pathname, to);
        return <Link key={t.path} to={to} onClick={(e) => guardLink(e, to)} aria-current={active ? 'page' : undefined} className={tabClass(active)}>{t.label}</Link>;
      })}
    </TabBar>
  );
}

const isOpen = (pathname: string, to: string) => pathname === to || pathname.startsWith(`${to}/`);

/** Pagine di una sezione in un elenco laterale a gruppi: su schermi larghi, quando le linguette andrebbero a capo. */
function HubSideNav({ base, title, tabs }: { base: string; title: string; tabs: HubTab[] }) {
  const { pathname } = useLocation();
  const guardLink = useGuardedLink();
  const groups = [...new Set(tabs.map((t) => t.group ?? ''))];
  return (
    <nav aria-label={title} className="max-xl:hidden space-y-4 text-xs">
      {groups.map((g) => (
        <div key={g}>
          <div className="px-2.5 pb-1 font-semibold text-slate-900">{g}</div>
          <ul>
            {tabs.filter((t) => (t.group ?? '') === g).map((t) => {
              const to = tabTo(base, t);
              const active = isOpen(pathname, to);
              return (
                <li key={t.path}>
                  <Link to={to} onClick={(e) => guardLink(e, to)} aria-current={active ? 'page' : undefined}
                    className={`block rounded-md px-2.5 py-1.5 transition-colors focus-ring-inset ${active ? 'bg-sky-100 font-medium text-brand-strong' : 'text-slate-700 hover:bg-slate-100'}`}>{t.label}</Link>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </nav>
  );
}

const HeaderSlots = createContext<{ subtitle: HTMLElement | null; actions: HTMLElement | null }>({ subtitle: null, actions: null });

/** Conteggio e pulsanti di una pagina, accanto al titolo della sezione che la contiene: una sola testata invece di due righe. */
export function HubHeader({ subtitle, actions }: { subtitle?: React.ReactNode; actions?: React.ReactNode }) {
  const slots = useContext(HeaderSlots);
  return <>{subtitle && slots.subtitle && createPortal(subtitle, slots.subtitle)}{actions && slots.actions && createPortal(actions, slots.actions)}</>;
}

/**
 * Sezione con più pagine: ognuna ha il proprio indirizzo (/sezione/pagina). Su schermi larghi si sceglie dal menu
 * laterale e il titolo è quello della pagina; su telefono, o con `wide`, il titolo è la sezione con le linguette sotto.
 * `heading` è il titolo da mostrare con `wide`, se non basta il testo.
 * `nav` sostituisce le linguette (es. barra dei passi). Con i gruppi (`HubTab.group`) su schermi larghi c'è l'elenco laterale.
 */
export function TabHub({ base, title, heading = title, tabs, nav, wide = false }: { base: string; title: string; heading?: React.ReactNode; tabs: HubTab[]; nav?: React.ReactNode; wide?: boolean }) {
  const { pathname, search, key, state } = useLocation();
  // Ultimo link con filtri seguito, anche due volte lo stesso. Indietro/Avanti non fa perdere un modulo con modifiche
  const back = useNavigationType() === 'POP';
  const unsaved = useHasUnsaved();
  const [subtitle, setSubtitle] = useState<HTMLElement | null>(null);
  const [actions, setActions] = useState<HTMLElement | null>(null);
  const slots = useMemo(() => ({ subtitle, actions }), [subtitle, actions]);
  const [seen, setSeen] = useState({ key, link: key });
  if (seen.key !== key) setSeen({ key, link: search && !state?.ownFilters && !(back && unsaved) ? key : seen.link });
  const routable = tabs.filter((t) => !t.hidden);
  const page = routable.find((t) => isOpen(pathname, tabTo(base, t)));
  if (!page && tabs.some((t) => t.pending && isOpen(pathname, tabTo(base, t)))) return <PageSkeleton />;
  if (!page) return <Navigate to={routable[0] ? tabTo(base, routable[0]) : '/'} replace />;
  const grouped = routable.some((t) => t.group);
  return (
    <div className="space-y-4">
      <PageHeader title={wide ? heading : <><span className="md:hidden">{title}</span><span className="max-md:hidden">{page.label}</span></>}
        subtitle={<span ref={setSubtitle} />} actions={<div ref={setActions} className="contents" />} />
      {nav ?? <HubTabs base={base} title={title} tabs={tabs} wide={wide} className={grouped ? 'xl:hidden' : undefined} />}
      <HeaderSlots value={slots}>
        <div className={grouped ? 'xl:grid xl:grid-cols-[11rem_minmax(0,1fr)] xl:items-start xl:gap-6' : undefined}>
          {grouped && <HubSideNav base={base} title={title} tabs={routable} />}
          <div key={page.linkFilters ? `${page.path} ${seen.link}` : page.path} className="hub-tab">{page.element}</div>
        </div>
      </HeaderSlots>
    </div>
  );
}
