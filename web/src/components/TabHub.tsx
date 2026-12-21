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

/** Sezione con schede: ogni scheda ha il proprio indirizzo (/sezione/scheda). `nav` sostituisce le linguette (es. barra dei passi). */
export function TabHub({ base, title, tabs, actions, nav }: { base: string; title: string; tabs: HubTab[]; actions?: React.ReactNode; nav?: React.ReactNode }) {
  const routable = tabs.filter((t) => !t.hidden);
  const visible = routable.filter((t) => !t.offBar);
  const { pathname } = useLocation();
  const guardLink = useGuardedLink();
  return (
    <div className="space-y-4">
      <PageHeader title={title} actions={actions} />
      {nav ?? (visible.length > 1 && (
        <TabBar role="navigation" aria-label={title}>
          {visible.map((t) => {
            const active = pathname === `${base}/${t.path}` || pathname.startsWith(`${base}/${t.path}/`);
            return <Link
              key={t.path}
              to={`${base}/${t.path}`}
              onClick={(e) => guardLink(e, `${base}/${t.path}`)}
              aria-current={active ? 'page' : undefined} className={tabClass(active)}>{t.label}</Link>;
          })}
        </TabBar>
      ))}
      <Routes>
        {routable.map((t) => (
          <Route key={t.path} path={`${t.path}/*`} element={<div className="hub-tab">{t.element}</div>} />
        ))}
        <Route path="*" element={<Navigate to={visible[0] ? `${base}/${visible[0].path}` : '/'} replace />} />
      </Routes>
    </div>
  );
}
