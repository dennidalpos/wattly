import React from 'react';
import { Link, Navigate, useLocation } from 'react-router-dom';
import { TabBar, tabClass } from './ui/Tabs';
import { useGuardedLink } from './ui/UnsavedChanges';
import { PageHeader } from './ui';

export interface HubTab {
  path: string; // segmento relativo, es. "scadenze"
  label: string;
  element: React.ReactNode;
  hidden?: boolean;
  /** Indirizzo diverso da /sezione/pagina, per le pagine spostate in un'altra sezione */
  to?: string;
}

export const tabTo = (base: string, t: HubTab): string => t.to ?? `${base}/${t.path}`;

/** Linguette di una sezione: su telefono, dove il menu laterale è nascosto, e con `wide` sempre, se il menu ha solo la sezione. */
export function HubTabs({ base, title, tabs, wide = false }: { base: string; title: string; tabs: HubTab[]; wide?: boolean }) {
  const { pathname } = useLocation();
  const guardLink = useGuardedLink();
  const visible = tabs.filter((t) => !t.hidden);
  if (visible.length < 2) return null;
  return (
    <TabBar role="navigation" aria-label={title} className={wide ? '' : 'md:hidden'}>
      {visible.map((t) => {
        const to = tabTo(base, t);
        const active = isOpen(pathname, to);
        return <Link key={t.path} to={to} onClick={(e) => guardLink(e, to)} aria-current={active ? 'page' : undefined} className={tabClass(active)}>{t.label}</Link>;
      })}
    </TabBar>
  );
}

const isOpen = (pathname: string, to: string) => pathname === to || pathname.startsWith(`${to}/`);

/**
 * Sezione con più pagine: ognuna ha il proprio indirizzo (/sezione/pagina). Su schermi larghi si sceglie dal menu
 * laterale e il titolo è quello della pagina; su telefono, o con `wide`, il titolo è la sezione con le linguette sotto.
 * `nav` sostituisce le linguette (es. barra dei passi).
 */
export function TabHub({ base, title, tabs, actions, nav, wide = false }: { base: string; title: string; tabs: HubTab[]; actions?: React.ReactNode; nav?: React.ReactNode; wide?: boolean }) {
  const { pathname } = useLocation();
  const routable = tabs.filter((t) => !t.hidden);
  const page = routable.find((t) => isOpen(pathname, tabTo(base, t)));
  if (!page) return <Navigate to={routable[0] ? tabTo(base, routable[0]) : '/'} replace />;
  return (
    <div className="space-y-4">
      <PageHeader title={wide ? title : <><span className="md:hidden">{title}</span><span className="max-md:hidden">{page.label}</span></>} actions={actions} />
      {nav ?? <HubTabs base={base} title={title} tabs={tabs} wide={wide} />}
      <div key={page.path} className="hub-tab">{page.element}</div>
    </div>
  );
}
