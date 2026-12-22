import React from 'react';
import { Link, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { TabBar, tabClass } from './ui/Tabs';
import { useGuardedLink } from './ui/UnsavedChanges';
import { PageHeader } from './ui';

export interface HubTab {
  path: string; // segmento relativo, es. "scadenze"
  label: string;
  element: React.ReactNode;
  hidden?: boolean;
  /** Raggiungibile dal suo indirizzo ma senza linguetta (es. pagine che servono solo in certi momenti) */
  offBar?: boolean;
}

/** Linguette di una sezione: solo su telefono, dove il menu laterale (che ha le stesse voci) è nascosto. */
export function HubTabs({ base, title, tabs }: { base: string; title: string; tabs: HubTab[] }) {
  const { pathname } = useLocation();
  const guardLink = useGuardedLink();
  const visible = tabs.filter((t) => !t.hidden && !t.offBar);
  if (visible.length < 2) return null;
  return (
    <TabBar role="navigation" aria-label={title} className="md:hidden">
      {visible.map((t) => {
        const to = `${base}/${t.path}`;
        const active = isOpen(pathname, to);
        return <Link key={t.path} to={to} onClick={(e) => guardLink(e, to)} aria-current={active ? 'page' : undefined} className={tabClass(active)}>{t.label}</Link>;
      })}
    </TabBar>
  );
}

const isOpen = (pathname: string, to: string) => pathname === to || pathname.startsWith(`${to}/`);

/**
 * Sezione con più pagine: ognuna ha il proprio indirizzo (/sezione/pagina). Su schermi larghi si sceglie dal menu
 * laterale e il titolo è quello della pagina; su telefono il titolo è la sezione, con le linguette sotto.
 * `nav` sostituisce le linguette (es. barra dei passi).
 */
export function TabHub({ base, title, tabs, actions, nav }: { base: string; title: string; tabs: HubTab[]; actions?: React.ReactNode; nav?: React.ReactNode }) {
  const { pathname } = useLocation();
  const routable = tabs.filter((t) => !t.hidden);
  const first = routable.find((t) => !t.offBar);
  const page = routable.find((t) => isOpen(pathname, `${base}/${t.path}`));
  return (
    <div className="space-y-4">
      <PageHeader title={page ? <><span className="md:hidden">{title}</span><span className="max-md:hidden">{page.label}</span></> : title} actions={actions} />
      {nav ?? <HubTabs base={base} title={title} tabs={tabs} />}
      <Routes>
        {routable.map((t) => (
          <Route key={t.path} path={`${t.path}/*`} element={<div className="hub-tab">{t.element}</div>} />
        ))}
        <Route path="*" element={<Navigate to={first ? `${base}/${first.path}` : '/'} replace />} />
      </Routes>
    </div>
  );
}
